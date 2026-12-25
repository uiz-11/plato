import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// What the old lesson pages' tests covered, on v3's chat (v3 T004): a drawing
// and a formula, unsent text over a reload, and the sign that the learner is
// there. The switch-over removes the old specs.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })

async function open(page: Page) {
  const { url } = await server.start()
  const chatId = await newChat(url, "old-subject-1")
  await page.goto(`${url}/chat/${chatId}`)
  await expect(box(page)).toBeVisible()
  return { url, chatId }
}

const piece = (args: object) => ({ tool: "write_page", args })

for (const width of [1280, 320])
  test(`a drawing and a formula are drawn, inside the page, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    server.world.script([
      {
        steps: [
          piece({
            type: "diagram",
            boxes: [
              { id: "a", words: "a", look: "quiet" },
              { id: "b", words: "b", look: "focus" },
              { id: "h", words: "堆：hello" },
            ],
            arrows: [{ from: "b", to: "h" }],
            description: "b points to hello on the heap.",
          }),
          piece({ type: "text", text: "So $$4+8+16=28$$ moves." }),
        ],
      },
    ])
    await open(page)
    await box(page).fill("show me")
    await page.getByRole("button", { name: "Send" }).click()
    const drawn = page.locator('svg[data-diagram="drawn"]')
    await expect(drawn).toBeVisible()
    await expect(drawn).toHaveAttribute("aria-label", /points to hello/)
    await expect(page.locator(".katex").first()).toBeVisible()
    await expect(page.getByText("$$")).toHaveCount(0)
    const right = await drawn.evaluate((e) => e.getBoundingClientRect().right)
    expect(right).toBeLessThanOrEqual(width)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
    ).toBeLessThanOrEqual(0)
  })

test("unsent text is in the box after a reload, and after the chat is left and opened again", async ({
  page,
}) => {
  const { url, chatId } = await open(page)
  const text = "two lines\n  not sent yet"
  await box(page).fill(text)
  await page.reload()
  await expect(box(page)).toHaveValue(text)
  await page.goto(`${url}/chat`)
  await page.goto(`${url}/chat/${chatId}`)
  await expect(box(page)).toHaveValue(text)
})

test("the sign that the learner is there: every 20 s, not out of view, not after 5 minutes of nothing", async ({
  page,
}) => {
  await page.clock.install()
  let signs = 0
  page.on("request", (r) => {
    if (r.url().endsWith("/here")) signs++
  })
  await open(page)
  await expect.poll(() => signs).toBe(1)
  const pass = async (ms: number) => {
    await page.clock.fastForward(ms)
    // Time for a request the timer made to be seen.
    await page.waitForTimeout(300)
  }
  await pass(20_000)
  expect(signs).toBe(2)

  const view = (state: "hidden" | "visible") =>
    page.evaluate((s) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => s,
      })
    }, state)
  await view("hidden")
  await pass(20_000)
  expect(signs).toBe(2)
  await view("visible")
  await pass(20_000)
  expect(signs).toBe(3)

  // Nothing done on the page for more than 5 minutes: no sign.
  for (let i = 0; i < 16; i++) await pass(20_000)
  const idle = signs
  await pass(20_000)
  await pass(20_000)
  expect(signs).toBe(idle)
  // A key is the learner again.
  await box(page).press("a")
  await pass(20_000)
  expect(signs).toBe(idle + 1)
})
