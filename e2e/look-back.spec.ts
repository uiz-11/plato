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

test("No key answers or writes anything behind a look-back @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)
  const before = seed.learnerRows()

  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  for (const key of [
    "1",
    "2",
    "3",
    "Enter",
    "Space",
    "ArrowRight",
    "ArrowLeft",
  ])
    await page.keyboard.press(key)
  await page.keyboard.press("Escape")
  // Still looking back, still on the same screen, and the database is as it was.
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  expect(seed.learnerRows()).toEqual(before)

  await page.getByRole("button", { name: "Back to review 2" }).click()
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
  expect(seed.learnerRows()).toEqual(before)
})

test("A look-back that cannot be read does not open @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)

  // The rating is saved; now the server cannot be reached.
  await page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue()
  )
  await page.getByRole("button", { name: "Previous" }).click()

  await expect(
    page.getByText("Couldn't open that. Try again once you're back online.")
  ).toBeVisible()
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
})

test("Previous waits for an unsent rating and opens once it is saved @phone", async ({
  page,
}) => {
  leapDue()
  await page.goto("/")
  await page.getByRole("button", { name: "Reviews only" }).click()
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)

  let offline = true
  await page.route("**/*", (route) =>
    offline && route.request().method() === "POST"
      ? route.abort()
      : route.continue()
  )
  await page.getByRole("button", { name: "Remembered" }).click()
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
  expect(seed.reviewGrades()).toEqual([])

  offline = false
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  expect(seed.reviewGrades()).toEqual(["remembered"])
})

test("Back to … in a tab that fell behind lands where the other tab is @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)

  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(other.getByRole("heading", { name: review(2) })).toBeVisible()
  await other.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(other)
  await other.getByRole("button", { name: "Remembered" }).click()
  await expect(other.getByRole("heading", { name: review(3) })).toBeVisible()
  await expect.poll(() => seed.reviewGrades().length).toBe(2)
  await other.close()

  // The list is read from the server: it holds the other tab's answer too.
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
  await page.getByRole("button", { name: "Back to review 2" }).click()
  // The player took the server's place, so the next rating is not refused.
  await expect(page.getByRole("heading", { name: review(3) })).toBeVisible()
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
  await page.getByRole("button", { name: "Remembered" }).click()
  await expect.poll(() => seed.reviewGrades().length).toBe(3)
  await expect(page.getByText("Couldn't save that")).toHaveCount(0)
})
