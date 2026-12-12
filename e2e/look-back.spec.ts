import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { ENC, LEAP, Seed } from "./seed"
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
  // Tab goes past it, from the answer box to the main button (D51, D63).
  await page.getByRole("heading", { name: review(1) }).focus()
  await page.keyboard.press("Tab")
  await expect(
    page.getByRole("textbox", { name: "Your answer · optional" })
  ).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "Show answer" })).toBeFocused()
})

test("No key answers or writes anything behind a look-back @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)
  // The live review is ready to be rated: its keys are live under the screen.
  await page.getByRole("button", { name: "Show answer" }).click()
  await ratingsReady(page)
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
  // Still looking back, still on the same screen, and nothing was rated.
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  await page.waitForTimeout(300)
  expect(seed.learnerRows()).toEqual(before)

  await page.getByRole("button", { name: "Back to review 2" }).click()
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
  await expect(page.getByRole("button", { name: "Remembered" })).toBeVisible()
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

test("Previous gives up after 3 s with a rating unsent, and nothing opens later @phone", async ({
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
  const previous = page.getByRole("button", { name: "Previous" })
  await previous.click()
  // The press is seen to land: busy, no spinner.
  await expect(previous).toHaveAttribute("aria-busy", "true")
  await expect(previous).toHaveAttribute("aria-disabled", "true")
  // About 3 s later: the toast, nothing opened, the rating still unsent.
  await expect(
    page.getByText("Couldn't open that. Try again once you're back online.")
  ).toBeVisible({ timeout: 6000 })
  await expect(previous).not.toHaveAttribute("aria-busy", "true")
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
  expect(seed.reviewGrades()).toEqual([])

  // Back online the rating is saved, and no look-back opens by itself.
  offline = false
  await expect
    .poll(() => seed.reviewGrades(), { timeout: 20_000 })
    .toEqual(["remembered"])
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
  await previous.click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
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
  // Its move to the next review is a separate event: wait until the server
  // has it, or closing the tab would drop it.
  const id = page.url().split("/").pop()!
  await expect
    .poll(() => JSON.parse(seed.sessionRow(id).position))
    .toMatchObject({ unit: "reviews", index: 2 })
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

const GUESS = [ENC.id, ENC.lessons[0], "g-caesar", "g-caesar-millions"] as const

function lessonAtRead() {
  seed.startLesson(ENC.id, ENC.lessons[0], { step: "read" }).guess(...GUESS)
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[0] })
  return id
}

test("A finished step opens its first item from the steps row @phone", async ({
  page,
}) => {
  const id = lessonAtRead()
  await page.goto(`/session/${id}`)
  await expect(page.locator("header h1")).toHaveText(
    "Lesson 1 · Locks with one key"
  )
  const before = seed.learnerRows()
  const phone = test.info().project.name === "phone"
  if (phone) await page.getByRole("button", { name: /Step 3 of 4/ }).click()
  const guess = phone
    ? page.getByRole("menuitem", { name: /Guess first/ })
    : page
        .getByRole("list", { name: "Lesson steps" })
        .getByRole("button", { name: /Guess first/ })
  await guess.click()
  await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
  await expect(
    page.locator('[data-slot="look-back"] h2').first()
  ).toContainText("Guess 1 of")
  expect(seed.learnerRows()).toEqual(before)

  await page.getByRole("button", { name: /^Back to/ }).click()
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
  expect(seed.learnerRows()).toEqual(before)
})

test("Opening a look-back saves no draft, and the text is still there after @phone", async ({
  page,
}) => {
  seed
    .startLesson(ENC.id, ENC.lessons[0], { step: "recall", phase: "write" })
    .guess(...GUESS)
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[0] })
  await page.goto(`/session/${id}`)
  const box = page.getByRole("textbox", { name: "What do you remember?" })
  await box.fill("one shared secret key")
  const key = `recall:${ENC.id}:${ENC.lessons[0]}`
  expect(seed.draft(key)).toBeUndefined()
  const before = seed.learnerRows()

  // The field loses focus when the unit is made inert; that must not save.
  // Opened without a mouse press, so the field keeps focus until the unit
  // is made inert: a plain click would blur it, and save, on mouse down.
  await box.focus()
  await page
    .locator('[data-slot="previous"]')
    .evaluate((b) => (b as HTMLElement).click())
  await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
  await page.waitForTimeout(500)
  expect(seed.draft(key)).toBeUndefined()
  expect(seed.learnerRows()).toEqual(before)

  await page.getByRole("button", { name: /^Back to/ }).click()
  await expect(box).toHaveValue("one shared secret key")
})

