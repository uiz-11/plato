import { expect, test, type Page } from "@playwright/test"

import { axe, isPhone, tapTargets } from "./audit"
import { emptyBaseURL, locked } from "./auth"
import { publishBuiltCourse } from "./built-course"
import { ratingsReady } from "./rating"
import { ENC, LEAP, Seed } from "./seed"

// The accessibility and phone audit (§10, T19, WF-I, WF-J): one row per
// screen, each run at both viewports. Every screen has no serious or
// critical axe violations, and on a phone its tap targets are at least
// 44 px and 8 px apart.

async function audit(page: Page) {
  expect(await axe(page)).toEqual([])
  if (isPhone(test.info().project.name))
    expect(await tapTargets(page)).toEqual([])
}

// --- Shell screens ----------------------------------------------------------

// A course built in the app, so it offers Delete course… (v1.4 C1).
const BUILT = "a11y-tides-built-7q2w"
const BUILT_REQUEST = "6e2f3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a5b"
const builtCourse = (s: Seed) => {
  publishBuiltCourse(BUILT, BUILT_REQUEST)
  s.request(BUILT_REQUEST, "How tides work, for sailing")
}

/** Opens an overlay and waits until it has faded in. */
async function opened(page: Page, overlay: ReturnType<Page["getByRole"]>) {
  await expect(overlay).toBeVisible()
  await expect(overlay).toHaveCSS("opacity", "1")
}

/**
 * Connects ChatGPT through Settings (the fake provider), so the pages show
 * what a connected learner sees.
 */
async function connect(page: Page) {
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await page
    .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
    .getByRole("button", { name: "Got it" })
    .click()
  await expect(
    page.getByRole("button", { name: "ChatGPT actions" })
  ).toBeVisible()
}

/**
 * Opens Delete course… on the built course. With `hover`, the pointer rests
 * on the red button, so axe checks its hover colours (#187).
 */
async function deleteCourseDialog(page: Page, hover: boolean) {
  await page.getByRole("button", { name: "Course actions" }).click()
  await page.getByRole("menuitem", { name: "Delete course…" }).click()
  const dialog = page.getByRole("alertdialog")
  await opened(page, dialog)
  if (hover) await dialog.getByRole("button", { name: "Delete course" }).hover()
}

/** Opens Disconnect ChatGPT? with the pointer on its red button (#187). */
async function disconnectDialog(page: Page) {
  await connect(page)
  await page.getByRole("button", { name: "ChatGPT actions" }).click()
  await page.getByRole("menuitem", { name: /Disconnect/ }).click()
  const dialog = page.getByRole("alertdialog", { name: "Disconnect ChatGPT?" })
  await opened(page, dialog)
  await dialog.getByRole("button", { name: "Disconnect" }).hover()
}

