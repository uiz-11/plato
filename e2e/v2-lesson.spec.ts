import { expect, test } from "@playwright/test"

import { question, text, tutor, useV2Server } from "./v2-harness"

// v2 T002: the lesson's page, through the built server and the scripted tutor
// (plan: A turn, Text, code and formulas; wireframes A and B; D15 to D24).

test.setTimeout(120_000)
const s = useV2Server(7)

test("a turn on the page: the learner's words, the tutor's pieces, the question in bold @phone", async ({
  page,
  isMobile,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(s.lessonSeed())).status).toBe(200)
  s.fake().respondWith(
    tutor({
      pieces: [text("A proxy **passes** messages on."), question("Why?")],
      holdMs: 100,
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await expect(box).toHaveAttribute("placeholder", "Say it or type it…")
  await box.fill("hello there")
  if (isMobile) await page.getByRole("button", { name: "Send" }).click()
  else await box.press("Enter")
  await expect(box).toHaveValue("")
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  await expect(entries.nth(0)).toContainText("You")
  await expect(entries.nth(0)).toContainText("hello there")
  await expect(entries.nth(1)).toContainText("A proxy passes messages on.")
  await expect(entries.nth(1).locator("strong")).toHaveText("passes")
  await expect(entries.nth(2)).toHaveText("Why?")
  await expect(entries.nth(2).locator(".font-bold")).toBeVisible()
  await expect(page.getByText("Using ChatGPT plan")).toBeVisible()
  expect(s.calls()).toBe(1)
})
