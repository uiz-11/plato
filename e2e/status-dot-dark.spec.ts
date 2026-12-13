import { expect, test } from "@playwright/test"

import { LESSONS } from "../test/partial"
import { publishBuiltCourse } from "./built-course"
import { Seed } from "./seed"

// The Not built dot in the dark theme (#187, #195). The dark red text token
// is paler so red text passes 4.5:1; a dot keeps a saturated red, so it still
// reads as red next to the amber Paused dot.

const COURSE = "dot-tides-built-7q2w"
const REQUEST = "8a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d"

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterEach(() => {
  seed.reset().close()
})
test.use({ colorScheme: "dark" })

test("the Not built dot is a saturated red in the dark theme", async ({
  page,
}) => {
  publishBuiltCourse(COURSE, REQUEST)
  seed
    .request(REQUEST, "How tides work")
    .completeLesson(COURSE, LESSONS[0].id, -2)
    .holdQueue()
    .partBuild(
      "b-l2",
      REQUEST,
      COURSE,
      "lesson",
      LESSONS[1].id,
      "Some claims still didn't match their sources"
    )
    .noticesShown()
  await page.goto(`/courses/${COURSE}/syllabus`)
  const status = page.locator("[data-slot=course-build-status]")
  await expect(status).toContainText("Lesson 2 wasn't built")
  // The dot as drawn, in CIELAB: its chroma is sqrt(a² + b²).
  const chroma = await status
    .locator("span[aria-hidden]")
    .first()
    .evaluate((dot) => {
      const ctx = document.createElement("canvas").getContext("2d")!
      ctx.fillStyle = getComputedStyle(dot).backgroundColor
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      // sRGB to CIELAB (D65).
      const lin = (v: number) => {
        v /= 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      }
      const [R, G, B] = [lin(r), lin(g), lin(b)]
      const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047
      const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
      const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
      const f = (t: number) =>
        t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
      const a = 500 * (f(X) - f(Y))
      const bb = 200 * (f(Y) - f(Z))
      return Math.hypot(a, bb)
    })
  // Measured: about 47 with the text token's red, about 88 with red-500.
  expect(chroma).toBeGreaterThan(70)
})