const shellScreens: Array<{
  name: string
  path: string
  locked?: boolean
  base?: string
  /** Learner state the screen needs; every row starts from none. */
  seed?: (seed: Seed) => void
  /** Opens an overlay on the screen before the audit. */
  then?: (page: Page) => Promise<void>
  /** Audits the dark theme instead of the light one. */
  scheme?: "dark"
}> = [
  { name: "unlock", path: "/unlock", locked: true },
  { name: "today", path: "/" },
  {
    name: "today, session length menu",
    path: "/",
    seed: (s) => s.startLesson(LEAP.id, LEAP.lessons[0], { step: "read" }),
    then: async (page) => {
      await page
        .getByRole("button", { name: /^Session length/ })
        .first()
        .click()
      await expect(
        page.getByRole("radiogroup").or(page.getByRole("menu")).first()
      ).toBeVisible()
      await expect(
        page.getByRole("dialog").or(page.getByRole("menu")).first()
      ).toHaveCSS("opacity", "1")
    },
  },
  { name: "today, first run", path: "/", base: emptyBaseURL },
  { name: "new request", path: "/new" },
  { name: "library", path: "/library" },
  { name: "syllabus", path: `/courses/${ENC.id}/syllabus` },
  {
    name: "syllabus, lesson menu",
    path: `/courses/${ENC.id}/syllabus`,
    then: async (page) => {
      await page.getByRole("button", { name: /More/ }).first().click()
      await expect(page.getByRole("menu")).toBeVisible()
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1")
    },
  },
  { name: "answers", path: `/courses/${ENC.id}/answers` },
  {
    name: "answers, note editor",
    path: `/courses/${ENC.id}/answers`,
    then: async (page) => {
      await page.getByRole("button", { name: "Add note to Q1" }).click()
      await expect(page.getByRole("dialog")).toBeVisible()
      await expect(page.getByRole("dialog")).toHaveCSS("opacity", "1")
    },
  },
  { name: "sources", path: `/courses/${ENC.id}/sources` },
  { name: "settings", path: "/settings" },
  {
    name: "today, builds",
    path: "/",
    seed: (s) => {
      s.buildQueue()
      s.request("r-open", "Climate tipping points", 1).noticesShown()
    },
  },
  {
    name: "build page, paused",
    path: "/builds/b-mrna",
    seed: (s) => s.buildQueue().noticesShown(),
  },
  {
    name: "build page, build menu",
    path: "/builds/b-stoic",
    seed: (s) => s.buildQueue().noticesShown(),
    then: async (page) => {
      await page.getByRole("button", { name: "Build actions" }).click()
      await expect(page.getByRole("menu")).toBeVisible()
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1")
    },
  },
  {
    // An outline build that failed: no card, ⋯ rebuilds (v1.4 B4).
    name: "build page, not built",
    path: "/builds/b-fail",
    seed: (s) =>
      s
        .request("r-fail", "History of Rome", 5)
        .build("b-fail", "r-fail", {
          state: "not_built",
          targetKind: "outline",
          stage: "research",
          stageStatus: "failed",
          attempts: 3,
          notBuiltReason: "Some claims still didn't match their sources",
        })
        .noticesShown(),
  },
  {
    name: "build page, rebuild dialog",
    path: "/builds/b-fail",
    seed: (s) =>
      s
        .request("r-fail", "History of Rome", 5)
        .build("b-fail", "r-fail", {
          state: "not_built",
          targetKind: "outline",
          stage: "research",
          stageStatus: "failed",
          attempts: 3,
          notBuiltReason: "Some claims still didn't match their sources",
        })
        .noticesShown(),
    then: async (page) => {
      await page.getByRole("button", { name: "Build actions" }).click()
      await page.getByRole("menuitem", { name: "Rebuild from a step…" }).click()
      const dialog = page.getByRole("alertdialog")
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveCSS("opacity", "1")
      await expect(dialog.getByRole("radio", { checked: true })).toBeFocused()
    },
  },
  {
    name: "settings, ChatGPT menu",
    path: "/settings",
    then: async (page) => {
      await page.getByRole("button", { name: "ChatGPT actions" }).click()
      await expect(page.getByRole("menu")).toBeVisible()
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1")
    },
  },
  // The red button and menu item, at rest and on hover, light and dark (#187).
  {
    name: "course page, course menu",
    path: `/courses/${BUILT}/syllabus`,
    seed: builtCourse,
    then: async (page) => {
      await page.getByRole("button", { name: "Course actions" }).click()
      await opened(page, page.getByRole("menu"))
      await page.getByRole("menuitem", { name: "Delete course…" }).hover()
    },
  },
  {
    name: "course page, delete dialog",
    path: `/courses/${BUILT}/syllabus`,
    seed: builtCourse,
    then: (page) => deleteCourseDialog(page, false),
  },
  {
    name: "course page, delete dialog, hover",
    path: `/courses/${BUILT}/syllabus`,
    seed: builtCourse,
    then: (page) => deleteCourseDialog(page, true),
  },
  {
    name: "course page, delete dialog, hover, dark",
    path: `/courses/${BUILT}/syllabus`,
    seed: builtCourse,
    then: (page) => deleteCourseDialog(page, true),
    scheme: "dark",
  },
  {
    name: "build page, delete request dialog, hover",
    path: "/builds/b-stoic",
    seed: (s) => s.buildQueue().noticesShown(),
    then: async (page) => {
      await page.getByRole("button", { name: "Build actions" }).click()
      await page.getByRole("menuitem", { name: "Delete request…" }).click()
      const dialog = page.getByRole("alertdialog")
      await opened(page, dialog)
      await dialog.getByRole("button", { name: "Delete request" }).hover()
    },
  },
  {
    name: "settings, disconnect dialog, hover",
    path: "/settings",
    then: disconnectDialog,
  },
  {
    name: "settings, disconnect dialog, hover, dark",
    path: "/settings",
    then: disconnectDialog,
    scheme: "dark",
  },
  // Phone touch targets that were under 44 px (#189).
  // Confirm dialogs: their footer's buttons and links are 44 px on a phone.
  {
    name: "build page, cancel confirm",
    path: "/builds/b-stoic",
    seed: (s) => s.buildQueue().noticesShown(),
    then: async (page) => {
      await page.getByRole("button", { name: "Build actions" }).click()
      await page.getByRole("menuitem", { name: "Cancel build" }).click()
      await opened(
        page,
        page.getByRole("alertdialog", { name: "Cancel this build?" })
      )
    },
  },
  {
    name: "settings, ChatGPT plan notice",
    path: "/settings",
    then: async (page) => {
      await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
      await opened(
        page,
        page.getByRole("alertdialog", {
          name: "You're using your ChatGPT plan",
        })
      )
    },
  },
  {
    name: "build page, plan line",
    path: "/builds/b-stoic",
    seed: (s) => s.buildQueue().noticesShown(),
    then: async (page) => {
      await connect(page)
      await page.goto("/builds/b-stoic")
      await expect(
        page.getByRole("link", { name: "Manage usage (opens ChatGPT)" })
      ).toBeVisible()
    },
  },
  {
    name: "build page, notice toast",
    path: "/builds/b-stoic",
    // Notices left unshown, so a toast with View build opens.
    seed: (s) => s.buildQueue(),
    then: async (page) => {
      const toast = page.locator("[data-sonner-toast]").first()
      await opened(page, toast)
      await expect(
        toast.getByRole("button", { name: "View build" })
      ).toBeVisible()
    },
  },
  { name: "not found", path: "/no-such-page" },
]

