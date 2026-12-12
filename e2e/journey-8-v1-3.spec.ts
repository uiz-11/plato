import { expect, test, type Page } from "@playwright/test"

import { ratingsReady } from "./rating"
import { ENC, LEAP, Seed } from "./seed"

// e2e journey 8 (v1.3 T010): one pass through the v1.3 stories, a `test.step`
// per story named with its SC. The fine cases (keys, two tabs, input method
// composition) stay in each task's own spec; this journey only shows that the
// stories work together on one course and in one session.
//
// Steps: Resume Read (T007), time up at Read with Recall now (T006), typed
// reviews with a look-back (T004, T003), the v1.4 lead-in reviews, a checkpoint
// answered over two sessions with its result (T005), and Reread (T009). Each
// step seeds its own session on the same database, so a step reads only what
// its own story wrote.

let seed: Seed
test.beforeAll(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const READING = ENC.lessons[0] // Lesson 1, at Read: four `##` sections
const DONE = ENC.lessons[1] // Lesson 2, completed in an earlier session
const DONE_TITLE = "Reread Lesson 2, Fingerprints for data"
const SECTIONS = [
  "One key for both directions",
  "The method is not the secret",
  "Why longer keys matter",
  "The catch",
]
const PLACE = `read:${ENC.id}:${READING}`
const LINE = "Picking up where you stopped · Read from the start"

const section = (page: Page, n: number) =>
  page.getByRole("heading", { level: 2, name: SECTIONS[n], exact: true })

/** Scrolls so section `n`'s heading sits just under the player header. */
async function scrollToSection(page: Page, n: number) {
  await section(page, n).evaluate((h) => {
    const header = document.querySelector('[data-slot="player-header"]')!
    const below = header.getBoundingClientRect().bottom + 8
    window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - below)
  })
}

/** The heading's top as a fraction of the viewport below the player header. */
const placeOf = (page: Page, n: number) =>
  section(page, n).evaluate((h) => {
    const header = document.querySelector('[data-slot="player-header"]')!
    const top = header.getBoundingClientRect().bottom
    return (h.getBoundingClientRect().top - top) / (window.innerHeight - top)
  })

