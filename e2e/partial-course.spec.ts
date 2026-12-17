import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { expect, test, type Locator, type Page } from "@playwright/test"

import {
  CHECKPOINTS,
  LESSONS,
  PARTIAL_ID,
  partialRoot,
  type Target,
} from "../test/partial"

import { axe, isPhone, tapTargets } from "./audit"
import { fakeChatGPTURL } from "./auth"
import { ENC, Seed } from "./seed"
import { ratingsReady } from "./rating"

// Learning with a partial course (v1.2 T008; FR-011, FR-012, D30, D31): the
// fixture course published by the app with only Lesson 1 built. Its next
// lesson shows its build status on the course page and Today; a session
// takes it once it is built, even during the session's reviews (K1).

const COURSE = "partial-encryption-7f3k"
/** The request the course was built from (a uuid, as the manifest needs). */
const REQUEST = "5f0e8a52-6c1d-4a3b-9d27-3b6a1e0c7f41"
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
            publishedAt: "2026-12-01T00:00:00Z",
            requestId: requestId ?? REQUEST,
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
    .request(REQUEST, "How encryption works")
    .partBuild("b-lesson-2", REQUEST, COURSE, "lesson", L2.id)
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
    await ratingsReady(page)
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
  await expect(header.getByRole("button")).toHaveCount(0)
  // The connection action is there once per course, on every tab.
  const notice = page.locator("[data-slot=connection-notice]")
  for (const tab of ["syllabus", "answers", "sources"]) {
    await page.goto(`/courses/${COURSE}/${tab}`)
    await expect(notice).toContainText(
      "Reconnect ChatGPT to build the rest of this course"
    )
    await expect(notice).toContainText(
      "Lessons 2–4 and 2 checkpoints can't be built until you do."
    )
    await expect(
      page.getByRole("main").getByRole("link", { name: "Open Settings" })
    ).toHaveCount(1)
  }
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
  await expect(notice).toHaveCount(0)
  await expect(
    header.getByRole("link", { name: "View build" })
  ).toHaveAttribute("href", "/builds/b-lesson-2")
  // No main button: the header's one button is ⋯ (v1.4 T012).
  await expect(header.getByRole("button")).toHaveCount(1)
  await expect(
    header.getByRole("button", { name: "Course actions" })
  ).toBeVisible()
  await page.goto("/")
  await expect(card).toContainText("3 reviews. Lesson 2 is queued.")
  await expect(card.locator("[data-slot=build-status]")).toHaveText("Queued")
  await expect(card.getByRole("link", { name: "Open Settings" })).toHaveCount(0)
})

test("after Pause all builds the course header and Today show their usual paused, with no all-paused text (v1.4 T010, B9)", async ({
  page,
}) => {
  publishCourse([L1])
  lesson1DoneWithReviews(seed)
  await connect(page)
  queueLesson2(seed)
  await page.goto(`/courses/${COURSE}/syllabus`)
  const header = page.locator("[data-slot=course-header]")
  await expect(header).toContainText("Lesson 2 is queued")
  await page
    .locator("[data-slot=build-line]")
    .filter({ visible: true })
    .getByRole("button", { name: "Pause all builds" })
    .click()
  await expect(header).toContainText("Lesson 2 is paused")
  await expect(page.locator("body")).not.toContainText(/all paused/i)
  await page.goto("/")
  const card = page.locator("[data-slot=today-card]")
  await expect(card).toContainText("Lesson 2 is paused.")
  await expect(card.locator("[data-slot=build-status]")).toHaveText("Paused")
  await expect(page.locator("body")).not.toContainText(/all paused/i)
})