test.describe("shell screens", () => {
  let seed: Seed
  test.beforeEach(() => {
    seed = new Seed().reset()
  })
  test.afterEach(() => {
    seed.reset().close()
  })

  for (const screen of shellScreens) {
    test.describe(screen.name, () => {
      if (screen.locked) test.use(locked)
      if (screen.base) test.use({ baseURL: screen.base })
      if (screen.scheme) test.use({ colorScheme: screen.scheme })
      test(`${screen.name} passes the audit @phone`, async ({ page }) => {
        screen.seed?.(seed)
        await page.goto(screen.path)
        // A lost cookie would quietly audit /unlock instead.
        await expect(page).toHaveURL(screen.path)
        await expect(page.getByRole("heading").first()).toBeVisible()
        await screen.then?.(page)
        await audit(page)
      })
    })
  }
})

// --- Player screens ---------------------------------------------------------

const CHECKPOINT = { unit: "checkpoint", moduleId: "the-rule" }
// Two exercises (v1.4 FR-003): multiple choice, then a short answer.
const RECALL = ["e-tropical-recall", "e-gregorian-recall"]
const confidence = (page: Page, name: "Sure" | "Not sure" | "Guess") =>
  page
    .getByRole("group", { name: "How sure are you?" })
    .getByRole("button", { name, exact: true })

