import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http"
import type { AddressInfo } from "node:net"

import { expect, test, type Page } from "@playwright/test"

import { E2E_PASSCODE, locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// v3 T004: a lost connection and text not sent (D73 to D76). The page reaches
// the built server through a proxy, which can stop answering.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const LINE = /^Can’t reach Plato/
const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" })
const stopButton = (page: Page) => page.getByRole("button", { name: "Stop" })
const line = (page: Page) => page.getByText(LINE)
const learner = (page: Page) => page.locator("[data-entry=learner]")
const entries = (page: Page) => page.locator("[data-slot=chat-entries]")
const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})
const draftOf = (page: Page, id: string) =>
  page.evaluate((k) => localStorage.getItem(k), `plato.v2.draft.${id}`)

/**
 * - `pass`: as if it were not there.
 * - `silent`: nothing gets through, either way, and no connection closes.
 * - `swallow`: requests reach Plato; its answers do not come back.
 */
type Mode = "pass" | "silent" | "swallow"

let proxies: Server[] = []
test.afterEach(() => {
  for (const p of proxies) {
    p.closeAllConnections()
    p.close()
  }
  proxies = []
})

async function proxyTo(url: string) {
  const at = new URL(url)
  const line = {
    mode: "pass" as Mode,
    says: [] as string[],
    key: true,
    url: "",
  }
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const body = Buffer.concat(parts)
    if (req.url?.endsWith("/say"))
      line.says.push((JSON.parse(String(body)) as { id: string }).id)
    if (line.mode === "silent") return
    // Without it, only the cookie that /unlock gives opens Plato.
    if (!line.key) delete req.headers.authorization
    const up = httpRequest(
      {
        host: at.hostname,
        port: at.port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (answer) => {
        // What was dropped once is never made up for: this stream is dead.
        let dead = line.mode !== "pass"
        if (dead) return void answer.resume()
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        res.flushHeaders()
        answer.on("data", (d: Buffer) => {
          dead ||= line.mode !== "pass"
          if (!dead) res.write(d)
        })
        answer.on("end", () => {
          if (!dead) res.end()
        })
      }
    )
    up.on("error", () => res.destroy())
    res.on("close", () => up.destroy())
    up.end(body)
  }
  const p = createServer((req, res) => void handle(req, res).catch(() => {}))
  proxies.push(p)
  await new Promise<void>((r) => p.listen(0, "127.0.0.1", r))
  line.url = `http://127.0.0.1:${(p.address() as AddressInfo).port}`
  return line
}

async function open(page: Page) {
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  const net = await proxyTo(url)
  // The first sign of the page is through before anything is cut.
  const here = page.waitForResponse((r) => r.url().endsWith("/here"))
  await page.goto(`${net.url}/chat/${id}`)
  await here
  await expect(line(page)).toHaveCount(0)
  return { url, id, net }
}

/** How long until the line shows. */
async function untilLine(page: Page, timeout: number) {
  const from = Date.now()
  await expect(line(page)).toBeVisible({ timeout })
  return Date.now() - from
}

test("a send with no answer shows the line after 5 s; the text stays and goes again with the same id", async ({
  page,
}) => {
  server.world.script([{ steps: [write("An answer")] }])
  const { net } = await open(page)
  await box(page).fill("hello there")
  net.mode = "silent"
  await sendButton(page).click()
  const took = await untilLine(page, 8_000)
  expect(took).toBeGreaterThan(4_000)
  expect(took).toBeLessThan(6_000)
  await expect(box(page)).toHaveValue("hello there")
  await expect(sendButton(page)).toBeDisabled()

  net.mode = "pass"
  await expect(line(page)).toHaveCount(0, { timeout: 30_000 })
  await expect(box(page)).toHaveValue("hello there")
  await expect(learner(page)).toHaveCount(0)
  await sendButton(page).click()
  await expect(entries(page)).toContainText("An answer")
  await expect(box(page)).toHaveValue("")
  await expect(learner(page)).toHaveCount(1)
  expect(net.says).toHaveLength(2)
  expect(net.says[1]).toBe(net.says[0])
})

test("a changed text goes with a new id", async ({ page }) => {
  server.world.script([{ steps: [write("An answer")] }])
  const { net } = await open(page)
  await box(page).fill("first words")
  net.mode = "silent"
  await sendButton(page).click()
  await untilLine(page, 8_000)
  net.mode = "pass"
  // The box can be typed in while Plato can't be reached.
  await box(page).fill("other words")
  await expect(line(page)).toHaveCount(0, { timeout: 30_000 })
  await sendButton(page).click()
  await expect(entries(page)).toContainText("An answer")
  await expect(learner(page)).toHaveCount(1)
  await expect(learner(page)).toContainText("other words")
  expect(net.says[1]).not.toBe(net.says[0])
})