test("Syllabus shows each unbuilt part's build status and its actions @phone", async ({
  page,
}) => {
  publishCourse([L1])
  seed
    .holdQueue()
    .request(REQUEST, "How encryption works")
    .partBuild("b-lesson-2", REQUEST, COURSE, "lesson", L2.id)
    .partBuild(
      "b-lesson-3",
      REQUEST,
      COURSE,
      "lesson",
      LESSONS[2].id,
      "The sources didn't back up two of its claims."
    )
    // The ending's toast is not what this test measures.
    .noticesShown()
  const lessons = page.locator("[data-slot=lesson-row]")
  const checkpoint = page.locator("[data-slot=checkpoint-row]").first()
  const status = "[data-slot=build-status]"

  // Not connected: only what is merely Planned waits for ChatGPT.
  await page.goto(`/courses/${COURSE}/syllabus`)
  await expect(
    page.getByText("Plato builds each lesson when you get close to it.")
  ).toBeVisible()
  await expect(lessons.nth(0).locator(status)).toHaveCount(0)
  await expect(lessons.nth(1).locator(status)).toHaveText("Queued")
  await expect(lessons.nth(2).locator(status)).toHaveText("Not built")
  await expect(lessons.nth(3).locator(status)).toHaveText("Waiting for ChatGPT")
  await expect(checkpoint.locator(status)).toHaveText("Waiting for ChatGPT")

  await connect(page)
  await page.goto(`/courses/${COURSE}/syllabus`)
  await expect(lessons.nth(3).locator(status)).toHaveText("Planned")
  await expect(checkpoint.locator(status)).toHaveText("Planned")
  // Planned is a dashed circle and Queued a solid one, so the two differ by
  // shape and not only by colour (#133, WF-A). Read what is drawn: the
  // circle's computed dash pattern.
  const dash = (l: Locator) =>
    l
      .locator(`${status} svg circle`)
      .evaluate((el) => getComputedStyle(el).strokeDasharray)
  expect(await dash(lessons.nth(3))).not.toBe("none")
  expect(await dash(checkpoint)).not.toBe("none")
  await expect(lessons.nth(1).locator(status)).toHaveText("Queued")
  await expect(lessons.nth(1).locator(`${status} svg`)).toHaveCount(0)
  expect(await axe(page)).toEqual([])

  // The reason is a toggletip, reachable by keyboard (WF-B3).
  const why = page.getByRole("button", { name: "Why Lesson 3 wasn't built" })
  await why.press("Enter")
  const tip = page.getByRole("dialog", { name: "Why Lesson 3 wasn't built" })
  await expect(tip).toContainText(
    "Lesson 3's draft didn't pass Plato's checks; you can try again."
  )
  await expect(tip).not.toContainText("didn't back up")
  await expect(tip.getByRole("link", { name: "Details" })).toHaveAttribute(
    "href",
    "/builds/b-lesson-3"
  )
  await page.keyboard.press("Escape")
  await expect(tip).toHaveCount(0)

  if (isPhone(test.info().project.name))
    expect(await tapTargets(page)).toEqual([])

  // A queued row opens its build page, and cancels from its menu (FR-007).
  await expect(lessons.nth(1).getByRole("link")).toHaveAttribute(
    "href",
    "/builds/b-lesson-2"
  )
  await page.getByRole("button", { name: "Lesson 2 options" }).click()
  await expect(
    page.getByRole("menuitem", { name: "View build" })
  ).toHaveAttribute("href", "/builds/b-lesson-2")
  await page.getByRole("menuitem", { name: "Cancel build" }).click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel build" })
    .click()
  await expect(lessons.nth(1).locator(status)).toHaveText("Planned")

  // Planned Lesson 2 now offers Build lesson, which queues it (FR-003). The
  // checkpoint has no menu while its module has an unbuilt lesson.
  await expect(checkpoint.getByRole("button")).toHaveCount(0)
  await page.getByRole("button", { name: "Lesson 2 options" }).click()
  await expect(
    page.getByRole("menuitem", { name: /^Build lesson/ })
  ).toContainText("Uses your ChatGPT plan.")
  await expect(
    page.getByRole("menuitem", { name: /Skip lesson/ })
  ).toBeDisabled()
  await page.getByRole("menuitem", { name: /^Build lesson/ }).click()
  await expect(lessons.nth(1).locator(status)).not.toHaveText("Planned")
  await expect(lessons.nth(1).getByRole("link")).toHaveAttribute(
    "href",
    /^\/builds\//
  )
})

