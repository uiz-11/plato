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

import { axe } from "./audit"
import { Seed } from "./seed"

// Affected exercises (v1.5 T004; FR-003; D31-D37; wireframes A6-A8): a
// correction names a multiple-choice and a short answer of Lesson 1's Recall.
// Each shows the line and the box, is never scored, and the short answer is
// not rated.

const COURSE = "affected-encryption-4t8q"
const REQUEST = "2b7e1c90-5d3a-4f68-9a14-7c0e8d2b5f13"
const BUILT = `${process.env.PLATO_E2E_DB_PATH}.built`
const [L1] = LESSONS
const MC = "e-shared-key-recall"
const SHORT = "e-kerckhoffs-recall"
const RIGHT = "Kerckhoffs' principle says the design may be public."

function publish() {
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
    writeFileSync(
      join(to, "corrections.yaml"),
      `corrections:
  - lesson: ${L1.id}
    passage: there are only 25 useful shifts
    right: ${RIGHT}
    source: src-shannon
    exercises: [${MC}, ${SHORT}]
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
})
test.afterEach(() => {
  seed.reset().close()
})

const confidence = (page: Page, name: string) =>
  page
    .getByRole("group", { name: "How sure are you?" })
    .getByRole("button", { name, exact: true })

test("an affected exercise shows the line and the box, is not scored, and a short answer is not rated @phone", async ({
  page,
}) => {
  publish()
  seed.startLesson(
    COURSE,
    L1.id,
    { step: "recall", phase: "exercises", index: 0 },
    [MC, SHORT]
  )
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()

  // The multiple-choice one: the line and the box above the prompt (A6).
  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 2 · multiple choice" })
  ).toBeVisible()
  const line = page.locator("[data-slot=affected-line]")
  await expect(line).toContainText("A correction affects this exercise")
  const box = page.getByRole("complementary", { name: "Correction" })
  await expect(box).toContainText(RIGHT)
  await expect(box.getByRole("link")).toHaveCount(1)
  expect(await axe(page)).toEqual([])
  const [b, prompt] = await Promise.all([
    box.boundingBox(),
    page.getByText("same key").first().boundingBox(),
  ])
  expect(b!.y).toBeLessThan(prompt!.y)

  // A wrong answer with Sure is not requeued: it is never scored.
  await page.getByText("Alice's public key").click()
  await confidence(page, "Sure").click()
  await expect(page.getByRole("region", { name: "Feedback" })).toBeVisible()
  await expect(
    page.getByRole("region", { name: "Feedback" })
  ).not.toContainText("You'll see this again")
  await expect
    .poll(() => seed.attempts("recall").map((a) => a.exercise_id))
    .toEqual([MC])
  expect(seed.recallQueue(COURSE, L1.id)).toEqual([MC, SHORT])
  // The client's queue did not grow either: still two exercises.
  await expect(
    page.getByRole("heading", { name: "Exercise 1 of 2 · multiple choice" })
  ).toBeVisible()
  await page.reload()
  await expect(line).toBeVisible()
  await expect(box).toBeVisible()
  await page.getByRole("button", { name: "Next" }).click()

  // The short answer: written, submitted, sample shown, no ratings and one
  // Next (A7, A8).
  await expect(
    page.getByRole("heading", { name: "Exercise 2 of 2 · short answer" })
  ).toBeVisible()
  await expect(line).toBeVisible()
  await page
    .getByRole("textbox", { name: /Why do cryptographers publish/ })
    .fill("so that the design can be studied")
  await page.getByRole("button", { name: "Submit" }).click()
  await expect(page.getByText("Sample answer")).toBeVisible()
  await expect(
    page.getByRole("group", { name: "Your answer was" })
  ).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Next" })).toHaveCount(1)
  await page.getByRole("button", { name: "Next" }).click()
  await expect
    .poll(() => seed.attempts("recall").map((a) => [a.exercise_id, a.grade]))
    .toEqual([
      [MC, expect.any(String)],
      [SHORT, null],
    ])
})