for (const way of ["the stream comes back", "the page is loaded again"])
  test(`a message that arrived although its answer was lost shows once and leaves the box empty: ${way}`, async ({
    page,
  }) => {
    server.world.script([{ steps: [write("An answer")] }])
    const { net } = await open(page)
    await box(page).fill("hello there")
    net.mode = "swallow"
    await sendButton(page).click()
    await untilLine(page, 8_000)
    await expect(box(page)).toHaveValue("hello there")
    await expect(learner(page)).toHaveCount(0)

    net.mode = "pass"
    if (way === "the page is loaded again") await page.reload()
    await expect(learner(page)).toHaveCount(1, { timeout: 30_000 })
    await expect(box(page)).toHaveValue("")
    await expect(entries(page)).toContainText("An answer")
    await expect(learner(page)).toHaveCount(1)
    expect(net.says).toHaveLength(1)
  })

test("text typed after a send that arrived unseen stays", async ({ page }) => {
  server.world.script([{ steps: [write("An answer")] }])
  const { net } = await open(page)
  await box(page).fill("hello there")
  net.mode = "swallow"
  await sendButton(page).click()
  await untilLine(page, 8_000)
  await box(page).fill("hello there, and more")
  net.mode = "pass"
  await expect(learner(page)).toHaveCount(1, { timeout: 30_000 })
  await expect(box(page)).toHaveValue("hello there, and more")
})

test("a send that fails shows the line at once, and so does an error of the server", async ({
  page,
}) => {
  server.world.script([])
  await open(page)
  await box(page).fill("hello there")
  for (const status of [0, 500]) {
    await page.route("**/say", (route) =>
      status ? route.fulfill({ status }) : route.abort()
    )
    await sendButton(page).click()
    expect(await untilLine(page, 3_000)).toBeLessThan(1_500)
    await expect(box(page)).toHaveValue("hello there")
    await expect(line(page)).toHaveCount(0, { timeout: 10_000 })
    await page.unroute("**/say")
  }
})

test("Stop with no answer shows the line after 5 s, and works once Plato is back", async ({
  page,
}) => {
  server.world.script([{ steps: [write("Half an answer"), { wait: 60_000 }] }])
  const { net } = await open(page)
  await box(page).fill("A long one")
  await sendButton(page).click()
  await expect(entries(page)).toContainText("Half an answer")
  net.mode = "silent"
  await stopButton(page).click()
  expect(await untilLine(page, 8_000)).toBeGreaterThan(4_000)

  net.mode = "pass"
  await expect(line(page)).toHaveCount(0, { timeout: 30_000 })
  await stopButton(page).click()
  await expect(sendButton(page)).toBeVisible()
})

test("a stream that goes silent shows the line within 25 s", async ({
  page,
}) => {
  test.setTimeout(90_000)
  server.world.script([])
  const { net } = await open(page)
  net.mode = "silent"
  // 1 s for the page to draw it.
  expect(await untilLine(page, 30_000)).toBeLessThan(26_000)
  await box(page).fill("typed while away")
  await expect(box(page)).toHaveValue("typed while away")
  net.mode = "pass"
  await expect(line(page)).toHaveCount(0, { timeout: 30_000 })
  await expect(box(page)).toHaveValue("typed while away")
})

test("a browser that gives no storage: the text stays while the page is open, and goes with one id", async ({
  page,
}) => {
  server.world.script([{ steps: [write("An answer")] }])
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new Error("no room")
    }
  })
  const { net, id } = await open(page)
  await box(page).fill("hello there")
  expect(await draftOf(page, id)).toBeNull()
  net.mode = "swallow"
  await sendButton(page).click()
  await untilLine(page, 8_000)
  await expect(box(page)).toHaveValue("hello there")
  net.mode = "pass"
  await expect(learner(page)).toHaveCount(1, { timeout: 30_000 })
  await expect(box(page)).toHaveValue("")
  expect(net.says).toHaveLength(1)
})

test("a passcode that has run out: the page asks for it, and the text is still there after", async ({
  page,
}) => {
  server.world.script([])
  const { net, id } = await open(page)
  await box(page).fill("hello there")
  net.key = false
  await sendButton(page).click()
  await expect(page).toHaveURL(
    `${net.url}/unlock?next=${encodeURIComponent(`/chat/${id}`)}`
  )
  await page.getByLabel("Passcode").fill(E2E_PASSCODE)
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(`${net.url}/chat/${id}`)
  await expect(box(page)).toHaveValue("hello there")
  await expect(learner(page)).toHaveCount(0)
})

test("a page shown again drops the unsent text of a subject deleted meanwhile, and no other", async ({
  page,
}) => {
  server.world.script([])
  const { url, net, id } = await open(page)
  await box(page).fill("unsent one")
  const kept: string[] = [id]
  for (const n of [2, 3]) {
    const other = await newChat(url, `page-subject-${n}`)
    kept.push(other)
    await page.goto(`${net.url}/chat/${other}`)
    await box(page).fill(`unsent ${n}`)
  }
  // The page open now is the third's; the first's subject goes.
  expect(
    (await post(`${url}/api/subjects/page-subject-1/delete`, {})).status
  ).toBe(200)
  await page.waitForTimeout(500)
  expect(await draftOf(page, kept[0])).toBe("unsent one")

  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange"))
  )
  await expect.poll(() => draftOf(page, kept[0]), { timeout: 5_000 }).toBeNull()
  expect(await draftOf(page, kept[1])).toBe("unsent 2")
  expect(await draftOf(page, kept[2])).toBe("unsent 3")
  await expect(box(page)).toHaveValue("unsent 3")
})
