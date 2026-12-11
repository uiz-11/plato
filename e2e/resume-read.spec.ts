import { expect, test, type Page } from "@playwright/test"

import { ENC, Seed } from "./seed"

// Resume Read (v1.3 T007, FR-012, SC-004, wireframe L4, D20–D26): Read
// follows the brief's `##` section the learner is at, saves its number as a
// draft, and reopens there with "Picking up where you stopped · Read from the
// start"; Done reading keeps nothing.

let seed: Seed
test.beforeAll(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

// Lesson 1's brief has four `##` sections.
const LESSON = ENC.lessons[0]
const TITLE = "Locks with one key"
const SECTIONS = [
  "One key for both directions",
  "The method is not the secret",
  "Why longer keys matter",
  "The catch",
]
const KEY = `read:${ENC.id}:${LESSON}`
const LINE = "Picking up where you stopped · Read from the start"
const FROM_START = "Read from the start"

/** Lesson 1 at Read, nothing else due. */
function atRead() {
  seed.reset().startLesson(ENC.id, LESSON, { step: "read" })
}

async function startSession(page: Page) {
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(page.getByRole("button", { name: "Done reading" })).toBeVisible()
}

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

/** The heading's top, as a fraction of the viewport below the header. */
async function placeOf(page: Page, n: number): Promise<number> {
  return section(page, n).evaluate((h) => {
    const header = document.querySelector('[data-slot="player-header"]')!
    const top = header.getBoundingClientRect().bottom
    return (h.getBoundingClientRect().top - top) / (window.innerHeight - top)
  })
}

/** Opened at section `n`: its heading in the top third, the line above it. */
async function expectOpenAt(page: Page, n: number) {
  await expect.poll(() => placeOf(page, n)).toBeGreaterThanOrEqual(0)
  expect(await placeOf(page, n)).toBeLessThan(1 / 3)
  const line = page.getByText(LINE)
  await expect(line).toBeVisible()
  await expect(line).toHaveCount(1)
  const [lineBox, headBox] = [
    await line.boundingBox(),
    await section(page, n).boundingBox(),
  ]
  expect(lineBox!.y + lineBox!.height).toBeLessThanOrEqual(headBox!.y)
  expect(headBox!.y - (lineBox!.y + lineBox!.height)).toBeLessThan(40)
  // The end of the section before shows above the line (L4).
  const header = await page.locator("[data-slot=player-header]").boundingBox()
  expect(lineBox!.y - (header!.y + header!.height)).toBeGreaterThanOrEqual(40)
}

const localCopy = (page: Page) =>
  page.evaluate((k) => localStorage.getItem(`plato:draft:${k}`), KEY)

test("Read reopens at the section reached after × and a reload, and Read from the start goes to the title @phone", async ({
  page,
}) => {
  atRead()
  await startSession(page)
  // Nothing saved: the top, with only the plain line of a lesson picked up
  // from an earlier session (D24).
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await expect(page.getByRole("button", { name: FROM_START })).toHaveCount(0)

  await scrollToSection(page, 2)
  // Sent about 1 s after the section last changed (D22).
  await expect.poll(() => seed.draft(KEY), { timeout: 5000 }).toBe("2")

  await page
    .getByRole("button", { name: "Exit session, progress saved" })
    .click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole("button", { name: "Start session" }).click()
  await expectOpenAt(page, 2)

  // A reload stays in the same session, and still opens there (D24).
  await page.reload()
  await expectOpenAt(page, 2)

  // Read from the start: the title, scrolled to and focused (D25).
  await page.getByRole("button", { name: FROM_START }).click()
  const title = page
    .getByRole("main")
    .getByRole("heading", { level: 1, name: TITLE })
  await expect(title).toBeFocused()
  await expect(title).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  // Above the first section nothing is reached (D21, D22).
  await expect.poll(() => seed.draft(KEY), { timeout: 5000 }).toBe("")
})

test("scrolling back up moves the place back (D21)", async ({ page }) => {
  atRead()
  await startSession(page)
  await scrollToSection(page, 2)
  await expect.poll(() => seed.draft(KEY), { timeout: 5000 }).toBe("2")
  await scrollToSection(page, 0)
  await expect.poll(() => seed.draft(KEY), { timeout: 5000 }).toBe("0")
  await page
    .getByRole("button", { name: "Exit session, progress saved" })
    .click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole("button", { name: "Start session" }).click()
  await expectOpenAt(page, 0)
})

test("Done reading right after a scroll keeps nothing (D23) @phone", async ({
  page,
}) => {
  atRead()
  await startSession(page)
  const sent: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST" && r.postData()?.includes(KEY)) sent.push(r.url())
  })
  await scrollToSection(page, 3)
  // Mirrored locally at once; the server save is still pending.
  await expect.poll(() => localCopy(page)).toContain('"text":"3"')
  expect(seed.draft(KEY)).toBeUndefined()
  await page.getByRole("button", { name: "Done reading" }).click()
  const atDone = sent.length
  await expect(
    page.getByRole("textbox", { name: "What do you remember?" })
  ).toBeVisible()
  await page.waitForTimeout(2000)
  expect(seed.draft(KEY)).toBeUndefined()
  expect(await localCopy(page)).toBeNull()
  // The pending save was cancelled, not just dropped by the server.
  expect(sent.slice(atDone)).toEqual([])
})