/** Starts the session Today offers and waits for its first heading. */
async function startFromToday(page: Page, button = "Start session") {
  await page.goto("/")
  await page.getByRole("button", { name: button }).click()
  await expect(page).toHaveURL(/\/session\//)
}

/** Opens a seeded session by its id. */
async function openSession(page: Page, id: string) {
  await page.goto(`/session/${id}`)
  await expect(page).toHaveURL(`/session/${id}`)
}

/** The leap-years lesson done three days ago, its concepts due today. */
function leapDue(seed: Seed, cursor = 0) {
  seed.completeLesson(LEAP.id, LEAP.lessons[0], -3).shownUp(-3)
  for (const c of LEAP.concepts)
    seed.schedule(LEAP.id, c, { due: 0, last: -3, cursor })
}

const playerScreens: Array<{
  name: string
  /** Seeds the state and opens the screen. */
  open: (page: Page, seed: Seed) => Promise<void>
}> = [
  {
    name: "review prompt",
    open: async (page, seed) => {
      leapDue(seed)
      await startFromToday(page, "Reviews only")
      await expect(
        page.getByRole("button", { name: "Show answer" })
      ).toBeVisible()
    },
  },
  {
    name: "review prompt, rating",
    open: async (page, seed) => {
      leapDue(seed)
      await startFromToday(page, "Reviews only")
      await page.getByRole("button", { name: "Show answer" }).click()
      await expect(page.getByText("How well did you remember?")).toBeVisible()
    },
  },
  {
    name: "player menu",
    open: async (page, seed) => {
      leapDue(seed)
      await startFromToday(page, "Reviews only")
      await page.getByRole("button", { name: "More" }).click()
      await expect(page.getByRole("menu")).toBeVisible()
      await expect(page.getByRole("menu")).toHaveCSS("opacity", "1")
    },
  },
  {
    name: "review exercise",
    open: async (page, seed) => {
      leapDue(seed, 2)
      await startFromToday(page, "Reviews only")
      await expect(confidence(page, "Sure")).toBeVisible()
    },
  },
  {
    name: "guess first",
    open: async (page, seed) => {
      seed.startLesson(ENC.id, ENC.lessons[0], { step: "guess", index: 0 })
      await startFromToday(page)
      await expect(
        page.getByRole("button", { name: "Lock in guess" })
      ).toBeVisible()
    },
  },
  {
    name: "read",
    open: async (page, seed) => {
      seed.startLesson(ENC.id, ENC.lessons[0], { step: "read" })
      await startFromToday(page)
      await expect(
        page.getByRole("button", { name: "Done reading" })
      ).toBeVisible()
    },
  },
  {
    // Lesson 2's brief ends with Beyond this lesson, whose links have short
    // titles (SHA-2, HMAC): 44 px wide on a phone (#189).
    name: "read, beyond this lesson",
    open: async (page, seed) => {
      seed.completeLesson(ENC.id, ENC.lessons[0], -1)
      seed.startLesson(ENC.id, ENC.lessons[1], { step: "read" })
      await startFromToday(page)
      await expect(
        page.getByRole("heading", { name: "Beyond this lesson" })
      ).toBeAttached()
      await expect(page.getByRole("link", { name: "SHA-2" })).toBeVisible()
    },
  },
  {
    name: "recall, write",
    open: async (page, seed) => {
      seed.startLesson(LEAP.id, LEAP.lessons[0], {
        step: "recall",
        phase: "write",
      })
      await startFromToday(page)
      await expect(page.getByRole("button", { name: "Check" })).toBeVisible()
    },
  },
  {
    name: "recall, tick",
    open: async (page, seed) => {
      seed.startLesson(LEAP.id, LEAP.lessons[0], {
        step: "recall",
        phase: "tick",
      })
      await startFromToday(page)
      await expect(
        page.getByRole("heading", { name: "Tick what you recalled" })
      ).toBeVisible()
    },
  },
  {
    name: "recall exercise, feedback",
    open: async (page, seed) => {
      seed.startLesson(
        LEAP.id,
        LEAP.lessons[0],
        { step: "recall", phase: "exercises", index: 0 },
        RECALL
      )
      await startFromToday(page)
      await page.getByText("The months have different lengths").click()
      await confidence(page, "Sure").click()
      await expect(page.getByRole("region", { name: "Feedback" })).toBeVisible()
    },
  },
  {
    name: "brief sheet",
    open: async (page, seed) => {
      seed.startLesson(
        LEAP.id,
        LEAP.lessons[0],
        { step: "recall", phase: "exercises", index: 0 },
        RECALL
      )
      await startFromToday(page)
      await page.getByText("The months have different lengths").click()
      await confidence(page, "Sure").click()
      await page.getByRole("button", { name: "In the brief" }).click()
      const sheet = page.getByRole("dialog", { name: "In the brief" })
      // Checked once it has faded in: mid-fade, text has too little contrast.
      await expect(sheet).toHaveCSS("opacity", "1")
    },
  },
  {
    name: "short answer, rated (v1.4 A3)",
    open: async (page, seed) => {
      seed.startLesson(
        LEAP.id,
        LEAP.lessons[0],
        { step: "recall", phase: "exercises", index: 1 },
        RECALL
      )
      await startFromToday(page)
      await page
        .getByRole("textbox", {
          name: "Explain why 2000 was a leap year but 1900 was not.",
        })
        .fill("centuries skip unless divisible by 400")
      await page.getByRole("button", { name: "Submit" }).click()
      await ratingsReady(page, "Your answer was")
    },
  },
  {
    name: "lesson complete",
    open: async (page, seed) => {
      seed.startLesson(
        ENC.id,
        ENC.lessons[0],
        { step: "answers", index: 0 },
        []
      )
      // Saved at Add to your answers before v1.4: it opens complete (D7).
      await startFromToday(page)
      await expect(
        page.getByRole("heading", { name: "Lesson 1 complete" })
      ).toBeVisible()
    },
  },
  {
    name: "checkpoint exercise",
    open: async (page, seed) => {
      seed.completeLesson(LEAP.id, LEAP.lessons[0], -1)
      const id = seed.session(
        LEAP.id,
        { ...CHECKPOINT, index: 0 },
        { checkpointQueue: LEAP.checkpoints }
      )
      await openSession(page, id)
    },
  },
  {
    name: "checkpoint result",
    open: async (page, seed) => {
      seed.completeCourse(LEAP, -1)
      const id = seed.session(
        LEAP.id,
        { ...CHECKPOINT, index: LEAP.checkpoints.length },
        { checkpointQueue: LEAP.checkpoints }
      )
      await openSession(page, id)
    },
  },
  {
    name: "course complete",
    open: async (page, seed) => {
      seed.completeCourse(LEAP, -1)
      await openSession(
        page,
        seed.session(LEAP.id, { unit: "end", screen: "course-complete" })
      )
    },
  },
  {
    name: "session complete",
    open: async (page, seed) => {
      seed.completeCourse(LEAP, -1)
      await openSession(
        page,
        seed.session(LEAP.id, { unit: "end", screen: "summary" })
      )
    },
  },
]

test.describe("player screens", () => {
  let seed: Seed
  test.beforeEach(() => {
    seed = new Seed().reset()
  })
  test.afterEach(() => {
    seed.reset().close()
  })

  for (const screen of playerScreens) {
    test(`${screen.name} passes the audit @phone`, async ({ page }) => {
      await screen.open(page, seed)
      await expect(
        page.getByRole("heading", { level: 2 }).first()
      ).toBeVisible()
      await audit(page)
      // A unit arriving from the one before focuses its first heading
      // (ArrivalFocus), so that heading must be focusable.
      await expect(
        page.locator("[data-slot=player-main]").locator("h1, h2").first()
      ).toHaveAttribute("tabindex", "-1")
    })
  }
})
