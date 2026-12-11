import { expect, test, type Page, type Request } from "@playwright/test"

import { axe, isPhone, tapTargets } from "./audit"
import { ENC, Seed } from "./seed"

// Rereading a completed lesson from Syllabus (v1.3 T009, FR-014, SC-001,
// wireframes M1–M4, D15–D19): only a Completed title opens the brief, the sheet
// names the lesson and opens at the top with no guesses, every way of closing
// returns focus to the title, and nothing is written.

let seed: Seed
test.beforeAll(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const LESSON_1 = "Locks with one key"
const TITLE = `Reread Lesson 1, ${LESSON_1}`

/** Lesson 1 completed with a wrong guess, Lesson 2 under way, unsent text. */
function seedCourse(withSession: boolean) {
  seed
    .reset()
    .completeLesson(ENC.id, ENC.lessons[0], -1)
    .guess(ENC.id, ENC.lessons[0], "g-caesar", "g-caesar-millions")
    .startLesson(ENC.id, ENC.lessons[1], { step: "read" })
    .saveDraft(`recall:${ENC.id}:${ENC.lessons[1]}`, "half a thought")
  for (const c of ENC.firstLessonConcepts)
    seed.schedule(ENC.id, c, { due: 1, last: -1 })
  if (withSession)
    seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[1] })
}

/**
 * Requests that could write (D19): anything but a GET, a Server Action, or
 * an `/api/` call other than the shell's build stream. The brief's images and
 * fonts may load.
 */
function watchWrites(page: Page): Request[] {
  const seen: Request[] = []
  page.on("request", (r) => {
    if (
      r.method() !== "GET" ||
      r.headers()["next-action"] !== undefined ||
      (new URL(r.url()).pathname.startsWith("/api/") &&
        // The shell's build stream: read-only, and it reconnects on its own.
        new URL(r.url()).pathname !== "/api/builds/events")
    )
      seen.push(r)
  })
  return seen
}

async function openSheet(page: Page) {
  await page.getByRole("button", { name: TITLE }).click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toBeVisible()
  // Settled: mid-transition it is part transparent, which axe reads as low
  // contrast.
  await page.evaluate(async () => {
    // Transitions start a frame after the class change.
    for (let i = 0; i < 2; i++)
      await new Promise((r) => requestAnimationFrame(r))
    await Promise.all(document.getAnimations().map((a) => a.finished))
  })
  return sheet
}

/** Closed, with focus back on the title and the page where it was (D18). */
async function expectClosed(page: Page, scrollY: number) {
  await expect(page.getByRole("dialog")).toBeHidden()
  await expect(page.getByRole("button", { name: TITLE })).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY)
}

for (const withSession of [false, true]) {
  test(`a completed lesson's title rereads its brief and writes nothing${
    withSession ? ", with a session in progress" : ""
  } @phone`, async ({ page }) => {
    seedCourse(withSession)
    await page.goto(`/courses/${ENC.id}/syllabus`)
    await expect(page.getByRole("button", { name: TITLE })).toBeVisible()
    const before = seed.learnerRows()
    const writes = watchWrites(page)

    // Only Completed titles open a brief (D18): the others stay plain text.
    const rows = page.locator("[data-slot=lesson-row]")
    await expect(rows).toHaveCount(ENC.lessons.length)
    for (const i of [1, 2, 3]) {
      await expect(
        rows.nth(i).getByRole("button", { name: /^Reread/ })
      ).toHaveCount(0)
      await expect(rows.nth(i)).toContainText(`${i + 1}. `)
      await expect(
        rows
          .nth(i)
          .locator("a, button")
          .filter({ hasText: `${i + 1}. ` })
      ).toHaveCount(0)
    }

    // A scrolled page, so a lost scroll position shows.
    await page.setViewportSize({
      width: page.viewportSize()!.width,
      height: 420,
    })
    await page.evaluate(() => window.scrollTo(0, 40))
    await page.getByRole("button", { name: TITLE }).scrollIntoViewIfNeeded()
    const scrollY = await page.evaluate(() => window.scrollY)
    expect(scrollY).toBeGreaterThan(0)

    // First, while nothing has been focused yet: opened by a click that
    // doesn't focus the title, as in Safari, closing still returns focus to it
    // (D18), not to the body or a title focused earlier.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await expect(page.getByRole("button", { name: TITLE })).not.toBeFocused()
    await page.getByRole("button", { name: TITLE }).dispatchEvent("click")
    await expect(page.getByRole("dialog")).toBeVisible()
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close" })
      .click()
    await expectClosed(page, scrollY)

    // The whole lesson, from the top, with no guesses (D16, D17, WF-M2).
    const sheet = await openSheet(page)
    await expect(sheet.locator("[data-slot=sheet-title]")).toHaveText(
      `Lesson 1 · ${LESSON_1}`
    )
    await expect(sheet.getByText(/^~\d+ min read$/)).toBeVisible()
    // Full width on a phone (WF-M4), up to 576 px beside the page (WF-M2).
    expect((await sheet.boundingBox())!.width).toBe(
      isPhone(test.info().project.name) ? page.viewportSize()!.width : 576
    )
    await expect(sheet.getByText("In the brief")).toHaveCount(0)
    await expect(
      sheet.getByRole("heading", { level: 1, name: LESSON_1 })
    ).toBeVisible()
    await expect(sheet.getByRole("region", { name: "Your guess" })).toHaveCount(
      0
    )
    await expect(sheet.getByText("Millions")).toHaveCount(0)
    await expect(sheet.getByText(/How many useful keys/)).toHaveCount(0)
    expect(
      await sheet.evaluate(
        (el) => el.querySelector<HTMLElement>(".overflow-y-auto")!.scrollTop
      )
    ).toBe(0)
    expect(await axe(page)).toEqual([])
    if (isPhone(test.info().project.name))
      expect(await tapTargets(page)).toEqual([])

    await sheet.getByRole("button", { name: "Close" }).click()
    await expectClosed(page, scrollY)

    // From the keyboard too: Enter on the title, Esc to close.
    await page.getByRole("button", { name: TITLE }).focus()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toBeVisible()
    await page.keyboard.press("Escape")
    await expectClosed(page, scrollY)

    // A phone's sheet is full width (WF-M4): nothing outside it to click.
    if (!isPhone(test.info().project.name)) {
      await openSheet(page)
      await page.mouse.click(10, 300)
      await expectClosed(page, scrollY)
    }

    expect(writes.map((r) => `${r.method()} ${r.url()}`)).toEqual([])
    await page.reload()
    await expect(page.getByRole("button", { name: TITLE })).toBeVisible()
    expect(seed.learnerRows()).toEqual(before)
  })
}
