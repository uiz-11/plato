import { dirname, join } from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

import type { Db } from "../lib/db/client"
import { LESSONS } from "../test/partial"
import { files, rowsNaming, TABLES, type SweepPlace } from "../test/sweep"
import { fakeChatGPTURL } from "./auth"
import { publishBuiltCourse } from "./built-course"
import { ratingsReady } from "./rating"
import { ENC, Seed } from "./seed"

// e2e journey 9 (v1.4 T013; D65–D71): one pass through the v1.4 stories, a
// `test.step` per story named with its SC. The fine cases stay in each task's
// own spec; this journey shows that the stories work together.

const GATE = "/api/test/builder-gate"
const DB = process.env.PLATO_E2E_DB_PATH!

let seed: Seed
test.beforeAll(() => {
  seed = new Seed().reset()
})
test.afterAll(async ({ request }) => {
  await request.post(GATE, { data: { hold: null, fail: false, release: true } })
  await request.post("/api/test/clock", { data: { days: 0 } })
  seed.reset().close()
})

const [, KERCKHOFFS] = ENC.firstLessonConcepts
const LESSON_2 = "Lesson 2 · Fingerprints for data"
const SHORT = "What is a hash collision, and why does finding one break a hash?"

// --- SC-001 ----------------------------------------------------------------

/**
 * The text boxes this screen asks the learner to fill, read from the page:
 * every visible textbox whose accessible name does not say "optional" (D67).
 */
async function neededBoxes(page: Page): Promise<string[]> {
  const tree = await page.locator("main").ariaSnapshot()
  // A box with no name is counted too: it cannot say it is optional.
  return [...tree.matchAll(/- textbox(?: "([^"]*)")?/g)]
    .map((m) => m[1] ?? "(unnamed)")
    .filter((name) => !/optional/i.test(name))
}

// --- SC-002 ----------------------------------------------------------------

type GateState = { hold: string | null; fail: boolean; held: number }
async function gate(
  page: Page,
  body: { hold?: string | null; fail?: boolean; release?: true }
): Promise<GateState> {
  const res = await page.request.post(GATE, { data: body })
  expect(res.ok()).toBe(true)
  return (await res.json()) as GateState
}
const held = async (page: Page) =>
  ((await (await page.request.get(GATE)).json()) as GateState).held
const status = (page: Page) =>
  page.locator("[data-slot=build-status] > span").first()
const line = (page: Page) =>
  page.locator("[data-slot=build-line]").filter({ visible: true })
const indicator = (page: Page) =>
  page.locator("[data-slot=build-indicator]").filter({ visible: true })

async function choose(page: Page, item: string) {
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: item }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
}

async function request(page: Page, text: string): Promise<string> {
  await page.goto("/new")
  await page.getByLabel("What do you want to learn, and why?").fill(text)
  await page.getByRole("button", { name: "Build course" }).click()
  await expect(page).toHaveURL("/")
  const b = seed.builds().find((x) => x.text === text)
  expect(b).toBeDefined()
  return b!.id
}
const build = (id: string) => seed.builds().find((x) => x.id === id)

// --- SC-003 ----------------------------------------------------------------

const COURSE = "journey-tides-9k2p"
const REQUEST = "7c3e1a2b-5d4f-4a6b-9c8d-0e1f2a3b4c5d"
const NOT_BUILT = "nb-journey"
const NOT_BUILT_TEXT = "Why do volcanoes erupt? For a trip to Iceland."
const [L1] = LESSONS

/**
 * Files naming any of `ids` in Plato's own data folders for this run: the
 * built root, the source stores and the build workspaces. The database sits in
 * the system's temporary folder, so T011's `dataFiles` (the database's whole
 * folder) would read far more than Plato's; these are its parts (D70).
 */
function filesNaming(ids: string[]): string[] {
  const out: string[] = []
  for (const dir of [
    `${DB}.built`,
    join(dirname(DB), "course-sources"),
    join(dirname(DB), "builds"),
  ])
    for (const [path, text] of Object.entries(files(dir)))
      if (ids.some((id) => path.includes(id) || text.includes(id)))
        out.push(join(dir, path))
  return out
}

/** The e2e database, opened read-only for T011's sweep (D70). */
function place(): SweepPlace & { close: () => void } {
  const sqlite = new Database(DB, { readonly: true })
  return {
    db: drizzle(sqlite) as unknown as Db,
    dbPath: DB,
    built: `${DB}.built`,
    close: () => sqlite.close(),
  }
}

