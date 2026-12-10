import { expect, test, type Page } from "@playwright/test"

import { LEAP, Seed } from "./seed"
import { ratingsReady } from "./rating"

// Looking back (v1.3 T003, FR-001–FR-004): read-only screens over the live
// one, Previous, Next and Back to …, and nothing written.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

function leapDue() {
  seed.completeLesson(LEAP.id, LEAP.lessons[0], -3).shownUp(-3)
  for (const c of LEAP.concepts) seed.schedule(LEAP.id, c, { due: 0, last: -3 })
}

const review = (n: number) => `Review ${n} of 3 · ${LEAP.title}` as const

async function rateFirstReview(page: Page) {
  await page.goto("/")
  await page.getByRole("button", { name: "Reviews only" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  await page.getByRole("button", { name: "Remembered" }).click()
  await expect.poll(() => seed.reviewGrades()).toEqual(["remembered"])
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
}

test("Previous opens the finished review, read-only, and Back to … returns @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)
  const before = seed.reviewGrades()

  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  await expect(page.getByText("You said:")).toBeVisible()
  await expect(page.getByText("Remembered", { exact: true })).toBeVisible()
  // Keys answer nothing behind the screen.
  await page.keyboard.press("1")
  await page.keyboard.press("Enter")
  expect(seed.reviewGrades()).toEqual(before)

  await page.getByRole("button", { name: "Back to review 2" }).click()
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
  expect(seed.reviewGrades()).toEqual(before)
})

test("Previous is disabled on the session's first screen @phone", async ({
  page,
}) => {
  leapDue()
  await page.goto("/")
  await page.getByRole("button", { name: "Reviews only" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  await expect(page.getByRole("button", { name: "Previous" })).toHaveAttribute(
    "aria-disabled",
    "true"
  )
})
