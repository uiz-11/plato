import { expect, test, type Page } from "@playwright/test"

import { ENC, LEAP, Seed } from "./seed"

// No mastery (v1.5 T007, FR-007): on a course with completed lessons,
// reviewed concepts and a done checkpoint — which on v1.4 showed the meter
// with all four labels on Syllabus — no page shows a meter or a label.
//
// The labels are matched as whole elements (the meter drew each in its own
// span): "Good" and "Strong" also start sentences of the fixture's lessons
// ("Good hash functions are…"), which must stay. "Not yet reviewed" and
// "Shaky" appear nowhere else, so the page's whole text must not hold them.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const LABELS = ["Not yet reviewed", "Shaky", "Good", "Strong"]
const MODULE = "shared-secrets"
const QUEUE = ENC.checkpoints.slice(0, 6)
const [L1, L2, L3] = ENC.lessons

/**
 * Lessons 1 and 2 completed, Checkpoint 1 done in `sessionId`, and Lesson
 * 1–2's concepts in each mastery state v1.4 had: Strong, Shaky, Not yet
 * reviewed, Good. Leap years is complete, for Library.
 */
function course(sessionId = "earlier-session") {
  seed
    .completeLesson(ENC.id, L1, -20)
    .completeLesson(ENC.id, L2, -15)
    .schedule(ENC.id, "c-shared-key", {
      due: 10,
      last: -5,
      interval: 30,
      reviews: 3,
      grade: "remembered",
    })
    .schedule(ENC.id, "c-kerckhoffs", {
      due: 1,
      last: 0,
      interval: 1,
      reviews: 2,
      grade: "forgot",
    })
    .schedule(ENC.id, "c-key-length", { due: 0, last: -20 })
    .schedule(ENC.id, "c-hash-fingerprint", {
      due: 3,
      last: -3,
      interval: 6,
      reviews: 1,
      grade: "partly",
    })
    .schedule(ENC.id, "c-hash-one-way", {
      due: 2,
      last: -3,
      interval: 5,
      reviews: 1,
      grade: "remembered",
    })
    .schedule(ENC.id, "c-collision", { due: 0, last: -15 })
    .completeCourse(LEAP, -10)
  for (const c of LEAP.concepts)
    seed.schedule(LEAP.id, c, {
      due: 20,
      last: -2,
      interval: 21,
      reviews: 2,
      grade: "remembered",
    })
  for (const exerciseId of QUEUE)
    seed.attempt("checkpoint", ENC.id, {
      offset: -1,
      sessionId,
      exerciseId,
      ...(exerciseId === "x-secrets-short"
        ? { correct: null, selfMark: "full" as const }
        : {}),
    })
}

/** Opens `path`, failing on an error status or an uncaught page error. */
async function load(page: Page, path: string) {
  const errors: Error[] = []
  page.on("pageerror", (e) => errors.push(e))
  const response = await page.goto(path)
  expect(response?.status(), path).toBeLessThan(400)
  return errors
}

async function expectNoMastery(page: Page, errors: Error[]) {
  await expect(page.locator("[data-slot=mastery-meter]")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /Mastery/ })).toHaveCount(0)
  // Hidden elements count too: v1.4's disclosure kept its list in the page.
  for (const label of LABELS)
    await expect(page.getByText(label, { exact: true }), label).toHaveCount(0)
  const text = (await page.locator("body").textContent()) ?? ""
  expect(text).not.toContain("Not yet reviewed")
  expect(text).not.toContain("Shaky")
  expect(errors).toEqual([])
}

test("Syllabus, with a completed lesson's reread, shows no mastery @phone", async ({
  page,
}) => {
  course()
  const errors = await load(page, `/courses/${ENC.id}/syllabus`)
  await expect(page.getByText("2 of 4 completed")).toBeVisible()
  await expect(
    page.locator("[data-slot=checkpoint-row]").first()
  ).toContainText("Done")
  const rows = page.locator("[data-slot=lesson-row][data-status=completed]")
  await expect(rows).toHaveCount(2)
  await expectNoMastery(page, errors)

  // Lesson 2's reread holds "Good hash functions…", which stays.
  await rows.nth(1).getByRole("button").first().click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText("Good hash functions are")
  await expectNoMastery(page, errors)
})

test("the checkpoint result shows no mastery", async ({ page }) => {
  const live = seed.session(
    ENC.id,
    { unit: "checkpoint", moduleId: MODULE, index: QUEUE.length },
    { checkpointQueue: QUEUE }
  )
  course(live)
  const errors = await load(page, `/session/${live}`)
  await expect(
    page.getByRole("heading", { name: "Module 1 checkpoint" })
  ).toBeVisible()
  await expect(page.getByText("6 of 6 right")).toBeVisible()
  await expectNoMastery(page, errors)
})

test("Lesson 3's Read in the player shows no mastery", async ({ page }) => {
  course()
  seed.startLesson(ENC.id, L3, { step: "read" })
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: L3 })
  const errors = await load(page, `/session/${id}`)
  await expect(
    page.getByRole("heading", {
      name: "Lesson 3 · Agreeing on a secret in public",
    })
  ).toBeVisible()
  await expect(page.locator("main")).toContainText("Diffie")
  await expectNoMastery(page, errors)
})

test("the lesson-complete screen shows no mastery", async ({ page }) => {
  course()
  seed.startLesson(ENC.id, L3, { step: "answers", index: 0 }, [])
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: L3 })
  const errors = await load(page, `/session/${id}`)
  await expect(
    page.getByRole("heading", { name: "Lesson 3 complete" })
  ).toBeVisible()
  await expectNoMastery(page, errors)
})

for (const [name, path] of [
  ["Today", "/"],
  ["Library", "/library"],
]) {
  test(`${name} shows no mastery`, async ({ page }) => {
    course()
    const errors = await load(page, path)
    await expect(page.getByText(ENC.title).first()).toBeVisible()
    await expectNoMastery(page, errors)
  })
}