test("Time's up while looking back does not end the session @phone", async ({
  page,
}) => {
  seed.startLesson(ENC.id, ENC.lessons[0], { step: "read" }).guess(...GUESS)
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[0] })
  seed.activeMs(id, 15 * 60_000 - 3000)
  await page.goto(`/session/${id}`)
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
  // Well past the limit.
  await page.waitForTimeout(5000)
  await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
  expect(seed.sessionRow(id).ended_at).toBeNull()
  await page.getByRole("button", { name: /^Back to/ }).click()
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
})

test("Back to … closes at once, however slow the server is @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()

  // A slow server: requests stay open and never answer.
  await page.route("**/*", (route) =>
    route.request().method() === "POST"
      ? new Promise<void>(() => {})
      : route.continue()
  )
  await page.getByRole("button", { name: "Back to review 2" }).click()
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0, {
    timeout: 1000,
  })
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
})

test("A finished step with nothing to open is not a choice in the phone menu @phone", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "the menu is a phone's")
  // At Read with no guess answered: Guess first is done, with no item.
  seed.startLesson(ENC.id, ENC.lessons[0], { step: "read" })
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[0] })
  await page.goto(`/session/${id}`)
  await page.getByRole("button", { name: /Step 3 of 4/ }).click()
  await expect(
    page.getByRole("menuitem", { name: /Guess first/ })
  ).toHaveAttribute("aria-disabled", "true")
})

test("A reload while looking back reopens the real place and writes nothing @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  const before = seed.learnerRows()

  await page.reload()
  await expect(page.getByRole("heading", { name: review(2) })).toBeVisible()
  await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)
  expect(seed.learnerRows()).toEqual(before)
})

const confidenceOf = (page: Page, name: "Sure" | "Not sure" | "Guess") =>
  page
    .getByRole("group", { name: "How sure are you?" })
    .getByRole("button", { name, exact: true })

test("From a checkpoint exercise Previous walks every earlier item to the first @phone", async ({
  page,
  request,
}) => {
  await request.post("/api/test/clock", { data: { days: 0 } })
  try {
    // As journey 4: Lesson 2 finished, the next day its reviews, then Checkpoint 1.
    seed.completeLesson(ENC.id, ENC.lessons[0], -1).shownUp(-1)
    seed.startLesson(ENC.id, ENC.lessons[1], { step: "answers", index: 0 }, [])
    await page.goto("/")
    await page.getByRole("button", { name: "Start session" }).click()
    // Saved at Add to your answers before v1.4: it opens complete (D7).
    await expect(
      page.getByRole("heading", { name: "Lesson 2 complete" })
    ).toBeVisible()
    await page
      .getByRole("button", { name: "Exit session, progress saved" })
      .click()
    await request.post("/api/test/clock", { data: { days: 1 } })
    await page.goto("/")
    await page.getByRole("button", { name: "Start session" }).click()
    for (let n = 1; n <= 3; n++) {
      await expect(
        page.getByRole("heading", {
          name: `Review ${n} of 3 · ${ENC.title}`,
        })
      ).toBeVisible()
      await page.getByRole("button", { name: "Show answer" }).click()
      await ratingsReady(page)
      await page.getByRole("button", { name: "Remembered" }).click()
    }

    // Exercise 1: a wrong Sure shows the re-ask note when answered live.
    const feedback = page.getByRole("region", { name: "Feedback" })
    await page.getByText("The AES source code").click()
    await confidenceOf(page, "Sure").click()
    await expect(feedback).toContainText("Not quite · you said Sure")
    await expect(feedback).toContainText(
      "You'll see this again later this session"
    )
    await page.getByRole("button", { name: "Next" }).click()
    await expect(
      page.getByRole("heading", { name: "2 of 6 · Lessons 1–2", exact: true })
    ).toBeVisible()
    // Its move to the next exercise is a separate event: wait for the server
    // to have it before the snapshot.
    const sessionId = page.url().split("/").pop()!
    await expect
      .poll(() => JSON.parse(seed.sessionRow(sessionId).position))
      .toMatchObject({ unit: "checkpoint", index: 1 })
    const before = seed.learnerRows()

    // Every earlier item, last first: exercise 1, then the three reviews.
    const label = page.locator('[data-slot="look-back"] h2')
    const previous = page.getByRole("button", { name: "Previous" })
    await previous.click()
    await expect(label).toHaveText("1 of 6 · Lessons 1–2")
    // Looked back at, the same answer does not promise a re-ask.
    await expect(page.getByText("Not quite · you said Sure")).toBeVisible()
    await expect(page.getByText("You'll see this again")).toHaveCount(0)
    for (const n of [3, 2, 1]) {
      await previous.click()
      await expect(label).toHaveText(`Review ${n} of 3 · ${ENC.title}`)
    }
    await expect(previous).toHaveAttribute("aria-disabled", "true")
    expect(seed.learnerRows()).toEqual(before)

    // And forward again to the live exercise.
    await page.getByRole("button", { name: "Next" }).click()
    await expect(label).toHaveText(`Review 2 of 3 · ${ENC.title}`)
    await page.getByRole("button", { name: /^Back to/ }).click()
    await expect(
      page.getByRole("heading", { name: "2 of 6 · Lessons 1–2", exact: true })
    ).toBeVisible()
    expect(seed.learnerRows()).toEqual(before)
  } finally {
    await request.post("/api/test/clock", { data: { days: 0 } })
  }
})