test("a Planned checkpoint whose lessons are built offers Build checkpoint (D44(c))", async ({
  page,
}) => {
  publishCourse([L1, L2])
  seed.holdQueue().request(REQUEST, "How encryption works")
  await connect(page)
  await page.goto(`/courses/${COURSE}/syllabus`)
  const checkpoints = page.locator("[data-slot=checkpoint-row]")
  // Module 2 still has unbuilt lessons: no menu there.
  await expect(checkpoints.nth(1).getByRole("button")).toHaveCount(0)
  await page.getByRole("button", { name: "Checkpoint 1 options" }).click()
  await expect(page.getByRole("menuitem")).toHaveCount(1)
  await page.getByRole("menuitem", { name: /^Build checkpoint/ }).click()
  await expect(
    checkpoints.nth(0).locator("[data-slot=build-status]")
  ).not.toHaveText("Planned")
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

/** Lesson 2's build ended Not built, with a reason of two lines. */
function lesson2NotBuilt(seed: Seed, stage = "write") {
  publishCourse([L1], REQUEST)
  seed
    .request(REQUEST, "How encryption works")
    .build("b-lesson-2", REQUEST, {
      state: "not_built",
      stage,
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
  const alert = page.locator("main [data-slot=build-alert]")
  await expect(alert.getByRole("heading")).toHaveText("Lesson 2 wasn't built")
  await expect(alert).toContainText(
    "Lesson 2's draft didn't pass Plato's checks; you can try again."
  )
  await expect(alert).not.toContainText("didn't back up")
  await expect(
    alert.getByRole("link", { name: "Back to course" })
  ).toBeVisible()

  await alert
    .getByRole("button", { name: "Try again to build Lesson 2" })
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

// v1.6 FR-010; wireframes D3, D4: the build page and the Syllabus say the
// same sentence, and its second part goes with Try again. Today's card is in
// lib/engine/today.test.ts.
for (const [stage, first] of [
  ["write", "Lesson 2's draft didn't pass Plato's checks"],
  ["check", "Lesson 2 didn't pass Plato's review"],
  ["publish", "Lesson 2 couldn't be added to the course"],
] as const)
  test(`a lesson that failed at ${stage} says "${first}", with "you can try again" while ChatGPT can build (FR-010)`, async ({
    page,
  }) => {
    lesson2NotBuilt(seed, stage)
    seed.noticesShown().completeLesson(COURSE, L1.id, -1)
    const raw = "didn't back up two of the lesson's claims"
    const alert = page.locator("main [data-slot=build-alert]")
    const why = page.getByRole("button", { name: "Why Lesson 2 wasn't built" })
    const tip = page.getByRole("dialog", { name: "Why Lesson 2 wasn't built" })

    // Not connected: ChatGPT can't build, so the first part only.
    await page.goto("/builds/b-lesson-2")
    await expect(alert).toContainText(`${first}.`)
    await expect(alert).not.toContainText("you can try again")
    await page.goto(`/courses/${COURSE}/syllabus`)
    await why.press("Enter")
    await expect(tip).toContainText(first)
    await expect(tip).not.toContainText("you can try again")

    await connect(page)
    await page.goto("/builds/b-lesson-2")
    await expect(alert).toContainText(`${first}; you can try again.`)
    await expect(alert).not.toContainText(raw)
    await page.goto(`/courses/${COURSE}/syllabus`)
    await why.press("Enter")
    await expect(tip).toContainText(`${first}; you can try again.`)
  })

test("the toast of a failed lesson build has the first part only while ChatGPT can't build, and Try again's words once it can (FR-010, D48)", async ({
  page,
}) => {
  const first = "Lesson 2's draft didn't pass Plato's checks"
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: first })

  // Not connected: the ending's notice is still pending when the shell loads.
  lesson2NotBuilt(seed)
  await page.goto("/")
  await expect(toast).toBeVisible()
  await expect(toast).toContainText(`${first}.`)
  await expect(toast).not.toContainText("you can try again")

  // Connected, with a fresh ending's notice: the whole sentence.
  seed.reset()
  await connect(page)
  lesson2NotBuilt(seed)
  await page.goto("/")
  await expect(toast).toContainText(`${first}; you can try again.`)
})

test("a lesson build that fails with its page open is said once, with Try again's words (D68)", async ({
  page,
}) => {
  publishCourse([L1], REQUEST)
  seed
    .request(REQUEST, "How encryption works")
    .build("b-lesson-2", REQUEST, {
      state: "paused",
      pauseReason: "learner",
      stage: "check",
      stageStatus: "paused",
      attempts: 3,
      courseId: COURSE,
    })
    .asPart("b-lesson-2", COURSE, "lesson", L2.id)
  seed.running("b-lesson-2").noticesShown()
  await connect(page)
  await page.goto("/builds/b-lesson-2")
  const region = page.locator("main p[role=status]")
  await expect(region).toHaveText("")
  await page.evaluate(() => {
    const w = window as unknown as { __said: string[] }
    w.__said = []
    const p = document.querySelector("main p[role=status]")!
    new MutationObserver(() => {
      if (p.textContent) w.__said.push(p.textContent)
    }).observe(p, { childList: true, characterData: true, subtree: true })
  })
  seed.fail("b-lesson-2", "check", "Two claims had no source.")
  const whole =
    "Not built: Lesson 2 didn't pass Plato's review; you can try again."
  await expect(region).toHaveText(whole)
  await page.waitForTimeout(1500)
  expect(
    await page.evaluate(
      () => (window as unknown as { __said: string[] }).__said
    )
  ).toEqual([whole])
})

test("Try again is hidden while ChatGPT can't build (D48)", async ({
  page,
}) => {
  lesson2NotBuilt(seed)
  await page.goto("/builds/b-lesson-2")
  const alert = page.locator("main [data-slot=build-alert]")
  await expect(alert.getByRole("heading")).toHaveText("Lesson 2 wasn't built")
  await expect(
    alert.getByRole("button", { name: /Try again to build/ })
  ).toHaveCount(0)
  await expect(
    alert.getByRole("link", { name: "Back to course" })
  ).toBeVisible()
})

test("Try again sits on the Syllabus row and not in the course header, and hides when ChatGPT can't build (D48, D78) @phone", async ({
  page,
}) => {
  lesson2NotBuilt(seed)
  // The ending's toast is not what this test measures.
  seed.noticesShown().completeLesson(COURSE, L1.id, -1)
  const header = page.locator("[data-slot=course-header]")
  const row = page.locator("[data-slot=lesson-row]").nth(1)
  const retry = page.getByRole("button", {
    name: "Try again to build Lesson 2",
  })

  // Not connected: the row and header keep the status and reason only.
  await page.goto(`/courses/${COURSE}/syllabus`)
  await expect(header).toContainText("Lesson 2 wasn't built")
  await expect(retry).toHaveCount(0)

  await connect(page)
  await page.goto(`/courses/${COURSE}/syllabus`)
  await expect(retry).toHaveCount(1)
  // The header has the status and View build only; the row has Try again.
  await expect(
    header.getByRole("button", { name: /Try again to build/ })
  ).toHaveCount(0)
  await expect(header.getByRole("link", { name: "View build" })).toBeVisible()
  await expect(
    row.getByRole("button", { name: /Try again to build/ })
  ).toBeVisible()
  if (isPhone(test.info().project.name)) {
    expect(await tapTargets(page)).toEqual([])
    // WF-I2: the status sits under the name, and Try again to the right of
    // both lines; the name keeps the row's width, in at most two lines.
    const box = async (l: typeof row) => (await l.boundingBox())!
    const title = await box(row.locator(":scope > span").first())
    const state = await box(row.locator("[data-slot=build-status]"))
    const action = await box(
      row.getByRole("button", { name: /Try again to build/ })
    )
    expect(state.y).toBeGreaterThanOrEqual(title.y + title.height - 1)
    expect(action.x).toBeGreaterThanOrEqual(
      Math.max(title.x + title.width, state.x + state.width) - 1
    )
    expect(title.height).toBeLessThanOrEqual(40)
    expect(title.width).toBeGreaterThan(200)
    // WF-I1: the header's status is one full-width block, as tall as the
    // button it stands in for.
    const block = await box(header.locator("[data-slot=course-build-status]"))
    const outer = await box(header)
    expect(block.width).toBeGreaterThanOrEqual(outer.width - 1)
    expect(block.height).toBeCloseTo(44, 0)
    const view = header.getByRole("link", { name: "View build" })
    expect((await box(view)).height).toBeGreaterThanOrEqual(44)
    for (const el of [view, header.locator("[data-slot=build-status]")])
      expect(
        await el.evaluate((e) => {
          const c = getComputedStyle(e)
          return `${c.fontSize} ${c.fontWeight}`
        })
      ).toBe("14px 500")
    // A block, not a plain line: it has a fill.
    expect(
      await header
        .locator("[data-slot=course-build-status]")
        .evaluate((el) => getComputedStyle(el).backgroundColor)
    ).not.toBe("rgba(0, 0, 0, 0)")
  }

  // The row asks first, then rebuilds only that lesson.
  await row.getByRole("button", { name: /Try again to build/ }).click()
  const dialog = page.getByRole("alertdialog", {
    name: "Build Lesson 2 again?",
  })
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  await row.getByRole("button", { name: /Try again to build/ }).click()
  await dialog.getByRole("button", { name: "Build again" }).click()
  await expect(page).toHaveURL(/\/builds\/(?!b-lesson-2$)[^/]+$/)
})
