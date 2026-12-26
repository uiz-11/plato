import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// v3 T004, second part: earlier messages, following and the down arrow
// (wireframes B).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})
/** Pieces of one to seven lines, so no two places are alike. */
const pieces = (turn: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    write(
      [
        `Turn ${turn} piece ${i + 1}.`,
        ...Array(i % 7).fill("More words."),
      ].join("\n\n")
    )
  )
const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Line ${from + i}.`).join(
    "\n\n"
  )

const entries = (page: Page) => page.locator("[data-slot=chat-entries]")
const all = (page: Page) => page.locator("[data-entry]")
const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" })
const arrow = (page: Page) =>
  page.getByRole("button", { name: "Latest messages" })
const scrollTop = (page: Page) => entries(page).evaluate((e) => e.scrollTop)
const scrollTo = (page: Page, top: number) =>
  entries(page).evaluate((e, t) => (e.scrollTop = t), top)

async function send(page: Page, text: string) {
  await box(page).fill(text)
  await sendButton(page).click()
}

/** A chat of three answers, 138 entries in all, opened. */
async function longChat(page: Page) {
  server.world.script([1, 2, 3].map((t) => ({ steps: pieces(t, 45) })))
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  for (const turn of [1, 2, 3]) {
    // The answer before may show its last piece and not have ended yet: 409.
    await expect
      .poll(async () => {
        const said = await post(`${url}/api/chat/${id}/say`, {
          id: `page-message-${turn}`,
          text: `Question ${turn}`,
        })
        return said.status
      })
      .toBe(200)
    // 45 pieces can take more than the usual 5 s on a busy machine.
    await expect
      .poll(
        async () => {
          const r = await fetch(`${url}/api/chat/${id}/messages`, {
            headers: AUTH,
          })
          return r.text()
        },
        { timeout: 30_000 }
      )
      .toContain(`Turn ${turn} piece 45.`)
  }
  await page.goto(`${url}/chat/${id}`)
  await expect(all(page)).toHaveCount(50)
}

/**
 * The first message wholly in view, and where it ends: the topmost may lose its
 * heading when it joins the answer above, and its words stay.
 */
const reading = (page: Page) =>
  entries(page).evaluate((area) => {
    const top = area.getBoundingClientRect().top
    const el = [...area.querySelectorAll<HTMLElement>("[data-entry]")].find(
      (e) => e.getBoundingClientRect().top >= top
    )!
    return { id: el.dataset.id!, at: el.getBoundingClientRect().bottom - top }
  })
const whereIs = (page: Page, id: string) =>
  entries(page).evaluate(
    (area, i) =>
      area.querySelector(`[data-id="${i}"]`)!.getBoundingClientRect().bottom -
      area.getBoundingClientRect().top,
    id
  )

/** Holds each request for earlier messages until the test lets it go. */
async function hold(page: Page) {
  const held: (() => void)[] = []
  await page.route("**/messages?before=*", async (route) => {
    await new Promise<void>((go) => held.push(go))
    await route.continue()
  })
  return {
    next: async () => {
      await expect.poll(() => held.length).toBeGreaterThan(0)
      return held.shift()!
    },
  }
}

test("earlier messages load without moving what is read, to the start @webkit", async ({
  page,
}) => {
  const requests = await hold(page)
  await longChat(page)
  const first = page.getByText("What do you want to learn?")
  await expect(first).toHaveCount(0)
  for (const [count, width] of [
    [100, 1280],
    [141, 700],
  ]) {
    // A width changed between two loads moves nothing either.
    await page.setViewportSize({ width, height: 720 })
    await scrollTo(page, 0)
    const go = await requests.next()
    await expect(page.locator("[data-slot=chat-earlier]")).toHaveText(
      "Loading…"
    )
    const was = await reading(page)
    go()
    await expect
      .poll(() => all(page).count())
      .toBeGreaterThanOrEqual(Math.min(count, 138))
    await expect(page.locator("[data-slot=chat-earlier]")).toHaveCount(0)
    expect(Math.abs((await whereIs(page, was.id)) - was.at)).toBeLessThan(2)
  }
  await expect(all(page)).toHaveCount(138)
  await expect(first).toBeVisible()
})

/** How far the button can be touched, across and down, through its middle. */
const touch = (b: Element) => {
  const r = b.getBoundingClientRect()
  const at = (x: number, y: number) => document.elementFromPoint(x, y) === b
  const run = (step: (d: number) => boolean) => {
    let n = 1
    for (const way of [-1, 1]) for (let d = 1; d < 60 && step(way * d); d++) n++
    return n
  }
  const x = r.left + r.width / 2
  // The middle of the area, which may sit lower than the words' own.
  const after = getComputedStyle(b, "::after")
  const y = r.top + parseFloat(after.top) + parseFloat(after.height) / 2
  return [run((d) => at(x + d, y)), run((d) => at(x, y + d))]
}

test("a chat of exactly one part: the first line comes and moves nothing", async ({
  page,
}) => {
  const requests = await hold(page)
  server.world.script([{ steps: pieces(1, 49) }])
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  await post(`${url}/api/chat/${id}/say`, {
    id: "page-message-1",
    text: "Question",
  })
  await expect
    .poll(async () =>
      (await fetch(`${url}/api/chat/${id}/messages`, { headers: AUTH })).text()
    )
    .toContain("Turn 1 piece 49.")
  await page.goto(`${url}/chat/${id}`)
  await expect(all(page)).toHaveCount(50)
  await scrollTo(page, 100)
  const go = await requests.next()
  const was = await reading(page)
  go()
  await expect(page.getByText("What do you want to learn?")).toBeVisible()
  expect(Math.abs((await whereIs(page, was.id)) - was.at)).toBeLessThan(2)
})

test("a chat opens at its latest messages", async ({ page }) => {
  await longChat(page)
  const below = await entries(page).evaluate(
    (e) => e.scrollHeight - e.clientHeight - e.scrollTop
  )
  expect(below).toBeLessThanOrEqual(1)
  await expect(arrow(page)).toHaveCount(0)
})

test("they load before the top is reached", async ({ page }) => {
  await longChat(page)
  const height = await entries(page).evaluate((e) => e.clientHeight)
  await scrollTo(page, 1.5 * height)
  await expect(all(page)).toHaveCount(100)
})

test("a part that cannot be loaded says so, and Try again loads it", async ({
  page,
}) => {
  let fail = true
  await page.route("**/messages?before=*", (route) =>
    fail ? route.abort() : route.continue()
  )
  await longChat(page)
  await scrollTo(page, 0)
  const line = page.locator("[data-slot=chat-earlier]")
  await expect(line).toHaveText("Couldn’t load earlier messages · Try again")
  const retry = line.getByRole("button", { name: "Try again" })
  for (const side of await retry.evaluate(touch))
    expect(side).toBeGreaterThanOrEqual(43)
  fail = false
  await retry.click()
  await expect(all(page)).toHaveCount(100)
  await expect(line).toHaveCount(0)
})

test("a part that gets no answer says so too", async ({ page }) => {
  await hold(page)
  await longChat(page)
  await scrollTo(page, 0)
  await expect(page.locator("[data-slot=chat-earlier]")).toHaveText(
    "Couldn’t load earlier messages · Try again",
    { timeout: 8_000 }
  )
})

test("the down arrow: more than 24 below, its place, and back to the end", async ({
  page,
}) => {
  server.world.script([{ steps: [write(lines(1, 30))] }])
  const { url } = await server.start()
  await page.goto(`${url}/chat/${await newChat(url, "page-subject-1")}`)
  await send(page, "A long answer please")
  await expect(entries(page)).toContainText("Line 30.")
  await expect(sendButton(page)).toBeVisible()
  await scrollTo(page, 100_000)
  const end = await scrollTop(page)
  await expect(arrow(page)).toHaveCount(0)
  await scrollTo(page, end - 20)
  await page.waitForTimeout(100)
  await expect(arrow(page)).toHaveCount(0)
  await scrollTo(page, end - 30)
  await expect(arrow(page)).toBeVisible()
  // The circle that is drawn; the button around it is 44 to touch.
  const a = (await arrow(page).locator("span").boundingBox())!
  const b = (await page.locator("[data-slot=chat-box]").boundingBox())!
  expect([a.width, a.height]).toEqual([32, 32])
  expect(Math.round(b.y - (a.y + a.height))).toBe(10)
  expect(Math.round(b.x + b.width - (a.x + a.width))).toBe(0)
  await arrow(page).click()
  await expect(arrow(page)).toHaveCount(0)
  expect(await scrollTop(page)).toBe(end)
})

test("a learner who scrolls up while the teacher writes is not pulled back", async ({
  page,
}) => {
  server.world.script([
    { steps: [write(lines(1, 30))] },
    {
      steps: [write("Start."), { wait: 2000 }, write(lines(31, 60))],
    },
  ])
  const { url } = await server.start()
  await page.goto(`${url}/chat/${await newChat(url, "page-subject-1")}`)
  await send(page, "One")
  await expect(entries(page)).toContainText("Line 30.")
  await send(page, "Two")
  await expect(entries(page)).toContainText("Start.")
  const at = (await scrollTop(page)) - 200
  await scrollTo(page, at)
  await expect(entries(page)).toContainText("Line 60.")
  await expect(sendButton(page)).toBeVisible()
  expect(await scrollTop(page)).toBe(at)
})

test("of a tall message the page shows its end at half the height", async ({
  page,
}) => {
  server.world.script([{ steps: [{ wait: 3000 }, write(lines(1, 40))] }])
  const { url } = await server.start()
  await page.goto(`${url}/chat/${await newChat(url, "page-subject-1")}`)
  await send(page, Array(40).fill("a line of mine").join("\n"))
  await expect(entries(page)).toContainText("Line 40.")
  await expect(sendButton(page)).toBeVisible()
  const off = await entries(page).evaluate((area) => {
    const mine = area.querySelector("[data-entry=learner]")!
    return (
      mine.getBoundingClientRect().bottom -
      area.getBoundingClientRect().top -
      area.clientHeight / 2
    )
  })
  expect(Math.abs(off)).toBeLessThan(2)
})

/** Holds the frame that the second half of a part waits for, until `release`. */
const holdFrames = (page: Page) =>
  page.evaluate(() => {
    const real = window.requestAnimationFrame.bind(window)
    const held: FrameRequestCallback[] = []
    window.requestAnimationFrame = (cb) => held.push(cb)
    Object.assign(window, {
      release: () => {
        window.requestAnimationFrame = real
        held.forEach(real)
      },
    })
  })
const release = (page: Page) =>
  page.evaluate(() => (window as unknown as { release: () => void }).release())

const ids = (page: Page) =>
  all(page).evaluateAll((list) =>
    list.map((e) => Number((e as HTMLElement).dataset.id))
  )

test("between the halves of a part, scrolling on asks for nothing and moves nothing @webkit", async ({
  page,
}) => {
  let asked = 0
  page.on("request", (r) => {
    if (r.url().includes("/messages?before=")) asked++
  })
  const requests = await hold(page)
  await longChat(page)
  await holdFrames(page)
  await scrollTo(page, 200)
  ;(await requests.next())()
  await expect(all(page)).toHaveCount(75)
  await scrollTo(page, 40)
  await page.waitForTimeout(200)
  await expect(all(page)).toHaveCount(75)
  expect(asked).toBe(1)
  await expect(page.locator("[data-slot=chat-earlier]")).toHaveText("Loading…")
  const was = await reading(page)
  await release(page)
  await expect(all(page)).toHaveCount(100)
  await expect(page.locator("[data-slot=chat-earlier]")).toHaveCount(0)
  expect(Math.abs((await whereIs(page, was.id)) - was.at)).toBeLessThan(2)
  // None is missing and none is there twice.
  const now = await ids(page)
  expect(now).toEqual(now.map((_, i) => now[0] + i))
})

test("leaving the page between the halves of a part raises nothing", async ({
  page,
}) => {
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text())
  })
  await longChat(page)
  await holdFrames(page)
  await scrollTo(page, 0)
  await expect(all(page)).toHaveCount(75)
  await page.locator('header a[href="/chat"]').click()
  await expect(page).toHaveURL(/\/chat$/)
  await release(page)
  await page.waitForTimeout(500)
  expect(errors).toEqual([])
})

for (const [earlier, atOnce] of [
  [10, 10],
  [25, 25],
  [26, 25],
]) {
  test(`${earlier} earlier messages: ${atOnce} of them in the first frame`, async ({
    page,
  }) => {
    // The learner's message and the answer's pieces, 50 of which show first.
    server.world.script([{ steps: pieces(1, 49 + earlier) }])
    const { url } = await server.start()
    const id = await newChat(url, "page-subject-1")
    await post(`${url}/api/chat/${id}/say`, {
      id: "page-message-1",
      text: "Question",
    })
    await expect
      .poll(async () =>
        (
          await fetch(`${url}/api/chat/${id}/messages`, { headers: AUTH })
        ).text()
      )
      .toContain(`Turn 1 piece ${49 + earlier}.`)
    await page.goto(`${url}/chat/${id}`)
    await expect(all(page)).toHaveCount(50)
    await holdFrames(page)
    await scrollTo(page, 0)
    await expect(all(page)).toHaveCount(50 + atOnce)
    // The chat's first line waits for the whole part.
    const first = page.getByText("What do you want to learn?")
    await expect(first).toHaveCount(earlier > atOnce ? 0 : 1)
    await release(page)
    await expect(all(page)).toHaveCount(50 + earlier)
    await expect(first).toBeVisible()
  })
}