// Two exercises (v1.4 FR-003): multiple choice, then a short answer.
const RECALL_QUEUE = ["e-tropical-recall", "e-gregorian-recall"]

function recallExercise(index: number) {
  seed.startLesson(
    LEAP.id,
    LEAP.lessons[0],
    { step: "recall", phase: "exercises", index },
    RECALL_QUEUE
  )
  return seed.session(LEAP.id, { unit: "lesson", lessonId: LEAP.lessons[0] })
}

test("Back to Recall returns to the same exercise with its unsent pick @phone", async ({
  page,
}) => {
  const id = recallExercise(0)
  await page.goto(`/session/${id}`)
  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 2 · multiple choice" })
  ).toBeVisible()
  const pick = page.getByRole("radio", {
    name: "The months have different lengths",
  })
  await pick.click()
  await expect(pick).toBeChecked()
  const before = seed.learnerRows()

  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
  await page.getByRole("button", { name: "Back to exercise 1" }).click()

  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 2 · multiple choice" })
  ).toBeVisible()
  await expect(pick).toBeChecked()
  expect(seed.learnerRows()).toEqual(before)
})

test("Back to Recall returns to the same exercise with its unsent text @phone", async ({
  page,
}) => {
  const id = recallExercise(1)
  await page.goto(`/session/${id}`)
  const box = page.getByRole("textbox", {
    name: /./,
  })
  await expect(
    page.getByRole("heading", { name: /^Exercise 2 of 2/ })
  ).toBeVisible()
  await box.fill("every four years, except centuries not divisible by 400")
  const before = seed.learnerRows()

  await box.focus()
  await page
    .locator('[data-slot="previous"]')
    .evaluate((b) => (b as HTMLElement).click())
  await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
  await page.getByRole("button", { name: "Back to exercise 2" }).click()

  await expect(
    page.getByRole("heading", { name: /^Exercise 2 of 2/ })
  ).toBeVisible()
  await expect(box).toHaveValue(
    "every four years, except centuries not divisible by 400"
  )
  expect(seed.learnerRows()).toEqual(before)
})

test.describe("a Recall short answer's look-back (v1.4 D15)", () => {
  const GREGORIAN = "e-gregorian-recall"
  const EXPLANATION =
    "The rule is divisible by 4, except by 100, unless by 400."

  /** The short answer answered as `response`, then an mc on screen. */
  async function lookBack(page: Page, response: unknown) {
    seed.startLesson(
      LEAP.id,
      LEAP.lessons[0],
      { step: "recall", phase: "exercises", index: 1 },
      [GREGORIAN, "e-tropical-recall"]
    )
    const id = seed.session(LEAP.id, {
      unit: "lesson",
      lessonId: LEAP.lessons[0],
    })
    seed.attempt("recall", LEAP.id, {
      offset: 0,
      sessionId: id,
      conceptId: "c-gregorian-rule",
      exerciseId: GREGORIAN,
      correct: null,
      selfMark: "partial",
      response: { kind: "exercise", response, confidence: null },
    })
    await page.goto(`/session/${id}`)
    await expect(
      page.getByRole("heading", { name: "Exercise 2 of 2 · multiple choice" })
    ).toBeVisible()
    const before = seed.learnerRows()
    await page.getByRole("button", { name: "Previous" }).click()
    const view = page.locator('[data-slot="look-back"]')
    await expect(view).toBeVisible()
    await expect(view.getByText("Sample answer")).toBeVisible()
    return { view, before }
  }

  test("a rated one shows the rating, with no checklist and no explanation @phone", async ({
    page,
  }) => {
    const { view, before } = await lookBack(page, {
      type: "short",
      text: "centuries skip unless divisible by 400",
      rating: "partly",
    })
    await expect(
      view.getByText("centuries skip unless divisible by 400")
    ).toBeVisible()
    await expect(view.getByText("You said: Partly right")).toBeVisible()
    await expect(
      view.getByRole("button", { name: "In the brief" })
    ).toBeVisible()
    await expect(view.getByRole("checkbox")).toHaveCount(0)
    await expect(view.getByText(EXPLANATION)).toHaveCount(0)
    await expect(view.getByRole("button", { name: "Why?" })).toHaveCount(0)
    expect(await axe(page)).toEqual([])
    expect(seed.learnerRows()).toEqual(before)
  })

  test("one ticked before v1.4 shows its checklist as stored and its explanation @phone", async ({
    page,
  }) => {
    const { view, before } = await lookBack(page, {
      type: "short",
      text: "centuries skip unless divisible by 400",
      ticked: [1],
    })
    const point = (text: string) =>
      view.getByRole("listitem").filter({ hasText: text }).getByRole("checkbox")
    await expect(point("Century years are an exception")).not.toBeChecked()
    await expect(
      point("Divisible by 400 makes them leap years again")
    ).toBeChecked()
    await expect(view.getByText(EXPLANATION)).toBeVisible()
    await expect(view.getByText(/^You said:/)).toHaveCount(0)
    expect(seed.learnerRows()).toEqual(before)
  })
})

