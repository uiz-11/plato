import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"

import { LESSONS, PARTIAL_ID, partialRoot } from "../test/partial"

import { axe, isPhone, tapTargets } from "./audit"
import { Seed } from "./seed"

// Showing corrections (v1.5 T003; FR-002, FR-007; D21–D28): a built course
// with a `corrections.yaml` draws the wrong passage with a dotted underline,
// its box after the block, and a mark in the Syllabus row that opens the
// lesson's reread at the first correction.

const COURSE = "corrected-encryption-9k2m"
const REQUEST = "7c2d9b1e-4a6f-4d53-8e0a-1f3b5c7d9e21"
const BUILT = `${process.env.PLATO_E2E_DB_PATH}.built`
const [L1] = LESSONS
const PASSAGE = "there are only 25 useful shifts"
const RIGHT =
  "There are 25 useful shifts, and a computer tries them in no time."

function publish(corrections: boolean) {
  const root = partialRoot([L1])
  try {
    const from = join(root, "courses", PARTIAL_ID)
    const to = join(BUILT, "courses", COURSE)
    writeFileSync(
      join(from, "course.yaml"),
      readFileSync(join(from, "course.yaml"), "utf8").replace(
        /^id: .*$/m,
        `id: ${COURSE}`
      )
    )
    rmSync(to, { recursive: true, force: true })
    mkdirSync(to, { recursive: true })
    for (const name of ["course.yaml", "lessons", "assets", "_audit"])
      if (existsSync(join(from, name)))
        cpSync(join(from, name), join(to, name), { recursive: true })
    cpSync(join(from, "built.json"), join(to, "built.json"))
    if (corrections)
      writeFileSync(
        join(to, "corrections.yaml"),
        `corrections:
  - lesson: ${L1.id}
    passage: ${PASSAGE}
    right: ${RIGHT}
    source: src-shannon
    exercises: []
    by: lesson-symmetric-ciphers
    at: "2026-12-10T10:00:00Z"
`
      )
    writeFileSync(
      join(BUILT, "published.json"),
      JSON.stringify({
        courses: [
          {
            id: COURSE,
            publishedAt: "2026-12-01T00:00:00Z",
            requestId: REQUEST,
          },
        ],
      })
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
  seed.completeLesson(COURSE, L1.id, -3)
})
test.afterEach(() => {
  seed.reset().close()
})

const mark = (page: Page) => page.getByRole("button", { name: /correction/ })

test("a correction is underlined at its passage, boxed after the block, and opened from the Syllabus mark @phone", async ({
  page,
}, info) => {
  publish(true)
  await page.goto(`/courses/${COURSE}/syllabus`)
  const row = page
    .locator("[data-slot=lesson-row]")
    .filter({ hasText: "1. Locks with one key" })
  const visible = row.locator("[data-slot=corrections-mark]:visible")
  await expect(visible).toHaveText("1 correction")
  await expect(
    row.getByRole("button", { name: "1 correction to Lesson 1" }).first()
  ).toBeAttached()

  await visible.click()
  const sheet = page.getByRole("dialog")
  const underlined = sheet.locator("[data-slot=correction-mark]")
  await expect(underlined).toHaveText(PASSAGE)
  // What is drawn, not a data attribute: a dotted underline, no link look.
  await expect(underlined).toHaveCSS("text-decoration-line", "underline")
  await expect(underlined).toHaveCSS("text-decoration-style", "dotted")

  const box = sheet.getByRole("complementary", { name: "Correction" })
  await expect(box).toContainText(RIGHT)
  await expect(box.getByRole("link")).toHaveCount(1)
  // The mark opened it at the correction: its block starts 48 px under the
  // header and focus is on the box (D28).
  await expect(box).toBeFocused()
  const body = sheet.locator("div.overflow-y-auto")
  const gap = await underlined.evaluate(
    (el, b) => {
      const block = el.closest("p")!.getBoundingClientRect().top
      return block - (b as HTMLElement).getBoundingClientRect().top
    },
    await body.elementHandle()
  )
  expect(Math.round(gap)).toBe(48)
  await expect(underlined).toHaveAttribute(
    "aria-describedby",
    (await box.getAttribute("id"))!
  )
  expect(await axe(page)).toEqual([])
  if (isPhone(info.project.name)) expect(await tapTargets(page)).toEqual([])

  await page.keyboard.press("Escape")
  await expect(sheet).toBeHidden()
  await expect(visible).toBeFocused()

  // The title opens the same lesson from the top, the correction in place.
  await row.getByRole("button", { name: /^Reread Lesson 1/ }).click()
  await expect(sheet.locator("[data-slot=correction]")).toHaveCount(1)
  await expect(sheet.locator("[data-slot=correction-mark]")).toHaveText(PASSAGE)
})

test("without corrections.yaml the row has no mark and the brief no box", async ({
  page,
}) => {
  publish(false)
  await page.goto(`/courses/${COURSE}/syllabus`)
  await expect(mark(page)).toHaveCount(0)
  await page.getByRole("button", { name: /^Reread Lesson 1/ }).click()
  await expect(page.getByRole("dialog")).toContainText("one key")
  await expect(page.locator("[data-slot=correction]")).toHaveCount(0)
  await expect(page.locator("[data-slot=correction-mark]")).toHaveCount(0)
})

test("statuses start at one x and the action column ends at one x on a computer", async ({
  page,
}, info) => {
  test.skip(isPhone(info.project.name), "the columns are the computer layout")
  publish(true)
  await page.goto(`/courses/${COURSE}/syllabus`)
  const rows = page.locator(
    "[data-slot=lesson-row], [data-slot=checkpoint-row]"
  )
  const edges = await rows.evaluateAll((els) =>
    els.map((el) => {
      const s = el
        .querySelector("[data-slot=row-status]")!
        .getBoundingClientRect()
      const a = el
        .querySelector("[data-slot=row-action]")!
        .getBoundingClientRect()
      return {
        statusX: Math.round(s.left),
        statusW: Math.round(s.width),
        actionRight: Math.round(a.right),
        actionW: Math.round(a.width),
      }
    })
  )
  expect(edges.length).toBeGreaterThan(4)
  expect(new Set(edges.map((e) => e.statusX)).size).toBe(1)
  expect(new Set(edges.map((e) => e.actionRight)).size).toBe(1)
  expect(new Set(edges.map((e) => e.statusW))).toEqual(new Set([200]))
  expect(new Set(edges.map((e) => e.actionW))).toEqual(new Set([112]))
})
