import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { ratingsReady } from "./rating"
import { LEAP, Seed } from "./seed"

// Exercises (T16, §9.3, WF-D2, WF-F1 to WF-F3): each of the five types
// answers, marks and resumes after a reload, in reviews and in Recall.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const LESSON = LEAP.lessons[0]
const confidence = (page: Page, name: "Sure" | "Not sure" | "Guess") =>
  page
    .getByRole("group", { name: "How sure are you?" })
    .getByRole("button", { name, exact: true })
const feedback = (page: Page) => page.getByRole("region", { name: "Feedback" })

test("Recall exercises: multiple choice, scenario and a retry @phone", async ({
  page,
}) => {
  // Two exercises (v1.4 FR-003); the retry does not count toward them.
  seed.startLesson(
    LEAP.id,
    LESSON,
    { step: "recall", phase: "exercises", index: 0 },
    ["e-tropical-recall", "e-julian-recall"]
  )
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(page).toHaveURL(/\/session\//)

  // Multiple choice, wrong and Sure (WF-F1): re-queued.
  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 2 · multiple choice" })
  ).toBeVisible()
  await expect(confidence(page, "Sure")).toBeDisabled()
  expect(await axe(page)).toEqual([])
  await page.getByText("The months have different lengths").click()
  await confidence(page, "Sure").click()
  await expect(feedback(page)).toContainText("Not quite · you said Sure")
  await expect(feedback(page)).toContainText(
    "You'll see this again later this session"
  )
  await expect(feedback(page)).toContainText("so each 365-day year falls short")
  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 3 · multiple choice" })
  ).toBeVisible()
  expect(await axe(page)).toEqual([])
  await expect
    .poll(() => seed.recallQueue(LEAP.id, LESSON))
    .toEqual(["e-tropical-recall", "e-julian-recall", "e-tropical-recall"])

  // A reload shows the same feedback, picks marked in text.
  await page.reload()
  await expect(feedback(page)).toContainText("Not quite · you said Sure")
  await expect(feedback(page)).toContainText(
    "You'll see this again later this session"
  )
  await expect(page.getByText("Your answer", { exact: true })).toBeVisible()
  await expect(page.getByText("Correct", { exact: true })).toBeVisible()

  // "In the brief" opens the brief in a sheet (R3).
  await page.getByRole("button", { name: "In the brief" }).click()
  const sheet = page.getByRole("dialog", { name: "In the brief" })
  await expect(sheet).toBeVisible()
  await expect(
    sheet.getByRole("heading", { name: "The leap-year rule", level: 1 })
  ).toBeVisible()
  // Checked once it has faded in: mid-fade, text has too little contrast.
  await expect(sheet).toHaveCSS("opacity", "1")
  // …scrolled to the exercise's anchor, below the sheet's header.
  const anchor = page.locator("#brief-sheet-a-tropical-year")
  await expect
    .poll(async () => {
      const [a, s] = await Promise.all([
        anchor.boundingBox(),
        sheet.boundingBox(),
      ])
      return a && s ? Math.round(a.y - s.y) : null
    })
    .toBeLessThan(80)
  expect(await axe(page)).toEqual([])
  await page.keyboard.press("Escape")
  await expect(sheet).toBeHidden()
  await page.getByRole("button", { name: "Next" }).click()

  // Scenario, right with Guess (WF-F3): counts as not learned yet.
  await expect(
    page.getByRole("heading", { name: "Exercise 2 of 3 · scenario" })
  ).toBeVisible()
  await expect(page.getByText("for 1,000 years")).toBeVisible()
  await page.getByText("It moves earlier by about 8 days").click()
  await confidence(page, "Guess").click()
  await expect(feedback(page)).toContainText(
    "Right, but you guessed · Counts as not learned yet"
  )
  await expect(feedback(page)).toContainText(
    "Julian years run about 11 minutes"
  )
  await page.reload()
  await expect(feedback(page)).toContainText("Right, but you guessed")
  await page.getByRole("button", { name: "Next" }).click()

  // The retry, right and Sure: just "Right", the explanation behind Why?
  await expect(
    page.getByRole("heading", { name: "Exercise 3 of 3 · multiple choice" })
  ).toBeVisible()
  await page
    .getByText("The seasons take about a quarter of a day longer than 365 days")
    .click()
  await page.keyboard.press("1")
  await expect(feedback(page)).toContainText("Right")
  await expect(feedback(page)).not.toContainText("falls short")
  await page.getByRole("button", { name: "Why?" }).click()
  await expect(feedback(page)).toContainText("falls short")
  await page.getByRole("button", { name: "Next" }).click()

  await expect
    .poll(() => JSON.parse(seed.lessonRow(LEAP.id, LESSON)!.position!))
    .toEqual({ step: "done" })
  expect(seed.attempts("recall")).toEqual([
    {
      exercise_id: "e-tropical-recall",
      correct: 0,
      confidence: "sure",
      self_mark: null,
      grade: "forgot",
      is_retry: 0,
    },
    {
      exercise_id: "e-julian-recall",
      correct: 1,
      confidence: "guess",
      self_mark: null,
      grade: "forgot",
      is_retry: 0,
    },
    {
      exercise_id: "e-tropical-recall",
      correct: 1,
      confidence: "sure",
      self_mark: null,
      grade: "remembered",
      is_retry: 1,
    },
  ])
})

