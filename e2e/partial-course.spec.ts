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

import {
  CHECKPOINTS,
  LESSONS,
  PARTIAL_ID,
  partialRoot,
  type Target,
} from "../test/partial"

import { fakeChatGPTURL } from "./auth"
import { ENC, Seed } from "./seed"

// Learning with a partial course (v1.2 T008; FR-011, FR-012, D30, D31): the
// fixture course published by the app with only Lesson 1 built. Its next
// lesson shows its build status on the course page and Today; a session
// takes it once it is built, even during the session's reviews (K1).

const COURSE = "partial-encryption-7f3k"
const BUILT = `${process.env.PLATO_E2E_DB_PATH}.built`
const [L1, L2] = LESSONS

/** Publishes the course into the server's built root with `targets` built. */
function publishCourse(targets: Target[], requestId?: string) {
  const root = partialRoot(targets)
  try {
    const from = join(root, "courses", PARTIAL_ID)
    const to = join(BUILT, "courses", COURSE)
    // A deployed course has the fixture's id, so this one is renamed.
    const yaml = readFileSync(join(from, "course.yaml"), "utf8").replace(
      /^id: .*$/m,
      `id: ${COURSE}`
    )
    writeFileSync(join(from, "course.yaml"), yaml)
    mkdirSync(to, { recursive: true })
    // `built.json` last, as publication lists a part after its files.
    for (const name of [
      "course.yaml",
      "lessons",
      "checkpoints",
      "assets",
      "_audit",
    ])
      if (existsSync(join(from, name)))
        cpSync(join(from, name), join(to, name), {
          recursive: true,
          force: true,
        })
    cpSync(join(from, "built.json"), join(to, "built.json"))
    writeFileSync(
      join(BUILT, "published.json"),
      JSON.stringify({
        courses: [
          {
            id: COURSE,
            ...(requestId ? { requestId } : {}),
            publishedAt: "2026-12-01T00:00:00Z",
          },
        ],
      })
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** Connects the fake ChatGPT account, so the course can be built (FR-003). */
async function connect(page: Page) {
  const res = await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
  expect(res.ok).toBe(true)
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await expect(page).toHaveURL("/settings")
  const notice = page.getByRole("alertdialog", {
    name: "You're using your ChatGPT plan",
  })
  await notice.getByRole("button", { name: "Got it" }).click()
}

/** Lesson 2's build, queued behind nothing; the runner leaves it (D19). */
function queueLesson2(seed: Seed) {
  // A build paused for Continue holds the queue (v1.1 FR-011), so the
  // server's runner leaves Lesson 2 queued behind it.
  seed
    .request("r-hold", "Stoic philosophy for mornings", 30)
    .build("b-hold", "r-hold", {
      state: "paused",
      stage: "research",
      pauseReason: "interrupted",
    })
    .request("r-partial", "How encryption works")
    .partBuild("b-lesson-2", "r-partial", COURSE, "lesson", L2.id)
}

/** Lesson 1 done three days ago, its concepts due: a review block. */
function lesson1DoneWithReviews(seed: Seed) {
  seed.completeLesson(COURSE, L1.id, -3)
  for (const c of ENC.firstLessonConcepts)
    seed.schedule(COURSE, c, { due: 0, last: -3 })
}

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterEach(() => {
  seed.reset().close()
})

async function answerReviews(page: Page) {
  for (let n = 1; n <= 3; n++) {
    await expect(
      // The live region repeats the heading's text.
      page.getByRole("heading", { name: `Review ${n} of 3 · ${ENC.title}` })
    ).toBeVisible()
    await page.getByRole("button", { name: "Show answer" }).click()
    await page.getByRole("button", { name: "Remembered" }).click()
  }
}

test("the next lesson shows its build status, and the connection action when ChatGPT can't build", async ({
  page,
}) => {
  publishCourse([L1])
  lesson1DoneWithReviews(seed)

  // Not connected: the connection action in place of Continue (FR-003).
  await page.goto(`/courses/${COURSE}/syllabus`)
  const header = page.locator("[data-slot=course-header]")
  await expect(header).toContainText("Lesson 2 is waiting for ChatGPT")
  await expect(
    header.getByRole("link", { name: "Open Settings" })
  ).toBeVisible()
  await expect(header.getByRole("button")).toHaveCount(0)
  await page.goto("/")
  const card = page.locator("[data-slot=today-card]")
  // The reviews still start; the card names what holds Lesson 2 up.
  await expect(card).toHaveAttribute("data-state", "session")
  await expect(card).toContainText(
    "3 reviews. Lesson 2 is waiting for ChatGPT."
  )
  await expect(card.getByRole("link", { name: "Open Settings" })).toBeVisible()

  // Connected, with Lesson 2 queued: its status and build page instead.
  await connect(page)
  queueLesson2(seed)
  await page.goto(`/courses/${COURSE}/syllabus`)
  await expect(header).toContainText("Lesson 2 is queued")
  await expect(
    header.getByRole("link", { name: "View build" })
  ).toHaveAttribute("href", "/builds/b-lesson-2")
  await expect(header.getByRole("button")).toHaveCount(0)
  await page.goto("/")
  await expect(card).toContainText("3 reviews. Lesson 2 is queued.")
  await expect(card.getByRole("link", { name: "Open Settings" })).toHaveCount(0)
})

test("a lesson built during the session's reviews is taken in the same session", async ({
  page,
}) => {
  publishCourse([L1])
  await connect(page)
  lesson1DoneWithReviews(seed)
  queueLesson2(seed)

  await page.goto("/")
  const card = page.locator("[data-slot=today-card]")
  await expect(card).toContainText("3 reviews. Lesson 2 is queued.")
  await page.getByRole("button", { name: "Start session" }).click()
  await expect(page.locator("header h1")).toHaveText("Reviews")

  // Lesson 2 publishes while the learner reviews.
  publishCourse([L1, L2])
  await answerReviews(page)
  await expect(page.getByText("Fingerprints for data").first()).toBeVisible()
})

test("a lesson still building is not taken: the session ends with its reviews and says so", async ({
  page,
}) => {
  publishCourse([L1])
  await connect(page)
  lesson1DoneWithReviews(seed)
  queueLesson2(seed)

  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  await answerReviews(page)
  await expect(
    page.getByText("3 reviews. Next time, Lesson 2 (queued).")
  ).toBeVisible()
})

test("a built checkpoint of the partial course opens and takes answers (D4)", async ({
  page,
}) => {
  publishCourse([L1, L2, CHECKPOINTS[0]])
  seed.completeLesson(COURSE, L1.id, -2).completeLesson(COURSE, L2.id, -1)

  await page.goto(`/courses/${COURSE}/syllabus`)
  await page.getByRole("button", { name: "Open Checkpoint 1" }).click()
  await expect(page.locator("header h1")).toHaveText("Checkpoint 1")
  await expect(
    page.getByRole("heading", { name: "1 of 6 · Lessons 1–2", exact: true })
  ).toBeVisible()
  await page.getByText("A copy of the shared key").click()
  await page
    .getByRole("group", { name: "How sure are you?" })
    .getByRole("button", { name: "Sure", exact: true })
    .click()
  await expect(page.getByRole("region", { name: "Feedback" })).toContainText(
    "Right"
  )
})

// A checkpoint build's display check measures these items (v1.2 T005).
test("the preview shows a built checkpoint's exercises, named by its module", async ({
  page,
}) => {
  const [checkpoint] = CHECKPOINTS
  publishCourse([L1, L2, checkpoint])
  await page.goto(`/dev/preview/${COURSE}`)
  const items = page.locator(
    `[data-display-item^="checkpoint:${checkpoint.id}/exercise/"]`
  )
  await expect(items).toHaveCount(6)
  await expect(items.first()).toContainText("AES")
})

const REQUEST = "5b0f0c1e-2d3a-4b5c-8d6e-7f8091a2b3c4"

/** Lesson 2's build ended Not built, with a reason of two lines. */
function lesson2NotBuilt(seed: Seed) {
  publishCourse([L1], REQUEST)
  seed
    .request(REQUEST, "How encryption works")
    .build("b-lesson-2", REQUEST, {
      state: "not_built",
      stage: "write",
      notBuiltReason:
        "The sources didn't back up two of the lesson's claims.\nSee the Check stage.",
      courseId: COURSE,
    })
    .asPart("b-lesson-2", COURSE, "lesson", L2.id)
}

test("a lesson that wasn't built offers Try again, which asks first and rebuilds only it (FR-006, D48)", async ({
  page,
}) => {
  lesson2NotBuilt(seed)
  await connect(page)
  await page.goto("/builds/b-lesson-2")
  const alert = page.locator("[data-slot=build-alert]")
  await expect(alert.getByRole("heading")).toHaveText("Lesson 2 wasn't built")
  await expect(alert).toContainText("didn't back up two of the lesson's claims")
  await expect(
    alert.getByRole("link", { name: "Back to course" })
  ).toBeVisible()

  await alert
    .getByRole("button", { name: "Try building Lesson 2 again" })
    .click()
  const dialog = page.getByRole("alertdialog", {
    name: "Build Lesson 2 again?",
  })
  await expect(dialog).toContainText(
    "This uses your ChatGPT plan again. Only Lesson 2 is rebuilt. Your other lessons and progress don't change."
  )
  await dialog.getByRole("button", { name: "Build again" }).click()
  await expect(page).toHaveURL(/\/builds\/(?!b-lesson-2$)[^/]+$/)
})

test("Try again is hidden while ChatGPT can't build (D48)", async ({
  page,
}) => {
  lesson2NotBuilt(seed)
  await page.goto("/builds/b-lesson-2")
  const alert = page.locator("[data-slot=build-alert]")
  await expect(alert.getByRole("heading")).toHaveText("Lesson 2 wasn't built")
  await expect(alert.getByRole("button", { name: /Try building/ })).toHaveCount(
    0
  )
  await expect(
    alert.getByRole("link", { name: "Back to course" })
  ).toBeVisible()
})
