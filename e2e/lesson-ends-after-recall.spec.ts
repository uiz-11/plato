import { expect, test } from "@playwright/test"

import { ENC, Seed } from "./seed"

// v1.4 T001 (FR-002, D7–D10): a lesson saved at Add to your answers before
// the upgrade opens as Lesson N complete, keeps its notes, and turns an
// unsent board draft into a note.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const LESSON = ENC.lessons[0]
const Q1 = "How can two strangers agree on a secret over a public channel?"
const Q2 = "What makes a cipher hard to break?"
const LOCAL_KEY = `plato:draft:note:${ENC.id}:${LESSON}:q1`

test("a lesson saved at Add to your answers opens complete, notes kept @phone", async ({
  page,
}) => {
  seed
    .startLesson(ENC.id, LESSON, { step: "answers", index: 1 }, [])
    .note(ENC.id, "q2", "one shared key", LESSON)
    .note(ENC.id, "q2", "longer keys take longer to guess", LESSON)
    .saveDraft(`note:${ENC.id}:${LESSON}:q1`, "half a thought")

  // Today and Syllabus show it without completing it (D7).
  await page.goto("/")
  await expect(page.getByText("Lesson 1 from")).toHaveCount(0)
  await page.evaluate(
    ([key]) =>
      localStorage.setItem(key, JSON.stringify({ text: "x", updatedAt: 1 })),
    [LOCAL_KEY]
  )
  const before = seed.learnerRows()
  await page.goto(`/courses/${ENC.id}/syllabus`)
  await expect(page.getByText("In progress", { exact: true })).toBeVisible()
  expect(seed.learnerRows()).toEqual(before)

  // Opening it completes it.
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(
    page.getByRole("heading", { name: "Lesson 1 complete" })
  ).toBeVisible()
  expect(seed.lessonRow(ENC.id, LESSON)).toMatchObject({
    position: JSON.stringify({ step: "done" }),
    completed_at: expect.any(Number),
  })
  expect(seed.notes(ENC.id).sort()).toEqual(
    [
      "half a thought",
      "longer keys take longer to guess",
      "one shared key",
    ].sort()
  )
  // Nothing reads a board's local copy any more (D8).
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), LOCAL_KEY))
    .toBeNull()

  // Looking back from it, Back names this screen (D10).
  if (test.info().project.name === "phone") {
    await page.getByRole("button", { name: "All steps done" }).click()
    await page.getByRole("menuitem", { name: /Recall/ }).click()
  } else {
    await page
      .getByRole("list", { name: "Lesson steps" })
      .getByRole("button", { name: /Recall/ })
      .click()
  }
  const back = page.getByRole("button", { name: "Back to Lesson 1 complete" })
  await back.click()
  await expect(
    page.getByRole("heading", { name: "Lesson 1 complete" })
  ).toBeVisible()

  // Continue goes on to Lesson 2.
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.locator("header h1")).toHaveText(
    "Lesson 2 · Fingerprints for data"
  )

  // On Answers: the stuck notes and the draft, now a note of Lesson 1.
  await page.goto(`/courses/${ENC.id}/answers`)
  await expect(page.getByRole("region", { name: Q1 })).toContainText(
    "half a thought"
  )
  const q2 = page.getByRole("region", { name: Q2 })
  await expect(q2).toContainText("one shared key")
  await expect(q2).toContainText("longer keys take longer to guess")
})
