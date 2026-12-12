import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { ratingsReady } from "./rating"
import { ENC, Seed } from "./seed"

// Lead-in reviews replace Warm up (v1.4 T003, FR-001, wireframes A1, A2):
// Lesson 1's first three concepts are asked as reviews before Lesson 2.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const [, KERCKHOFFS] = ENC.firstLessonConcepts

/** Lesson 1 done yesterday, its concepts scheduled; `due` ones due today. */
function lesson1Done(due: string[] = []) {
  seed.completeLesson(ENC.id, ENC.lessons[0], -1)
  for (const c of ENC.firstLessonConcepts)
    seed.schedule(ENC.id, c, { due: due.includes(c) ? 0 : 2, last: -1 })
}

/** The steps row: a text label on a phone, segments on desktop. */
async function expectGuessFirstOfThree(page: Page) {
  if (test.info().project.name === "phone")
    await expect(
      page.getByRole("main").getByText("Step 1 of 3 · Guess first")
    ).toBeVisible()
  else
    await expect(
      page.getByRole("list", { name: "Lesson steps" }).getByRole("listitem")
    ).toHaveText([/Guess first/, /Read/, /Recall/])
}

test("Lesson 2 the day after Lesson 1 asks three reviews, then Guess first with three steps @phone", async ({
  page,
}) => {
  lesson1Done([KERCKHOFFS])
  const before = seed.schedules(ENC.id)
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  // The only reviews are the lead-in: the title reads as any review block's.
  await expect(page.locator("header h1")).toHaveText("Reviews then Lesson 2")
  expect(await axe(page)).toEqual([])

  for (let n = 1; n <= 3; n++) {
    await expect(
      page.getByRole("heading", { name: `Review ${n} of 3 · ${ENC.title}` })
    ).toBeVisible()
    await page.getByRole("button", { name: "Show answer" }).click()
    await ratingsReady(page)
    await page.getByRole("button", { name: "Forgot" }).click()
  }

  await expect(page.locator("header h1")).toHaveText(
    "Lesson 2 · Fingerprints for data"
  )
  await expectGuessFirstOfThree(page)
  await expect(page.getByRole("radio").first()).toBeVisible()

  // The due one rated Forgot moved; the two not due did not (v1.4 D24).
  const after = seed.schedules(ENC.id)
  for (const c of ENC.firstLessonConcepts)
    if (c === KERCKHOFFS) expect(after[c]).not.toEqual(before[c])
    else expect(after[c]).toEqual(before[c])
})

test("a look-back at a review hides the lesson's steps row, and it comes back on Next (#175) @phone", async ({
  page,
}) => {
  lesson1Done()
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  for (let n = 1; n <= 3; n++) {
    await page.getByRole("button", { name: "Show answer" }).click()
    await ratingsReady(page)
    await page.getByRole("button", { name: "Remembered" }).click()
  }
  await expectGuessFirstOfThree(page)

  await page.getByRole("button", { name: /Previous/ }).click()
  await expect(
    page.getByRole("heading", { name: `Review 3 of 3 · ${ENC.title}` })
  ).toBeVisible()
  await expect(page.getByRole("list", { name: "Lesson steps" })).toHaveCount(0)
  await expect(page.getByRole("main").getByText(/^Step \d of 3/)).toHaveCount(0)

  await page.getByRole("button", { name: /Next/ }).click()
  await expectGuessFirstOfThree(page)
})

test("Keep going opens the next lesson with no lead-in (v1.4 D22) @phone", async ({
  page,
}) => {
  lesson1Done()
  const ended = seed.session(ENC.id, { unit: "end", screen: "summary" })
  await page.goto(`/session/${ended}`)
  await page.getByRole("button", { name: "Keep going" }).click()
  await expect(page).not.toHaveURL(new RegExp(ended))
  await expect(page.locator("header h1")).toHaveText(
    "Lesson 2 · Fingerprints for data"
  )
  await expectGuessFirstOfThree(page)
  await expect(page.getByRole("heading", { name: /^Review / })).toHaveCount(0)
  expect(seed.reviewGrades()).toEqual([])
})
