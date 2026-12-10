import { expect, test, type Page } from "@playwright/test"

import { ENC, Seed } from "./seed"

// e2e journey 8 (v1.3 T010): one pass through the v1.3 stories, a `test.step`
// per story named with its SC. The fine cases (keys, two tabs, input method
// composition) stay in each task's own spec; this journey only shows that the
// stories work together on one course and in one session.
//
// Written so far: Resume Read (T007), time up at Read with Recall now (T006)
// and Reread (T009). To add as their tasks merge: reviews with typed answers
// (T004), a warm-up (T008), a look-back from Recall (T003), a checkpoint over
// two sessions (T005).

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

  await test.step("Reread · a finished lesson opens from Syllabus and writes nothing (SC-001)", async () => {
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