test("journey 9: the v1.4 stories @phone", async ({ page, context }) => {
  test.setTimeout(240_000)
  await page.request.post("/api/test/clock", { data: { days: 0 } })
  await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
  await gate(page, { hold: null, fail: false, release: true })

  await test.step("SC-001: Lesson 2 the day after Lesson 1, with one concept due and a short answer in Recall", async () => {
    // Lesson 1 done yesterday; one of its concepts due today (D66).
    seed.completeLesson(ENC.id, ENC.lessons[0], -1)
    for (const c of ENC.firstLessonConcepts)
      seed.schedule(ENC.id, c, { due: c === KERCKHOFFS ? 0 : 2, last: -1 })

    await page.goto("/")
    await page.getByRole("button", { name: "Start session" }).click()
    await expect(page.locator("header h1")).toHaveText("Reviews then Lesson 2")
    // The lead-in reviews; their optional answer box is not counted.
    for (let n = 1; n <= 3; n++) {
      await expect(
        page.getByRole("heading", { name: `Review ${n} of 3 · ${ENC.title}` })
      ).toBeVisible()
      await page.getByRole("button", { name: "Show answer" }).click()
      await ratingsReady(page)
      await page.getByRole("button", { name: "Remembered" }).click()
    }

    // From Guess first to Lesson 2 complete, every box the page asks for.
    await expect(page.locator("header h1")).toHaveText(LESSON_2)
    const asked = new Set<string>()
    const look = async () => {
      for (const name of await neededBoxes(page)) asked.add(name)
    }

    const lock = page.getByRole("button", { name: "Lock in guess" })
    await expect(
      page.getByRole("heading", {
        name: "Guess 1 of 2 · It's fine to be wrong",
      })
    ).toBeVisible()
    await look()
    await page.getByText("They are the same length", { exact: true }).click()
    await lock.click()
    await expect(
      page.getByRole("heading", {
        name: "Guess 2 of 2 · It's fine to be wrong",
      })
    ).toBeVisible()
    await look()
    await page.getByText("As a slow, salted hash", { exact: true }).click()
    await lock.click()

    await expect(
      page.getByRole("button", { name: "Done reading" })
    ).toBeVisible()
    await look()
    await page.getByRole("button", { name: "Done reading" }).click()

    const write = page.getByRole("textbox", { name: "What do you remember?" })
    await expect(write).toBeVisible()
    await look()
    await write.fill("a fixed-length fingerprint, one-way, collisions break it")
    await page.getByRole("button", { name: "Check" }).click()

    // Two of three ticked: c-collision is missed, so its short answer is asked.
    await page
      .getByRole("checkbox", {
        name: "A hash function turns any input into a fixed-length fingerprint that changes completely if the input changes at all.",
      })
      .click()
    await page
      .getByRole("checkbox", {
        name: "A good hash is one-way, so passwords are stored as slow, salted hashes rather than as text.",
      })
      .click()
    await look()
    await page
      .getByRole("button", { name: /^Practice what you missed/ })
      .click()

    await expect(
      page.getByRole("heading", { name: /^Exercise 1 of 2 · short answer$/ })
    ).toBeVisible()
    await look()
    await page
      .getByRole("textbox", { name: SHORT })
      .fill("two inputs with one hash, so one can pass as the other")
    await page.getByRole("button", { name: "Submit" }).click()
    await ratingsReady(page, "Your answer was")
    await page.getByRole("button", { name: "Right", exact: true }).click()

    await expect(
      page.getByRole("heading", { name: /^Exercise 2 of 2 · / })
    ).toBeVisible()
    await look()
    await page.getByText("256 bits", { exact: true }).click()
    await page
      .getByRole("group", { name: "How sure are you?" })
      .getByRole("button", { name: "Sure", exact: true })
      .click()
    await page.getByRole("button", { name: "Next" }).click()

    await expect(
      page.getByRole("heading", { name: "Lesson 2 complete" })
    ).toBeVisible()
    await look()
    // SC-001: typing twice, Recall's write box and the short answer (D67).
    expect([...asked].sort()).toEqual(["What do you remember?", SHORT].sort())
  })

  await test.step("SC-002: pause with a second request running, continue, pause and resume all builds", async () => {
    seed.chatgpt({ offerSeen: true })
    await page.goto("/settings")
    await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
    await page
      .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
      .getByRole("button", { name: "Got it" })
      .click()

    // Each build's search waits until the test lets it go (D68).
    await gate(page, { hold: "find sources" })
    const a = await request(page, "How tides work, for sailing a small boat.")
    await expect.poll(() => held(page)).toBe(1)
    const b = await request(page, "Why leap years exist, for a calendar app.")

    // Pause build on the running one: it waits for its call, then pauses.
    await page.goto(`/builds/${a}`)
    await choose(page, "Pause build")
    await expect(status(page)).toHaveText(
      "Pausing after the search now running"
    )
    await gate(page, { release: true })
    await expect(status(page)).toHaveText(/^Paused by you · after /)
    // The other request's build makes its next call meanwhile.
    await expect.poll(() => held(page)).toBe(1)
    expect(build(b)?.state).toBe("building")

    // Continue: it rejoins the queue behind the other one.
    await choose(page, "Continue build")
    await expect(status(page)).toHaveText(/^Queued · /)

    // Pause all builds, then Resume all builds.
    await line(page).getByRole("button", { name: "Pause all builds" }).click()
    await expect(indicator(page)).toHaveText(/^Pausing…\s*\+1 more$/)
    await gate(page, { release: true })
    await expect(indicator(page)).toHaveText(/^Course paused\s*\+1 more$/)
    expect(build(a)).toMatchObject({ state: "paused", pause_reason: "learner" })
    expect(build(b)).toMatchObject({ state: "paused", pause_reason: "learner" })

    await gate(page, { hold: "*" })
    await line(page).getByRole("button", { name: "Resume all builds" }).click()
    // The first in the queue makes the next call.
    await expect.poll(() => held(page)).toBe(1)
    expect(build(b)?.state).toBe("building")
    expect(build(a)?.state).toBe("queued")

    // Done with these two: cancel both, so the next steps start clean.
    for (const id of [a, b]) {
      await page.goto(`/builds/${id}`)
      await choose(page, "Cancel build")
      await page
        .getByRole("alertdialog", { name: "Cancel this build?" })
        .getByRole("button", { name: "Cancel build" })
        .click()
      await expect(status(page)).toHaveText("Cancelled")
    }
    await gate(page, { hold: null, release: true })
  })

  await test.step("SC-002: a rebuild from Scope, confirmed first", async () => {
    await gate(page, { hold: "find sources" })
    const old = await request(page, "How tides work, for reading tide tables.")
    await expect.poll(() => held(page)).toBe(1)
    await page.goto(`/builds/${old}`)
    await choose(page, "Pause build")
    await gate(page, { release: true })
    await expect(status(page)).toHaveText(/^Paused by you · /)

    // The dialog asks first: opening it, and Not now, start nothing.
    const count = seed.builds().length
    const dialog = page.getByRole("alertdialog", {
      name: "Rebuild from which step?",
    })
    await choose(page, "Rebuild from a step…")
    await expect(dialog).toContainText("This uses your ChatGPT plan again.")
    await dialog.getByRole("button", { name: "Not now" }).click()
    await expect(dialog).toHaveCount(0)
    expect(seed.builds()).toHaveLength(count)

    await choose(page, "Rebuild from a step…")
    await dialog.getByRole("radio", { name: /Scope/ }).click()
    // Hold every call, so the new build is seen at the step it starts from.
    await gate(page, { hold: "*" })
    await dialog.getByRole("button", { name: "Rebuild from Scope" }).click()
    await expect(page).not.toHaveURL(`/builds/${old}`)
    const fresh = seed
      .builds()
      .find((b) => b.id !== old && b.state !== "cancelled")
    expect(fresh).toBeDefined()
    await expect(page).toHaveURL(`/builds/${fresh!.id}`)
    expect(build(old)?.state).toBe("cancelled")
    // From Scope: Key questions keeps its result; Scope runs again.
    const stage = (st: string) =>
      page.locator(`[data-slot=build-stages] > li[data-stage=${st}]`)
    await expect(stage("key_questions")).toHaveAttribute(
      "data-status",
      "passed"
    )
    await expect.poll(() => held(page)).toBe(1)
    await expect(stage("scope")).toHaveAttribute("data-status", "running")

    // Done with it: cancel, so the deletes start clean.
    await choose(page, "Cancel build")
    await page
      .getByRole("alertdialog", { name: "Cancel this build?" })
      .getByRole("button", { name: "Cancel build" })
      .click()
    await expect(status(page)).toHaveText("Cancelled")
    await gate(page, { hold: null, release: true })
  })

  await test.step("SC-003: a course deleted with a second tab open, then a Not built request, then Today, Library and the next session", async () => {
    publishBuiltCourse(COURSE, REQUEST)
    seed
      .request(REQUEST, "How tides work, for a weekend sailor.")
      .startLesson(COURSE, L1.id, { step: "recall", phase: "write" })
      .guess(COURSE, L1.id, "g-caesar", "g-caesar-25")
      .attempt("recall", COURSE, { offset: -1 })
      .saveDraft(`short:${COURSE}:e-key-length-recall`, "longer keys")
      .note(COURSE, "q1", "high water twice a day")
      .note(COURSE, "q2", "the Moon pulls the sea")
      .schedule(COURSE, ENC.firstLessonConcepts[0], { due: 0, last: -1 })
      .request(NOT_BUILT, NOT_BUILT_TEXT)
      .build(`b-${NOT_BUILT}`, NOT_BUILT, {
        state: "not_built",
        stage: "research",
        notBuiltReason: "research_failed",
      })

    // A second tab in the course's session, at Recall's write box.
    seed.endOpenSessions()
    const sessionId = seed.session(COURSE, { unit: "lesson", lessonId: L1.id })
    const other = await context.newPage()
    await other.goto(`/session/${sessionId}`)
    const box = other.getByRole("textbox", { name: "What do you remember?" })
    await expect(box).toBeVisible()

    // Another course's rows, to compare after (SC-003).
    const kept = place()
    const enc = rowsNaming(kept.db, [ENC.id])
    // The same sweep finds the course and the request before the deletes, so
    // finding nothing after them means something.
    // Every table the sweep says can name a course holds a row of this one.
    const courseTables = Object.entries(TABLES)
      .filter(([, kind]) => kind === "course")
      .map(([t]) => t)
    expect(Object.keys(rowsNaming(kept.db, [COURSE, REQUEST])).sort()).toEqual(
      expect.arrayContaining(courseTables)
    )
    expect(Object.keys(rowsNaming(kept.db, [NOT_BUILT]))).toEqual(
      expect.arrayContaining(["course_request", "build"])
    )
    expect(filesNaming([COURSE])).not.toEqual([])
    kept.close()

    // Delete course… from the header (T012).
    await page.goto(`/courses/${COURSE}`)
    await page.getByRole("button", { name: "Course actions" }).click()
    await page.getByRole("menuitem", { name: "Delete course…" }).click()
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete course" })
      .click()
    await expect(page).toHaveURL(/\/library$/)
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "Deleted" })
    ).toBeVisible()

    // The second tab's next save lands on Today and writes nothing.
    const before = JSON.stringify(seed.learnerRows())
    await box.fill("the Moon pulls the sea")
    await other.getByRole("button", { name: "Check" }).click()
    await expect(other).toHaveURL(/\/$/)
    expect(JSON.stringify(seed.learnerRows())).toBe(before)
    await other.close()

    // The Not built request, from its build page (T012).
    await page.goto(`/builds/b-${NOT_BUILT}`)
    await choose(page, "Delete request…")
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete request" })
      .click()
    await expect(page).toHaveURL(/\/library$/)

    // Neither is listed on Today or in Library.
    for (const path of ["/", "/library"]) {
      await page.goto(path)
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
      await expect(page.locator(`a[href^="/courses/${COURSE}"]`)).toHaveCount(0)
      await expect(page.getByText(NOT_BUILT_TEXT)).toHaveCount(0)
    }

    // T011's sweep, repeated: nothing names them; the other course's rows
    // are as they were (D70).
    const after = place()
    expect(rowsNaming(after.db, [COURSE, REQUEST, NOT_BUILT])).toEqual({})
    expect(filesNaming([COURSE, REQUEST, NOT_BUILT])).toEqual([])
    expect(rowsNaming(after.db, [ENC.id])).toEqual(enc)
    after.close()

    // The next session runs on the course that is left.
    await page.goto("/")
    await page.getByRole("button", { name: "Start session" }).click()
    await expect(page).toHaveURL(/\/session\//)
    await expect(page.locator("header h1")).not.toBeEmpty()
    expect(JSON.stringify(seed.learnerRows())).not.toContain(COURSE)
  })
})
