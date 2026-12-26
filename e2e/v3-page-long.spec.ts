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
  Array.from({ length: 32 }, (_, i) => ({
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
    // The last piece of a turn shows before the turn has ended, and a message
    // sent in between is refused.
    await expect
      .poll(
        async () =>
          (
            await post(`${url}/api/chat/${id}/say`, {
              id: `page-message-${turn}`,
              text: `Question ${turn}`,
            })
          ).status
      )
      .toBe(200)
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
      .toContain(`Turn ${turn} piece 32.`)
  }
  await page.goto(`${url}/chat/${id}`)
  await expect(all(page)).toHaveCount(50)
}

/**
 * Whether those far from the screen skip and those on it do not, and by how
 * much the height each would keep differs from the one it has when drawn.
 */
const kept = (page: Page) =>
  entries(page).evaluate((area) => {
    const list = [...area.querySelectorAll<HTMLElement>("[data-entry]")]
    const view = area.getBoundingClientRect()
    let wrong = 0
    for (const e of list) {
      const at = e.getBoundingClientRect()
      const skips = e.style.contentVisibility === "auto"
      // Within 800 px nothing is cut off and pictures are fetched; beyond, skip.
      const away = Math.max(view.top - at.bottom, at.top - view.bottom)
      if (away < 750 ? skips : away > 850 && !skips) wrong++
    }
    const said = list.map((e) => parseFloat(e.style.containIntrinsicBlockSize))
    const were = list.map((e) => e.style.contentVisibility)
    for (const e of list) e.style.contentVisibility = "visible"
    const off = list.map((e, i) =>
      Math.abs(e.getBoundingClientRect().height - said[i])
    )
    list.forEach((e, i) => (e.style.contentVisibility = were[i]))
    return { all: list.length, wrong, off: Math.max(...off) }
  })

const exact = async (page: Page, count: number) => {
  await expect.poll(async () => (await kept(page)).wrong).toBe(0)
  const now = await kept(page)
  expect(now.all).toBe(count)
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
  // From a file: Linux has no font of the computer's to name.
  await page.route("**/late.woff2", (route) =>
    route.fulfill({
      path: "node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2",
    })
  )
  await page.evaluate(async () => {
    const font = new FontFace("late", "url(/late.woff2)")
    document.fonts.add(font)
    await font.load()
  })
  await page.waitForTimeout(500)
  await exact(page, 50)
  await page.setViewportSize({ width: 360, height: 700 })
  await page.waitForTimeout(500)
  await exact(page, 50)
  // The first one here loses its time when the answer's start comes above it.
  // It is checked while it is still far above the screen.
  await entries(page).evaluate((e) => (e.scrollTop = 1.9 * e.clientHeight))
  await expect.poll(() => all(page).count()).toBeGreaterThan(50)
  // Far indeed: one near the screen would be set right by being drawn.
  const first = all(page).nth((await all(page).count()) - 50)
  await expect
    .poll(() =>
      first.evaluate((e) => (e as HTMLElement).style.contentVisibility)
    )
    .toBe("auto")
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

test("Copy at the top of a message can be pressed over its whole 44 @webkit", async ({
  page,
}) => {
  // The second piece starts with code and has no time above it.
  server.world.script([
    {
      steps: ["Run this.", "```sh\nrustc --version\n```"].map((text) => ({
        tool: "write_page",
        args: { type: "text", text },
      })),
    },
  ])
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  await post(`${url}/api/chat/${id}/say`, { id: "page-message-1", text: "?" })
  await page.goto(`${url}/chat/${id}`)
  const copy = page.getByRole("button", { name: "Copy" })
  await expect(copy).toBeVisible()
  await expect
    .poll(() =>
      copy.evaluate((b) => {
        const at = b.getBoundingClientRect()
        const x = at.left + at.width / 2
        return [at.top + 1, at.bottom - 1].every((y) =>
          b.contains(document.elementFromPoint(x, y))
        )
      })
    )
    .toBe(true)
})

/** Two wide blocks of code, each below several screens of words. */
async function codeFarAbove(page: Page) {
  const wide = "```rust\nlet line = " + '"wide "; '.repeat(30) + "\n```"
  // Words in several pieces: one piece has a limit.
  const words = Array(8).fill("Many words. ".repeat(100))
  // The chat opens at its top, so neither block has been near the screen.
  server.world.script([
    {
      steps: [...words, wide, ...words, wide].map((text) => ({
        tool: "write_page",
        args: { type: "text", text },
      })),
    },
  ])
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  await post(`${url}/api/chat/${id}/say`, { id: "page-message-1", text: "?" })
  await page.goto(`${url}/chat/${id}`)
  const blocks = page.locator("[data-entry] .plato-code")
  await expect(blocks).toHaveCount(2)
  // To the end in one jump: the first block is passed, never drawn.
  await entries(page).evaluate((e) => (e.scrollTop = e.scrollHeight))
  const entry = all(page)
    .filter({ has: page.locator(".plato-code") })
    .first()
  // The premise: the first one is not drawn.
  await expect
    .poll(() =>
      entry.evaluate((e) => (e as HTMLElement).style.contentVisibility)
    )
    .toBe("auto")
  return blocks
}

test("code far above fades and takes the keyboard once it is scrolled to @webkit", async ({
  page,
}) => {
  const blocks = await codeFarAbove(page)
  await blocks.first().evaluate((b) => b.scrollIntoView())
  await expect(blocks.first()).toHaveAttribute("data-more", "true")
  await expect(blocks.first().locator("pre")).toHaveAttribute("tabindex", "0")
})

test("Shift+Tab from below stops at code that was far above @webkit", async ({
  page,
}) => {
  const blocks = await codeFarAbove(page)
  const [first, last] = [blocks.first(), blocks.last()]
  await last.locator("button").focus()
  await page.keyboard.press("Shift+Tab")
  await expect(first.locator("pre")).toBeFocused()
})