test("Recall short answer: written, then rated once, with no explanation (v1.4 FR-004) @phone", async ({
  page,
}) => {
  const GREGORIAN = "e-gregorian-recall"
  const draftKey = `short:${LEAP.id}:${GREGORIAN}`
  seed.startLesson(
    LEAP.id,
    LESSON,
    { step: "recall", phase: "exercises", index: 1 },
    ["e-tropical-recall", GREGORIAN]
  )
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(
    page.getByRole("heading", { name: "Exercise 2 of 2 · short answer" })
  ).toBeVisible()

  // Before Submit the screen is today's (A3 note 1): no confidence.
  const box = page.getByRole("textbox", {
    name: "Explain why 2000 was a leap year but 1900 was not.",
  })
  await expect(page.getByRole("button", { name: "Submit" })).toBeDisabled()
  await expect(
    page.getByRole("group", { name: "How sure are you?" })
  ).toHaveCount(0)
  await box.fill("centuries skip unless divisible by 400")
  await page.reload()
  await expect(box).toHaveValue("centuries skip unless divisible by 400")
  await page.getByRole("button", { name: "Submit" }).click()

  // A rating within RATING_GUARD_MS of Submit is ignored, by tap or key.
  const ratings = page.getByRole("group", { name: "Your answer was" })
  await ratings.getByRole("button", { name: "Right", exact: true }).click()
  await page.keyboard.press("3")
  await page.waitForTimeout(150)
  expect(seed.attempts("recall")).toEqual([])
  await expect(page.getByText("Sample answer")).toBeVisible()

  // What was written above the sample, at full width (A3 note 4, A4).
  const wrote = page.locator("section", { hasText: "You wrote" })
  const sample = page.locator("section", { hasText: "Sample answer" })
  const [w, a] = await Promise.all([wrote.boundingBox(), sample.boundingBox()])
  expect(w!.y + w!.height).toBeLessThanOrEqual(a!.y)
  expect(Math.round(w!.width)).toBe(Math.round(a!.width))
  await expect(wrote).toContainText("centuries skip unless divisible by 400")

  // No checklist, no explanation and no Why?; In the brief stays (A3 note 3).
  await expect(page.getByRole("checkbox")).toHaveCount(0)
  await expect(page.getByText("Tick what you covered")).toHaveCount(0)
  await expect(feedback(page)).toHaveCount(0)
  await expect(page.getByText("divisible by 4, except by 100")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Why?" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "In the brief" })).toBeVisible()

  // Worst to best, with keys 1 to 3 (D13).
  await expect(ratings.getByRole("button")).toHaveText([
    "Not right",
    "Partly right",
    "Right",
  ])
  for (const [name, key] of [
    ["Not right", "1"],
    ["Partly right", "2"],
    ["Right", "3"],
  ])
    await expect(
      ratings.getByRole("button", { name, exact: true })
    ).toHaveAttribute("aria-keyshortcuts", key)

  // A reload returns to the rating, not to the write box (D14).
  await page.reload()
  await expect(ratings).toBeVisible()
  await expect(wrote).toContainText("centuries skip unless divisible by 400")
  await ratingsReady(page, "Your answer was")
  expect(await axe(page)).toEqual([])

  await page.keyboard.press("2")
  await expect(
    page.getByRole("heading", { name: "Lesson 1 complete" })
  ).toBeVisible()
  expect(seed.attempts("recall")).toEqual([
    {
      exercise_id: GREGORIAN,
      correct: null,
      confidence: null,
      self_mark: "partial",
      grade: "partly",
      is_retry: 0,
    },
  ])
  expect(seed.draft(draftKey)).toBeUndefined()
  expect(
    await page.evaluate(
      (k) => localStorage.getItem(`plato:short-check:${k}`),
      draftKey
    )
  ).toBeNull()
})

test("Recall short answer: a local copy with ticks from before v1.4 opens at the rating (D14) @phone", async ({
  page,
}) => {
  const GREGORIAN = "e-gregorian-recall"
  const draftKey = `short:${LEAP.id}:${GREGORIAN}`
  seed.startLesson(
    LEAP.id,
    LESSON,
    { step: "recall", phase: "exercises", index: 1 },
    ["e-tropical-recall", GREGORIAN]
  )
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  const box = page.getByRole("textbox", {
    name: "Explain why 2000 was a leap year but 1900 was not.",
  })
  await box.fill("every four years")
  await box.blur()
  await expect.poll(() => seed.draft(draftKey)).toBeDefined()
  // As v1.3 left it: submitted, two points ticked.
  await page.evaluate(
    (k) =>
      localStorage.setItem(
        `plato:short-check:${k}`,
        JSON.stringify({ ticked: [0, 1] })
      ),
    draftKey
  )
  await page.reload()
  await expect(
    page.getByRole("group", { name: "Your answer was" })
  ).toBeVisible()
  await expect(page.getByText("every four years")).toBeVisible()
  await expect(page.getByRole("checkbox")).toHaveCount(0)
  await ratingsReady(page, "Your answer was")
  await page.getByRole("button", { name: "Not right" }).click()
  await expect(
    page.getByRole("heading", { name: "Lesson 1 complete" })
  ).toBeVisible()
  expect(seed.attempts("recall")).toMatchObject([
    { exercise_id: GREGORIAN, self_mark: "none", grade: "forgot" },
  ])
})

test("review exercises: multiple choice, spot the error and fill in the blank @phone", async ({
  page,
}) => {
  // Each concept's next version is its review exercise (§7.4). They come
  // in id order: c-gregorian-rule (mc), c-julian (spot), c-tropical-year (fill).
  seed.completeLesson(LEAP.id, LESSON, -3).shownUp(-3)
  seed.schedule(LEAP.id, "c-gregorian-rule", { due: 0, last: -3, cursor: 2 })
  seed.schedule(LEAP.id, "c-julian", { due: 0, last: -3, cursor: 1 })
  seed.schedule(LEAP.id, "c-tropical-year", { due: 0, last: -3, cursor: 1 })
  await page.goto("/")
  await page.getByRole("button", { name: "Reviews only" }).click()
  await expect(page).toHaveURL(/\/session\//)
  const label = (n: number) => `Review ${n} of 3 · ${LEAP.title}`

  // Multiple choice, answered from the keyboard: arrows pick, 2 is Not sure.
  await expect(page.getByRole("heading", { name: label(1) })).toBeVisible()
  await expect(confidence(page, "Not sure")).toBeDisabled()
  await page.getByRole("radio", { name: "2400" }).click()
  // With the ⋯ menu open, the number keys belong to the menu.
  await page.getByRole("button", { name: "More" }).click()
  await expect(page.getByRole("menu")).toBeVisible()
  await page.keyboard.press("1")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toBeHidden()
  await expect(feedback(page)).toHaveCount(0)
  await page.getByRole("radio", { name: "2400" }).click()
  await page.keyboard.press("2")
  await expect(feedback(page)).toContainText("Right, but you weren't sure")
  await page.reload()
  await expect(feedback(page)).toContainText("Right, but you weren't sure")
  await page.getByRole("button", { name: "Next" }).click()

  // Spot the error (WF-G1 shape): confidence waits for both parts.
  await expect(page.getByRole("heading", { name: label(2) })).toBeVisible()
  await expect(
    page.getByText("Part 1 · Which sentence is wrong?")
  ).toBeVisible()
  await page
    .getByText(
      "Its average year was about 11 minutes shorter than the seasons."
    )
    .click()
  await expect(confidence(page, "Sure")).toBeDisabled()
  await page.getByText("Its average year matched the seasons exactly.").click()
  // The buttons fade in as they enable; axe must not sample mid-fade (T014).
  await expect(confidence(page, "Sure")).toHaveCSS("opacity", "1")
  expect(await axe(page)).toEqual([])
  await confidence(page, "Sure").click()
  await expect(feedback(page)).toContainText("Not quite · you said Sure")
  // A wrong Sure grows the block.
  await expect(
    page.getByRole("heading", { name: `Review 2 of 4 · ${LEAP.title}` })
  ).toBeVisible()
  await page.reload()
  await expect(feedback(page)).toContainText("Not quite · you said Sure")
  await page.getByRole("button", { name: "Next" }).click()

  // Fill in the blank (WF-D2): Submit waits for a word; case and
  // punctuation do not matter.
  await expect(
    page.getByRole("heading", { name: `Review 3 of 4 · ${LEAP.title}` })
  ).toBeVisible()
  const blank = page.getByRole("textbox", { name: "Type the missing word" })
  await blank.fill("  ")
  await expect(confidence(page, "Sure")).toBeDisabled()
  await blank.fill("Tropical!")
  await confidence(page, "Sure").click()
  await expect(feedback(page)).toContainText("Right")
  await expect(page.getByRole("button", { name: "Why?" })).toBeVisible()
  await page.reload()
  await expect(page.getByText("Tropical!")).toBeVisible()
  await page.getByRole("button", { name: "Next" }).click()

  // The retry of the spot-the-error item, then the end of the block.
  await expect(
    page.getByRole("heading", { name: `Review 4 of 4 · ${LEAP.title}` })
  ).toBeVisible()
  await page
    .getByText(
      "Its average year was about 11 minutes shorter than the seasons."
    )
    .click()
  await page
    .getByText("Its average year was about 11 minutes longer than the seasons.")
    .click()
  await confidence(page, "Sure").click()
  await expect(feedback(page)).toContainText("Right")
  await page.getByRole("button", { name: "Next" }).click()
  await expect(
    page.getByRole("heading", { name: "Session complete", level: 2 })
  ).toBeVisible()

  expect(
    seed.attempts("review").map((a) => [a.exercise_id, a.grade, a.is_retry])
  ).toEqual([
    ["e-gregorian-review", "partly", 0],
    ["e-julian-review", "forgot", 0],
    ["e-tropical-review", "remembered", 0],
    ["e-julian-review", "remembered", 1],
  ])
})
