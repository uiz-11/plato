import { expect, test, type Locator, type Page } from "@playwright/test"

import { LESSONS } from "../test/partial"
import { publishBuiltCourse } from "./built-course"
import { ENC, Seed } from "./seed"

// The course header by width (#188). From 768 px the sidebar shows, so below
// 1024 px a single row left the title about 150 px wide. Now:
// - below 768: the phone layout, the status block or main button full width;
// - 768 to 1023: two rows, the title on one line and the build status or the
//   main button under it, left-aligned with the cover at its own width;
// - from 1024: one row, the status or the button beside the title.

const BUILT = "header-tides-built-7q2w"
const REQUEST = "7f3a4b5c-6d7e-4f8a-9b0c-1d2e3f4a5b6c"

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterEach(() => {
  seed.reset().close()
})

const box = async (l: Locator) => (await l.boundingBox())!

/** The header's parts: cover, title, and the status or the main button. */
async function parts(page: Page, side: "status" | "button") {
  const header = page.locator("[data-slot=course-header]")
  const title = header.locator("h1")
  await expect(title).toBeVisible()
  const target =
    side === "status"
      ? header.locator("[data-slot=course-build-status]")
      : header.locator("form button")
  await expect(target).toBeVisible()
  const lineHeight = await title.evaluate((h) =>
    parseFloat(getComputedStyle(h).lineHeight)
  )
  return {
    header: await box(header),
    cover: await box(header.locator("[data-slot=cover-tile]")),
    title: await box(title),
    lineHeight,
    target: await box(target),
  }
}

/** A built course with Lesson 2 queued: the header shows its build status. */
async function withStatus(page: Page) {
  publishBuiltCourse(BUILT, REQUEST)
  seed
    .request(REQUEST, "How tides work")
    .completeLesson(BUILT, LESSONS[0].id, -2)
    .holdQueue()
    .partBuild("b-l2", REQUEST, BUILT, "lesson", LESSONS[1].id)
    .noticesShown()
  await page.goto(`/courses/${BUILT}/syllabus`)
  return parts(page, "status")
}

/** A course in progress: the header shows its main button. */
async function withButton(page: Page) {
  seed.completeLesson(ENC.id, ENC.lessons[0], -2)
  await page.goto(`/courses/${ENC.id}/syllabus`)
  return parts(page, "button")
}

for (const [side, open] of [
  ["status", withStatus],
  ["button", withButton],
] as const) {
  for (const width of [768, 1023]) {
    test.describe(`${width} px, ${side}`, () => {
      test.use({ viewport: { width, height: 900 } })
      test(`two rows: the title on one line, the ${side} under it at its own width`, async ({
        page,
      }) => {
        const p = await open(page)
        expect(Math.round(p.title.height / p.lineHeight)).toBe(1)
        // Under the cover and title, left-aligned with the cover.
        expect(p.target.y).toBeGreaterThanOrEqual(p.cover.y + p.cover.height)
        expect(Math.abs(p.target.x - p.header.x)).toBeLessThanOrEqual(1)
        // Its own width, not the header's.
        expect(p.target.width).toBeLessThan(p.header.width * 0.6)
      })
    })
  }

  test.describe(`1024 px, ${side}`, () => {
    test.use({ viewport: { width: 1024, height: 900 } })
    test(`one row: the ${side} beside the title`, async ({ page }) => {
      const p = await open(page)
      expect(Math.round(p.title.height / p.lineHeight)).toBe(1)
      expect(p.target.x).toBeGreaterThan(p.title.x + p.title.width)
      expect(p.target.y).toBeLessThan(p.cover.y + p.cover.height)
    })
  })

  test.describe(`767 px, ${side}`, () => {
    test.use({
      viewport: { width: 767, height: 900 },
      isMobile: true,
      hasTouch: true,
    })
    test(`the phone layout: the ${side} full width under the title`, async ({
      page,
    }) => {
      const p = await open(page)
      expect(p.target.y).toBeGreaterThanOrEqual(p.cover.y + p.cover.height)
      expect(Math.abs(p.target.width - p.header.width)).toBeLessThanOrEqual(1)
    })
  })
}