test("nothing is saved while Done reading is on its way (D23)", async ({
  page,
}) => {
  atRead()
  await startSession(page)
  const sent: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST" && r.postData()?.includes(KEY)) sent.push(r.url())
  })
  // Hold read-done back, so the learner can still scroll before Recall.
  await page.route("**/session/**", async (route) => {
    if (route.request().postData()?.includes("read-done"))
      await new Promise((r) => setTimeout(r, 2500))
    await route.continue()
  })
  await page.getByRole("button", { name: "Done reading" }).click()
  await scrollToSection(page, 2)
  await page.waitForTimeout(1500)
  await expect(
    page.getByRole("textbox", { name: "What do you remember?" })
  ).toBeVisible()
  // Server actions queue behind read-done, so a save would go out now.
  await page.waitForTimeout(1500)
  expect(sent).toEqual([])
  expect(seed.draft(KEY)).toBeUndefined()
  expect(await localCopy(page)).toBeNull()
})

test("the end of the page counts as the last section (D21)", async ({
  page,
}) => {
  atRead()
  await startSession(page)
  // Tall enough that at the end of the page the last heading is still below
  // the one-third line, yet the page can scroll.
  const { below, header, height } = await section(page, 3).evaluate((h) => ({
    below:
      document.documentElement.scrollHeight -
      (h.getBoundingClientRect().top + window.scrollY),
    header: document
      .querySelector('[data-slot="player-header"]')!
      .getBoundingClientRect().bottom,
    height: document.documentElement.scrollHeight,
  }))
  const tall = Math.ceil(1.5 * below + header + 40)
  expect(tall).toBeLessThan(height - 100)
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: tall,
  })
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight)
  )
  expect(await placeOf(page, 3)).toBeGreaterThan(1 / 3)
  await expect.poll(() => seed.draft(KEY), { timeout: 5000 }).toBe("3")
})

test("the place is sent at once when the page turns hidden (D22)", async ({
  page,
}) => {
  atRead()
  await startSession(page)
  await scrollToSection(page, 2)
  await expect.poll(() => localCopy(page)).toContain('"text":"2"')
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden" })
    document.dispatchEvent(new Event("visibilitychange"))
  })
  // Well before the 1 s debounce.
  await expect
    .poll(() => seed.draft(KEY), { timeout: 600, intervals: [50] })
    .toBe("2")
})

test("arriving from Guess first opens at the section, focused (D24) @phone", async ({
  page,
}) => {
  seed
    .reset()
    .startLesson(ENC.id, LESSON, { step: "guess", index: 1 })
    .guess(ENC.id, LESSON, "g-caesar", "g-caesar-millions")
    .saveDraft(KEY, "2")
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await page
    .getByText("A public, well-studied algorithm with a long random key")
    .click()
  await page.getByRole("button", { name: "Lock in guess" }).click()
  await expectOpenAt(page, 2)
  await expect(section(page, 2)).toBeFocused()
})

test("resuming near the end of the page keeps the saved section (D21, D24)", async ({
  page,
}) => {
  atRead()
  await startSession(page)
  const { below, header } = await section(page, 2).evaluate((h) => ({
    below:
      document.documentElement.scrollHeight -
      (h.getBoundingClientRect().top + window.scrollY),
    header: document
      .querySelector('[data-slot="player-header"]')!
      .getBoundingClientRect().bottom,
  }))
  // Taller than what follows section 2's heading: the resume scroll stops at
  // the end of the page, where the end rule would read the last section.
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: Math.ceil(below + header + 120),
  })
  seed.saveDraft(KEY, "2")
  await page
    .getByRole("button", { name: "Exit session, progress saved" })
    .click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(page.getByRole("button", { name: FROM_START })).toBeVisible()
  expect(
    await page.evaluate(
      () =>
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 1
    )
  ).toBe(true)
  await page.waitForTimeout(1500)
  expect(seed.draft(KEY)).toBe("2")
})

test("content growing above the resumed section keeps the place (D24)", async ({
  page,
}) => {
  atRead()
  seed.saveDraft(KEY, "2")
  await startSession(page)
  await expectOpenAt(page, 2)
  // An image loading above: the browser's scroll anchoring keeps section 2
  // where it was, so the one-third line still reads section 2.
  await page.evaluate(() => {
    const filler = document.createElement("div")
    filler.style.height = "400px"
    document.querySelector("article h1")!.after(filler)
  })
  await page.waitForTimeout(1500)
  expect(await placeOf(page, 2)).toBeLessThan(1 / 3)
  expect(seed.draft(KEY)).toBe("2")
})

test("a saved place that is not a section opens at the top (D24)", async ({
  page,
}) => {
  for (const text of ["abc", "-1", "4", "99", ""]) {
    atRead()
    seed.saveDraft(KEY, text)
    await startSession(page)
    expect(await page.evaluate(() => window.scrollY), text).toBe(0)
    await expect(page.getByRole("button", { name: FROM_START })).toHaveCount(0)
  }
})

test("a brief too short to scroll saves nothing (D21)", async ({ page }) => {
  atRead()
  await startSession(page)
  // Wider than the page, so it cannot scroll.
  await page.setViewportSize({ width: 1280, height: 8000 })
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(1500)
  expect(seed.draft(KEY)).toBeUndefined()
})

test("scrolling the reread sheet saves nothing (D26)", async ({ page }) => {
  seed
    .reset()
    .completeLesson(ENC.id, ENC.lessons[0], -1)
    .startLesson(ENC.id, ENC.lessons[1], { step: "read" })
  await page.goto(`/courses/${ENC.id}/syllabus`)
  const before = seed.learnerRows()
  await page.getByRole("button", { name: /^Reread Lesson 1,/ }).click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toBeVisible()
  await sheet.locator(".overflow-y-auto").evaluate((el) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
  })
  await page.waitForTimeout(1500)
  expect(seed.learnerRows()).toEqual(before)
})
