import { expect, test, type Page } from "@playwright/test"

import { axe, tapTargets } from "./audit"
import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3 T004, second part: keyboard, axe and touch areas on each state of the
// chat's page (wireframes B).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})
const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}.`).join("\n\n")

const entries = (page: Page) => page.locator("[data-slot=chat-entries]")
const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })

/** "Try again" is words in a line: its touch area is around them. */
const controls = async (page: Page) =>
  (await tapTargets(page)).filter((f) => !f.startsWith('button "Try again"'))

async function check(page: Page, state: string) {
  expect(await axe(page), state).toEqual([])
  expect(await controls(page), state).toEqual([])
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    ),
    state
  ).toBe(true)
}

/** What the next Tabs reach, by name. */
async function tab(page: Page, times: number) {
  const names: string[] = []
  for (let i = 0; i < times; i++) {
    await page.keyboard.press("Tab")
    names.push(
      await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        return el.getAttribute("aria-label") ?? el.innerText
      })
    )
  }
  return names
}

for (const [name, width] of [
  ["a computer", 1280],
  ["a phone of 320", 320],
] as const)
  test(`each state passes axe, on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 })
    server.world.script([
      { steps: [write(long), { wait: 4000 }] },
      { steps: [{ exit: 1 }] },
    ])
    const { url } = await server.start()
    await page.goto(`${url}/chat/${await newChat(url, "page-subject-1")}`)
    await check(page, "empty")

    await box(page).fill("A long one")
    await page.getByRole("button", { name: "Send" }).click()
    await expect(entries(page)).toContainText("Line 30.")
    await check(page, "writing, with the arrow")

    await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
    await box(page).fill("Again")
    await page.getByRole("button", { name: "Send" }).click()
    const retry = page.getByRole("button", { name: "Try again" })
    await expect(retry).toBeVisible()
    await check(page, "failed")
    // 44 high to touch, though its words are not.
    const reach = await retry.evaluate((b) => {
      const r = b.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      return [-21, 21].map((d) => document.elementFromPoint(x, y + d) === b)
    })
    expect(reach).toEqual([true, true])
  })

test("the keyboard reaches each control in the order it stands", async ({
  page,
}) => {
  server.world.script([{ steps: [write(long)] }])
  const { url } = await server.start()
  await page.goto(`${url}/chat/${await newChat(url, "page-subject-1")}`)
  await box(page).fill("A long one")
  await page.keyboard.press("Enter")
  await expect(entries(page)).toContainText("Line 30.")
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
  await entries(page).evaluate((e) => (e.scrollTop = 0))
  await box(page).fill("next")
  await page.locator("h1").click()
  // The header's menu comes first.
  const names = await tab(page, 7)
  expect(names.filter((n) => n !== "")).toContain("Latest messages")
  expect(names.join("|")).toMatch(
    /Latest messages\|Add pictures\|Your message\|Voice input\|Send/
  )
  await page.getByRole("button", { name: "Latest messages" }).focus()
  await page.keyboard.press("Enter")
  await expect(
    page.getByRole("button", { name: "Latest messages" })
  ).toHaveCount(0)
})
