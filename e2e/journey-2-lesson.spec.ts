import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { ratingsReady } from "./rating"
import { ENC, Seed } from "./seed"

// e2e journey 2 (§10, T17, WF-E1 to WF-E7, WF-I2, WF-I3): start a Ready
// course from Today, go through the lesson to Recall, reload mid-typing and
// find the text restored, then resume the next day and finish the lesson.

let seed: Seed
test.beforeEach(async ({ request }) => {
  seed = new Seed().reset()
  await request.post("/api/test/clock", { data: { days: 0 } })
})
// The server is shared by every spec, so never leave its clock moved.
test.afterEach(async ({ request }) => {
  await request.post("/api/test/clock", { data: { days: 0 } })
})
test.afterAll(() => {
  seed.reset().close()
})

const confidence = (page: Page, name: "Sure" | "Not sure" | "Guess") =>
  page
    .getByRole("group", { name: "How sure are you?" })
    .getByRole("button", { name, exact: true })

/** The steps row: a text label on a phone (WF-I2.1), segments on desktop. */
async function expectStep(page: Page, n: number, step: string) {
  if (test.info().project.name === "phone") {
    // In the page, not the live region that announces it (WF-J).
    await expect(
      page.getByRole("main").getByText(`Step ${n} of 4 · ${step}`)
    ).toBeVisible()
  } else {
    await expect(
      page
        .getByRole("list", { name: "Lesson steps" })
        .locator("[aria-current=step]")
    ).toContainText(step)
    // Four steps: the lesson ends after Recall (v1.4 FR-002).
    await expect(
      page.getByRole("list", { name: "Lesson steps" }).getByRole("listitem")
    ).toHaveText([/Warm up/, /Guess first/, /Read/, /Recall/])
  }
}