test("Previous stays disabled while the only finished item is the answered one on screen @phone", async ({
  page,
  request,
}) => {
  await request.post("/api/test/clock", { data: { days: 0 } })
  try {
    // Lessons 1–2 done and nothing due: Today opens Checkpoint 1.
    seed.completeLesson(ENC.id, ENC.lessons[0], -1)
    seed.completeLesson(ENC.id, ENC.lessons[1], -1).shownUp(-1)
    await page.goto("/")
    await page.getByRole("button", { name: "Start session" }).click()
    await expect(page).toHaveURL(/\/session\//)
    await page.getByText("The AES source code").click()
    await confidenceOf(page, "Sure").click()
    await expect(page.getByRole("region", { name: "Feedback" })).toBeVisible()
    // Its own answer is on screen: nothing is earlier, so nothing to open.
    const previous = page.getByRole("button", { name: "Previous" })
    await expect(previous).toHaveAttribute("aria-disabled", "true")
    await previous.click({ force: true })
    await expect(page.locator('[data-slot="look-back"]')).toHaveCount(0)

    // Next, and the answered exercise is earlier: Previous opens it.
    await page.getByRole("button", { name: "Next" }).click()
    await expect(previous).not.toHaveAttribute("aria-disabled", "true")
    await previous.click()
    await expect(page.locator('[data-slot="look-back"] h2')).toContainText(
      "1 of 6"
    )
  } finally {
    await request.post("/api/test/clock", { data: { days: 0 } })
  }
})

test("The main button sits at the right of the footer on desktop", async ({
  page,
}) => {
  test.skip(test.info().project.name === "phone", "desktop footer")
  leapDue()
  await page.goto("/")
  await page.getByRole("button", { name: "Reviews only" }).click()
  const main = await page.locator('[data-slot="player-main"]').boundingBox()
  const button = await page
    .getByRole("button", { name: "Show answer" })
    .boundingBox()
  // Its right edge is the column's (A1 note 3), not next to Previous.
  expect(button!.x + button!.width).toBeGreaterThan(main!.x + main!.width - 40)
  // At its own width, not stretched across the column.
  expect(button!.width).toBeLessThan(main!.width / 2)
})

test("A look-back at a review keeps the progress segments, ringed on the one looked at @phone", async ({
  page,
}) => {
  leapDue()
  await rateFirstReview(page)
  await page.getByRole("button", { name: "Previous" }).click()
  await expect(page.getByRole("heading", { name: review(1) })).toBeVisible()
  const segments = page.locator('[data-slot="look-back"] ol[aria-hidden] li')
  await expect(segments).toHaveCount(3)
  const ring = (i: number) =>
    segments.nth(i).evaluate((el) => getComputedStyle(el).boxShadow)
  // Above the label, as live (A7).
  const top = await segments.first().boundingBox()
  const label = await page.locator('[data-slot="look-back"] h2').boundingBox()
  expect(top!.y).toBeLessThan(label!.y)
  expect(await ring(0)).not.toBe("none")
  expect(await ring(1)).toBe("none")
  expect(await ring(2)).toBe("none")
})

test("Warm up · none in the phone menu is not labelled Later @phone", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "the menu is a phone's")
  seed.startLesson(ENC.id, ENC.lessons[0], { step: "read" })
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[0] })
  await page.goto(`/session/${id}`)
  await page.getByRole("button", { name: /Step 3 of 4/ }).click()
  const none = page.getByRole("menuitem", { name: /Warm up · none/ })
  await expect(none).toBeVisible()
  await expect(none).not.toContainText("Later")
})
