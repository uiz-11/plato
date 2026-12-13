import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { expect, test } from "@playwright/test"

import { LESSONS, PARTIAL_ID, partialRoot } from "../test/partial"

import { Seed } from "./seed"

// Deleting a course while it is open in other tabs (v1.4 T011; FR-009, D47,
// D48). The delete goes through the test-hooks route until T012 adds its
// buttons; everything after it is the session page and the Answers tab.

const COURSE = "delete-encryption-4h2m"
const REQUEST = "0b7c4f2e-3d5a-4e8f-9a1b-6c2d7e8f9a0b"
const BUILT = `${process.env.PLATO_E2E_DB_PATH}.built`
const [L1] = LESSONS
const Q1 = "How can two strangers agree on a secret over a public channel?"

/** Publishes the fixture course, renamed, with Lesson 1 built. */
function publishCourse() {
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
    mkdirSync(to, { recursive: true })
    for (const name of ["course.yaml", "lessons", "assets", "_audit"])
      if (existsSync(join(from, name)))
        cpSync(join(from, name), join(to, name), { recursive: true })
    cpSync(join(from, "built.json"), join(to, "built.json"))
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

test("a course deleted with a session and its Answers open in other tabs: later saves write nothing and the session lands on Today", async ({
  page,
  context,
  request,
}) => {
  publishCourse()
  seed
    .request(REQUEST, "How encryption works")
    .startLesson(COURSE, L1.id, { step: "recall", phase: "write" })
    .note(COURSE, "q1", "Deleted before the course")

  // A tab in the course's session, at Recall's write box.
  const session = await context.newPage()
  await session.goto("/")
  await session.getByRole("button", { name: "Start session" }).click()
  await expect(session).toHaveURL(/\/session\//)
  const box = session.getByRole("textbox", { name: "What do you remember?" })
  await expect(box).toBeVisible()

  // A tab on the Answers tab, where a note was just deleted: Undo shows.
  await page.goto(`/courses/${COURSE}/answers`)
  const q1 = page.getByRole("region", { name: Q1 })
  await q1.locator("[data-variant=note]").click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  const undo = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Note deleted" })
    .getByRole("button", { name: "Undo" })
  await expect(undo).toBeVisible()
  expect(seed.notes(COURSE)).toEqual([])

  const deleted = await request.post("/api/test/delete", {
    data: { courseId: COURSE },
  })
  expect(await deleted.json()).toEqual({ ok: true })
  const after = seed.learnerRows()
  expect(JSON.stringify(after)).not.toContain(COURSE)

  // The Undo of the note deleted before writes nothing.
  await undo.click()
  await expect(page.getByText("Couldn't restore the note")).toBeVisible()
  expect(seed.notes(COURSE)).toEqual([])

  // Typed text sent afterwards is dropped.
  await box.fill("one shared secret key")
  await box.blur()
  // The next save is stale: the tab lands on Today and saves nothing.
  await session.getByRole("button", { name: "Check" }).click()
  await expect(session).toHaveURL(/\/$/)
  expect(seed.draft(`recall:${COURSE}:${L1.id}`)).toBeUndefined()
  expect(seed.learnerRows()).toEqual(after)
})
