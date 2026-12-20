import { expect, test, type Locator } from "@playwright/test"

import { serveV2 } from "./v2-harness"

// The lesson's text at v1.6's Read size, on the lesson, the note and the
// whole page alike, and Today's lesson title one step down (the maintainer's
// pick, 2026-12-19): text 14 px on 22.75 px lines, bold and questions at 600,
// the box still 16 px (an iPhone zooms the page for anything smaller),
// Today's title 16 px on 24 px lines.

test.setTimeout(120_000)
const s = serveV2(13)

const said = [
  {
    who: "tutor",
    kind: "text",
    text: "Istio puts a small **proxy** next to every service.",
  },
  { who: "tutor", kind: "question", text: "Where does a request go first?" },
  { who: "learner", text: "To the proxy" },
]

const type = (l: Locator) =>
  l.evaluate((e) => {
    const c = getComputedStyle(e)
    return { size: c.fontSize, line: c.lineHeight, weight: c.fontWeight }
  })

test("the lesson's text is 14 px with bold at 600, the box stays 16 px, and Today's lesson title is 16 px @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect(
    (await s.seed(s.lessonSeed({ title: "Proxies", entries: said }))).status
  ).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  const text = { size: "14px", line: "22.75px", weight: "400" }
  expect(await type(entries.nth(0).locator("p"))).toEqual(text)
  expect(await type(entries.nth(0).locator("strong"))).toEqual({
    ...text,
    weight: "600",
  })
  expect(await type(entries.nth(1).locator("p"))).toEqual({
    ...text,
    weight: "600",
  })
  expect(await type(entries.nth(2).getByText("To the proxy"))).toEqual(text)
  const box = page.getByRole("textbox", { name: "Your message" })
  expect((await type(box)).size).toBe("16px")

  await page.goto(`${s.BASE}/`)
  // The first visit after connecting says the plan is in use; close it first.
  const plan = page.getByRole("button", { name: "Got it" })
  await plan.click()
  await expect(plan).toBeHidden()
  const title = page.getByRole("heading", { level: 3, name: "Proxies" })
  await expect(title).toBeVisible()
  expect(await type(title)).toEqual({
    size: "16px",
    line: "24px",
    weight: "600",
  })
})

test("the note and the whole page draw the lesson's text the same: 14 px, bold and questions at 600 @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const note = JSON.stringify({
    explanation: "A **proxy** sits between two programs.",
    said: [3],
    question: "Where would a middleman hurt?",
  })
  expect(
    (
      await s.seed(
        s.lessonSeed({ title: "Proxies", ended: true, entries: said, note })
      )
    ).status
  ).toBe(200)
  const text = { size: "14px", line: "22.75px", weight: "400" }
  const bold = { ...text, weight: "600" }

  await page.goto(`${s.BASE}/subject/s1/note/l1`)
  const plan = page.getByRole("button", { name: "Got it" })
  await plan.click()
  await expect(plan).toBeHidden()
  const view = page.locator("[data-slot=note]")
  const explanation = view.locator("p", { hasText: "sits between" })
  await expect(explanation).toBeVisible()
  expect(await type(explanation)).toEqual(text)
  expect(await type(explanation.locator("strong"))).toEqual(bold)
  expect(
    await type(view.locator("p", { hasText: "Where would a middleman hurt?" }))
  ).toEqual(bold)
  await page.getByRole("button", { name: "What you said" }).click()
  const mine = view.locator("[data-entry=learner]").getByText("To the proxy")
  await expect(mine).toBeVisible()
  expect(await type(mine)).toEqual(text)

  await page.goto(`${s.BASE}/subject/s1/page/l1`)
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  expect(await type(entries.nth(0).locator("p"))).toEqual(text)
  expect(await type(entries.nth(0).locator("strong"))).toEqual(bold)
  expect(await type(entries.nth(1).locator("p"))).toEqual(bold)
  expect(await type(entries.nth(2).getByText("To the proxy"))).toEqual(text)
})
