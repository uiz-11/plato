import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// v3 T006, long chats: what is far from the screen is not drawn, and keeps the
// height it was measured at.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const entries = (page: Page) => page.locator("[data-slot=chat-entries]")
const all = (page: Page) => page.locator("[data-entry]")

/** Pieces of one to seven paragraphs, long enough to wrap. */
const pieces = (turn: number) =>
  Array.from({ length: 30 }, (_, i) => ({
    tool: "write_page",
    args: {
      type: "text",
      text: [
        `Turn ${turn} piece ${i + 1}.`,
        ...Array(i % 7).fill("Some more words, enough of them. ".repeat(4)),
      ].join("\n\n"),
    },
  }))

async function longChat(page: Page) {
  server.world.script([1, 2].map((t) => ({ steps: pieces(t) })))
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  for (const turn of [1, 2]) {
    await post(`${url}/api/chat/${id}/say`, {
      id: `page-message-${turn}`,
      text: `Question ${turn}`,
    })
    await expect
      .poll(
        async () => {
          const r = await fetch(`${url}/api/chat/${id}/messages`, {
            headers: AUTH,
          })
          return r.text()
        },
        { timeout: 20_000 }
      )
      .toContain(`Turn ${turn} piece 30.`)
  }
  await page.goto(`${url}/chat/${id}`)
  await expect(all(page)).toHaveCount(50)
}

/**
 * How many messages are told to skip what is far, and by how much the height
 * each would keep differs from the one it has when all are drawn.
 */
const kept = (page: Page) =>
  entries(page).evaluate((area) => {
    const list = [...area.querySelectorAll<HTMLElement>("[data-entry]")]
    const auto = list.filter((e) => e.style.contentVisibility === "auto").length
    const said = list.map((e) => parseFloat(e.style.containIntrinsicBlockSize))
    for (const e of list) e.style.contentVisibility = "visible"
    const off = list.map((e, i) =>
      Math.abs(e.getBoundingClientRect().height - said[i])
    )
    for (const e of list) e.style.contentVisibility = "auto"
    return { all: list.length, auto, off: Math.max(...off) }
  })

const exact = async (page: Page, count: number) => {
  const now = await kept(page)
  expect([now.all, now.auto]).toEqual([count, count])
  expect(now.off).toBeLessThan(1)
}

test("each message keeps its own height, also in a new width and with earlier ones @webkit", async ({
  page,
}) => {
  await longChat(page)
  await exact(page, 50)
  // A font that comes late makes lines of another height, drawn or not.
  await page.addStyleTag({
    content: "[data-entry] * { line-height: 40px !important }",
  })
  await page.evaluate(async () => {
    const font = new FontFace("late", "local(Arial)")
    document.fonts.add(font)
    await font.load()
  })
  await page.waitForTimeout(500)
  await exact(page, 50)
  await page.setViewportSize({ width: 360, height: 700 })
  await page.waitForTimeout(500)
  await exact(page, 50)
  await entries(page).evaluate((e) => (e.scrollTop = 0))
  await expect.poll(() => all(page).count()).toBeGreaterThan(50)
  await exact(page, await all(page).count())
})

test("a message far from the screen is not drawn, and one on it is", async ({
  page,
}) => {
  await longChat(page)
  const drawn = (n: number) =>
    all(page)
      .nth(n)
      .evaluate((e) =>
        e.firstElementChild!.checkVisibility({ contentVisibilityAuto: true })
      )
  await expect.poll(() => drawn(49)).toBe(true)
  await expect.poll(() => drawn(0)).toBe(false)
})