test("journey 2: a lesson from Today, through Recall, resumed the next day @phone", async ({
  page,
}) => {
  // Counts the canvases confetti adds (as time-up.spec does).
  await page.addInitScript(() => {
    const w = window as unknown as { confetti: number }
    w.confetti = 0
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes) if (n.nodeName === "CANVAS") w.confetti++
    }).observe(document, { childList: true, subtree: true })
  })
  // Today: only Ready courses, so it offers Lesson 1 of one.
  await page.goto("/")
  await expect(
    page.getByRole("heading", { name: `${ENC.title} is ready` })
  ).toBeVisible()
  await page.getByRole("button", { name: "Start Lesson 1" }).click()
  await expect(page).toHaveURL(/\/session\/[0-9a-f-]{36}$/)

  // Guess first (WF-E2): no warm-up before a first lesson.
  await expect(page.locator("header h1")).toHaveText(
    "Lesson 1 · Locks with one key"
  )
  await expectStep(page, 2, "Guess first")
  await expect(
    page.getByRole("heading", { name: "Guess 1 of 2 · It's fine to be wrong" })
  ).toBeVisible()
  const lock = page.getByRole("button", { name: "Lock in guess" })
  await expect(lock).toBeDisabled()
  expect(await axe(page)).toEqual([])
  await page.getByText("Millions", { exact: true }).click()
  await lock.click()
  await expect(
    page.getByRole("heading", { name: "Guess 2 of 2 · It's fine to be wrong" })
  ).toBeVisible()
  await expect(lock).toBeDisabled()
  await page
    .getByText("A public, well-studied algorithm with a long random key")
    .click()
  await lock.click()

  // Read (WF-E3, WF-I2): the brief reveals each guess, then Beyond.
  await expectStep(page, 3, "Read")
  await expect(
    page.getByRole("heading", { name: "Locks with one key", exact: true })
  ).toBeVisible()
  await expect(page.getByText(/^~\d+ min read$/)).toBeVisible()
  await expect(page.getByText("Why this matters:")).toBeVisible()
  const guessBox = page.getByRole("region", { name: "Your guess" }).first()
  await expect(guessBox).toContainText("Millions")
  await expect(guessBox).toContainText("Your guess")
  await expect(
    page.getByRole("heading", { name: "Beyond this lesson" })
  ).toBeVisible()
  await expect(page.getByText("Simplified:").first()).toBeAttached()
  expect(await axe(page)).toEqual([])
  await page.getByRole("button", { name: "Done reading" }).click()

  // Recall, write (WF-E4): a reload mid-typing restores the text.
  await expectStep(page, 4, "Recall")
  const box = page.getByRole("textbox", { name: "What do you remember?" })
  await box.fill("one key locks and unlocks")
  await page.reload()
  await expect(box).toHaveValue("one key locks and unlocks")
  await expect
    .poll(() => JSON.parse(seed.lessonRow(ENC.id, ENC.lessons[0])!.position!))
    .toEqual({ step: "recall", phase: "write" })

  // Stop here with ×; the lesson waits at Recall.
  await page
    .getByRole("button", { name: "Exit session, progress saved" })
    .click()
  await expect(page).toHaveURL(/\/$/)

  // The next day, the session resumes where it stopped.
  const moved = await page.request.post("/api/test/clock", {
    data: { days: 1 },
  })
  expect(moved.ok()).toBe(true)
  await page.goto("/")
  await expect(page.getByText("Lesson 1 from Recall").first()).toBeVisible()
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(page).toHaveURL(/\/session\//)
  await expect(page.getByText("Picking up where you stopped")).toBeVisible()
  await expect(box).toHaveValue("one key locks and unlocks")
  await page.getByRole("button", { name: "Check" }).click()

  // Recall, tick (WF-E5): one of three, so two exercises.
  await page
    .getByRole("checkbox", {
      name: "A symmetric cipher uses the same secret key to encrypt and to decrypt.",
    })
    .click()
  await page
    .getByRole("button", { name: "Practice what you missed (2)" })
    .click()

  // Recall exercises (WF-F2, WF-I3).
  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 2 · short answer" })
  ).toBeVisible()
  await page
    .getByRole("textbox", {
      name: "Why do cryptographers publish their algorithms instead of keeping them secret?",
    })
    .fill("experts find the flaws")
  await page.getByRole("button", { name: "Submit" }).click()
  // Rated once, with no checklist (v1.4 FR-004, A3).
  await ratingsReady(page, "Your answer was")
  await page.getByRole("button", { name: "Partly right" }).click()
  await expect(
    page.getByRole("heading", { name: "Exercise 2 of 2 · fill in the blank" })
  ).toBeVisible()
  await page
    .getByRole("textbox", { name: "Type the missing word" })
    .fill("doubles")
  await confidence(page, "Sure").click()
  await expectStep(page, 4, "Recall")
  await page.getByRole("button", { name: "Next" }).click()

  // The last exercise's Next completes the lesson (v1.4 FR-002, A5): Lesson
  // complete (WF-E7) with its confetti, and the next lesson's hook.
  await expect(
    page.getByRole("heading", { name: "Lesson 1 complete" })
  ).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { confetti: number }).confetti)
    )
    .toBeGreaterThan(0)
  await expect(
    page.getByText(
      "Next, Lesson 2: How can you tell that a file you downloaded is exactly the one its author published?"
    )
  ).toBeVisible()
  expect(await axe(page)).toEqual([])
  expect(seed.lessonRow(ENC.id, ENC.lessons[0])).toMatchObject({
    position: JSON.stringify({ step: "done" }),
    completed_at: expect.any(Number),
  })
  expect(seed.notes(ENC.id)).toEqual([])
  expect(Object.keys(seed.schedules(ENC.id)).sort()).toEqual(
    [...ENC.firstLessonConcepts].sort()
  )

  // Continue: Lesson 2 warms up on Lesson 1 (WF-E1).
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.locator("header h1")).toHaveText(
    "Lesson 2 · Fingerprints for data"
  )
  await expectStep(page, 1, "Warm up")
  await expect(
    page.getByRole("heading", { name: "Warm up 1 of 3 · from Lesson 1" })
  ).toBeVisible()
  expect(await axe(page)).toEqual([])
  await page.getByRole("button", { name: "Show answer" }).click()
  await expect(page.getByText("The same key that encrypted it.")).toBeVisible()
  await page.getByRole("button", { name: "Next" }).click()
  await expect(
    page.getByRole("heading", { name: "Warm up 2 of 3 · from Lesson 1" })
  ).toBeVisible()
  // Warm-ups change nothing in the schedule.
  expect(seed.attempts("review")).toEqual([])
})