test("journey 8: the v1.3 stories in one session @phone", async ({ page }) => {
  // Lesson 2 finished earlier; lesson 1 waits at Read; nothing else is due.
  seed
    .reset()
    .completeLesson(ENC.id, DONE, -1)
    .startLesson(ENC.id, READING, { step: "read" })
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(page.getByRole("button", { name: "Done reading" })).toBeVisible()

  await test.step("US4 · Read keeps its place across × (SC-004)", async () => {
    await scrollToSection(page, 2)
    await expect.poll(() => seed.draft(PLACE), { timeout: 5000 }).toBe("2")
    await page
      .getByRole("button", { name: "Exit session, progress saved" })
      .click()
    await expect(page).toHaveURL(/\/$/)
    await page.getByRole("button", { name: "Start session" }).click()
    // The section reached is in the top third, with the picking-up line.
    await expect(page.getByText(LINE)).toBeVisible()
    await expect.poll(() => placeOf(page, 2)).toBeGreaterThanOrEqual(0)
    expect(await placeOf(page, 2)).toBeLessThan(1 / 3)
  })

  await test.step("US4 · time up at Read asks once, and Recall now goes on (SC-004)", async () => {
    // The session's 15 minutes are used: Recall no longer fits.
    const id = new URL(page.url()).pathname.split("/").at(-1)!
    seed.activeMs(id, 15 * 60_000)
    await page.reload()
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(page.getByText("Recall while it's fresh?")).toBeVisible()
    // Until the answer arrives, Read stays the place: nothing of Recall is
    // recorded, and the saved section is kept for a reload (D29).
    expect(JSON.parse(seed.lessonRow(ENC.id, READING)!.position!)).toEqual({
      step: "read",
    })
    expect(seed.draft(PLACE)).toBe("2")
    expect(seed.sessionRow(id).ended_at).toBeNull()

    await page.getByRole("button", { name: "Recall now" }).click()
    await expect(
      page.getByRole("textbox", { name: "What do you remember?" })
    ).toBeVisible()
    // Done reading keeps no place (D23).
    expect(seed.draft(PLACE)).toBeUndefined()
    expect(seed.sessionRow(id).ended_at).toBeNull()
  })

  await test.step("US2 + US1 · a typed review is stored, and its look-back reads it and writes nothing (SC-001)", async () => {
    // The leap-years lesson done three days ago, its concepts due today.
    seed.reset()
    seed.completeLesson(LEAP.id, LEAP.lessons[0], -3).shownUp(-3)
    for (const c of LEAP.concepts)
      seed.schedule(LEAP.id, c, { due: 0, last: -3 })
    const label = (n: number) => `Review ${n} of 3 · ${LEAP.title}` as const
    await page.goto("/")
    await page.getByRole("button", { name: "Reviews only" }).click()
    await expect(page.getByRole("heading", { name: label(1) })).toBeVisible()
    const box = page.getByRole("textbox", { name: "Your answer · optional" })
    await box.fill("every fourth year")
    await page.getByRole("button", { name: "Show answer" }).click()
    await expect(page.getByRole("region", { name: "You wrote" })).toHaveText(
      /every fourth year$/
    )
    await ratingsReady(page)
    await page.getByRole("button", { name: "Partly" }).click()
    await expect(page.getByRole("heading", { name: label(2) })).toBeVisible()
    // Stored with the rating; the draft went with it.
    await expect.poll(() => seed.typed("review")).toEqual(["every fourth year"])
    expect(seed.drafts(`review:${LEAP.id}:`)).toEqual({})

    // The move to review 2 is saved too (a separate event) before the snapshot.
    const reviewsId = new URL(page.url()).pathname.split("/").at(-1)!
    await expect
      .poll(() => JSON.parse(seed.sessionRow(reviewsId).position))
      .toEqual({ unit: "reviews", index: 1 })

    // Previous: the finished review, read-only, with what was written.
    const before = seed.learnerRows()
    await page.getByRole("button", { name: "Previous" }).click()
    await expect(page.getByRole("heading", { name: label(1) })).toBeVisible()
    await expect(page.getByText("every fourth year")).toBeVisible()
    for (const key of ["1", "2", "3", "Enter"]) await page.keyboard.press(key)
    await page.waitForTimeout(300)
    expect(seed.learnerRows()).toEqual(before)
    await page.getByRole("button", { name: "Back to review 2" }).click()
    await expect(page.getByRole("heading", { name: label(2) })).toBeVisible()
    expect(seed.learnerRows()).toEqual(before)
  })

  await test.step("v1.4 FR-001 · Lesson 2 opens with Lesson 1's concepts as reviews; a not-due one keeps its text and changes no schedule", async () => {
    seed.reset().completeLesson(ENC.id, ENC.lessons[0], -1)
    for (const c of ENC.firstLessonConcepts)
      seed.schedule(ENC.id, c, { due: 2, last: -1 })
    const schedules = seed.schedules(ENC.id)
    await page.goto("/")
    await page.getByRole("button", { name: "Start session" }).click()
    await expect(page.locator("header h1")).toHaveText("Reviews then Lesson 2")
    await expect(
      page.getByRole("heading", { name: `Review 1 of 3 · ${ENC.title}` })
    ).toBeVisible()
    await page
      .getByRole("textbox", { name: "Your answer · optional" })
      .fill("the key")
    await page.getByRole("button", { name: "Show answer" }).click()
    await ratingsReady(page)
    await page.getByRole("button", { name: "Forgot" }).click()
    // The answer and its text are kept; no schedule moves (v1.4 D24).
    await expect.poll(() => seed.typed("review")).toEqual(["the key"])
    expect(seed.schedules(ENC.id)).toEqual(schedules)
  })

  await test.step("US3 · a checkpoint over two sessions lists all six, Reread writes nothing, a row looks back (SC-003)", async () => {
    // Module 1: three answered in an earlier session, three in this one;
    // wrong: bits and vendor (earlier), and the question of both lessons.
    seed.reset()
    const MODULE = "shared-secrets"
    const QUEUE = ENC.checkpoints.slice(0, 6)
    const mc = (optionId: string, type: "mc" | "scenario" = "mc") => ({
      kind: "exercise",
      confidence: "sure",
      response: { type, optionId },
    })
    const live = seed.session(
      ENC.id,
      { unit: "checkpoint", moduleId: MODULE, index: QUEUE.length },
      { checkpointQueue: QUEUE }
    )
    const earlier = "earlier-session"
    seed
      .attempt("checkpoint", ENC.id, {
        offset: -1,
        sessionId: earlier,
        exerciseId: "x-secrets-key",
        response: mc("x-secrets-key-copy"),
      })
      .attempt("checkpoint", ENC.id, {
        offset: -1,
        sessionId: earlier,
        exerciseId: "x-secrets-bits",
        correct: false,
        response: {
          kind: "exercise",
          confidence: "sure",
          response: { type: "fill", text: "24" },
        },
      })
      .attempt("checkpoint", ENC.id, {
        offset: -1,
        sessionId: earlier,
        exerciseId: "x-secrets-vendor",
        correct: false,
        response: mc("x-secrets-vendor-secret", "scenario"),
      })
      .attempt("checkpoint", ENC.id, {
        offset: 0,
        sessionId: live,
        exerciseId: "x-secrets-download",
        response: mc("x-secrets-download-hash"),
      })
      .attempt("checkpoint", ENC.id, {
        offset: 0,
        sessionId: live,
        exerciseId: "x-secrets-spot",
        correct: false,
        response: {
          kind: "exercise",
          confidence: "sure",
          response: {
            type: "spot",
            sentenceId: "x-secrets-spot-aes",
            fixId: "x-secrets-spot-nokey",
          },
        },
      })
      .attempt("checkpoint", ENC.id, {
        offset: 0,
        sessionId: live,
        exerciseId: "x-secrets-short",
        correct: null,
        selfMark: "full",
        response: {
          kind: "exercise",
          confidence: null,
          response: { type: "short", text: "collisions", ticked: [0, 1, 2] },
        },
      })
    await page.goto(`/session/${live}`)
    await expect(
      page.getByRole("heading", { name: "Module 1 checkpoint" })
    ).toBeVisible()
    // Three wrong across both sessions; every exercise listed.
    await expect(page.getByText("3 of 6 right")).toBeVisible()
    const rows = page.locator("button[data-right]")
    await expect(rows).toHaveCount(6)
    await expect(rows.and(page.locator('[data-right="false"]'))).toHaveCount(3)
    await expect(
      page.getByText("The ideas behind the three you missed come back")
    ).toBeVisible()
    // Reread opens a whole lesson and writes nothing.
    const before = seed.learnerRows()
    const reread = page.getByRole("button", { name: /^Reread Lesson/ }).first()
    await reread.click()
    const sheet = page.getByRole("dialog")
    await expect(sheet).toContainText("min read")
    await page.keyboard.press("Escape")
    await expect(sheet).toHaveCount(0)
    expect(seed.learnerRows()).toEqual(before)
    // A row opens its look-back; Next walks to the end and lands on the result.
    const question = (await rows.first().innerText())
      .split("\n")
      .find((l) => l.length > 10)!
    await rows.first().click()
    const back = page.locator('[data-slot="look-back"]')
    await expect(back.locator("h2")).toContainText(/^[1-6] of 6/)
    // It is the clicked row's own question, not just any screen.
    await expect(back).toContainText(question.slice(0, 40))
    for (let i = 0; i < 6; i++) {
      const next = page.getByRole("button", { name: "Next" })
      if (!(await next.isVisible())) break
      await next.click()
    }
    await expect(back).toHaveCount(0)
    await expect(page.getByText("3 of 6 right")).toBeVisible()
    expect(seed.learnerRows()).toEqual(before)
  })

  await test.step("Reread · a finished lesson opens from Syllabus and writes nothing (SC-001)", async () => {
    seed.reset().completeLesson(ENC.id, DONE, -1)
    await page.goto(`/courses/${ENC.id}/syllabus`)
    await expect(page.getByRole("button", { name: DONE_TITLE })).toBeVisible()
    const before = seed.learnerRows()
    await page.getByRole("button", { name: DONE_TITLE }).click()
    const sheet = page.getByRole("dialog")
    await expect(sheet.locator("[data-slot=sheet-title]")).toHaveText(
      "Lesson 2 · Fingerprints for data"
    )
    await sheet.getByRole("button", { name: "Close" }).click()
    await expect(sheet).toBeHidden()
    expect(seed.learnerRows()).toEqual(before)
  })
})
