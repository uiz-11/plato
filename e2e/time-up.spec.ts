import { expect, test, type Locator, type Page } from "@playwright/test"

import { axe } from "./audit"
import { ENC, LEAP, Seed } from "./seed"

// Time up (v1.3 T006, FR-009–FR-011, L1–L3, L5, L6): the header and the
// footer line at 0 min, the Recall question at the end of Read, and the end
// screen without confetti when a lesson was cut short.

let seed: Seed
test.beforeEach(async ({ page }) => {
  seed = new Seed().reset()
  // Counts the canvases confetti adds; it removes each once it has fallen.
  await page.addInitScript(() => {
    const w = window as unknown as { confetti: number }
    w.confetti = 0
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes) if (n.nodeName === "CANVAS") w.confetti++
    }).observe(document, { childList: true, subtree: true })
  })
})
const confettiCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { confetti: number }).confetti)
test.afterAll(() => {
  seed.reset().close()
})

const L1 = ENC.lessons[0]
const FULL = 15 * 60_000
const READ_LINE = "Finish reading; you can stop after this step."
const ANY_LINE = /you can stop after/
const QUESTION = "Recall while it's fresh?"
const TAIL =
  "It's what makes the reading stick, and it works best right after reading."
// Lesson 1's Recall: write 90 s, tick 30 s, 3 exercises and 2 boards at 45 s
// each, 345 s, about 6 min (lessonUnitEstimate).
const TIME_UP_TEXT = `Your time is up, and Recall takes about 6 min. ${TAIL}`
const RECALL_EXERCISES = ["e-kerckhoffs-recall", "e-key-length-recall"]

/** The page's main area, not the live region that announces. */
const main = (page: Page) => page.getByRole("main")
const isPhone = () => test.info().project.name === "phone"
const timer = (page: Page) => page.locator("[data-slot=player-timer]")
const exitButton = (page: Page) =>
  page.getByRole("button", { name: "Exit session, progress saved" })
const lessonPosition = () =>
  JSON.parse(seed.lessonRow(ENC.id, L1)?.position ?? "null") as unknown

/** A session on Lesson 1 at `position`, with `activeMs` used, opened. */
async function openLesson(
  page: Page,
  position: object | null,
  activeMs: number,
  opts: { kind?: "standard" | "full_lesson"; queue?: string[] } = {}
) {
  if (position) seed.startLesson(ENC.id, L1, position, opts.queue ?? null)
  const id = seed.session(
    ENC.id,
    { unit: "lesson", lessonId: L1 },
    { activeMs, kind: opts.kind }
  )
  await page.goto(`/session/${id}`)
  await expect(page).toHaveURL(`/session/${id}`)
  return id
}

/** Records every text the player's live region is given. */
async function recordAnnouncements(page: Page) {
  await page.evaluate(() => {
    const said: string[] = []
    ;(window as unknown as { said: string[] }).said = said
    const region = document.querySelector("[data-slot=player-announcer]")!
    new MutationObserver(() =>
      said.push((region.textContent ?? "").replace(/ /g, ""))
    ).observe(region, { childList: true, characterData: true, subtree: true })
  })
}
const announced = (page: Page) =>
  page.evaluate(() => (window as unknown as { said: string[] }).said)

/** The line sits above the buttons, centred, on a phone, beside the main button on desktop (L1, L5). */
async function expectLineLayout(page: Page, line: string, button: string) {
  const text = main(page).getByText(line)
  const lineBox = (await text.boundingBox())!
  const buttonBox = (await page
    .getByRole("button", { name: button, exact: true })
    .boundingBox())!
  if (isPhone()) {
    expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(buttonBox.y)
    await expect(text).toHaveCSS("text-align", "center")
  } else {
    // On the same row, just left of the button, as L1 draws it.
    expect(lineBox.y).toBeLessThan(buttonBox.y + buttonBox.height)
    expect(lineBox.y + lineBox.height).toBeGreaterThan(buttonBox.y)
    expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(buttonBox.x)
  }
}

test.describe("the time-up notice", () => {
  test("crossing 0 turns the header to Time's up and shows the line, announced once @phone", async ({
    page,
  }) => {
    await openLesson(page, { step: "read" }, FULL - 2_000)
    await expect(timer(page)).toHaveText("1 min left")
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
    await recordAnnouncements(page)
    const color = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color)
    const body = await page
      .locator("body")
      .evaluate((el) => getComputedStyle(el).color)
    expect(await color(timer(page))).not.toBe(body)
    // No reload: the frame's own clock crosses 0.
    await expect(timer(page)).toHaveText("Time's up", { timeout: 5_000 })
    // In the foreground colour once time is up (L1 note 1, D33).
    expect(await color(timer(page))).toBe(body)
    await expect(main(page).getByText(READ_LINE)).toBeVisible()
    await expectLineLayout(page, READ_LINE, "Done reading")
    // Some ticks later, still said once.
    await page.waitForTimeout(2_500)
    expect((await announced(page)).filter((t) => t === READ_LINE)).toEqual([
      READ_LINE,
    ])
  })

  test("with the timer hidden only the line shows, announced once", async ({
    page,
  }) => {
    await openLesson(page, { step: "read" }, FULL - 3_000)
    await page.getByRole("button", { name: "More" }).click()
    await page.getByRole("menuitem", { name: "Hide timer" }).click()
    await expect(timer(page)).toHaveCount(0)
    await recordAnnouncements(page)
    await expect(main(page).getByText(READ_LINE)).toBeVisible({
      timeout: 6_000,
    })
    await expect(timer(page)).toHaveCount(0)
    await expect(page.getByText("Time's up")).toHaveCount(0)
    await page.waitForTimeout(2_500)
    expect((await announced(page)).filter((t) => t === READ_LINE)).toEqual([
      READ_LINE,
    ])
  })

  // Each place's line once time is up (v1.3 D33), read from the screen.
  const places: Array<{
    name: string
    open: (page: Page) => Promise<void>
    line: string
    button: string
  }> = [
    {
      name: "reviews",
      open: async (page) => {
        seed.completeLesson(LEAP.id, LEAP.lessons[0], -3).shownUp(-3)
        for (const c of LEAP.concepts)
          seed.schedule(LEAP.id, c, { due: 0, last: -3 })
        await page.goto("/")
        await page.getByRole("button", { name: "Reviews only" }).click()
        await expect(page).toHaveURL(/\/session\//)
        seed.activeMs(new URL(page.url()).pathname.split("/").at(-1)!, FULL)
        await page.reload()
      },
      line: "Finish these reviews; you can stop after them.",
      button: "Show answer",
    },
    {
      name: "warm-up",
      open: async (page) => {
        seed.completeLesson(ENC.id, L1, -1)
        const id = seed.session(
          ENC.id,
          { unit: "lesson", lessonId: ENC.lessons[1] },
          { activeMs: FULL }
        )
        await page.goto(`/session/${id}`)
      },
      line: "Finish this step; you can stop after it.",
      button: "Show answer",
    },
    {
      name: "guess",
      open: (page) => openLesson(page, null, FULL).then(() => undefined),
      line: "Finish this step; you can stop after it.",
      button: "Lock in guess",
    },
    {
      name: "Read",
      open: (page) =>
        openLesson(page, { step: "read" }, FULL).then(() => undefined),
      line: READ_LINE,
      button: "Done reading",
    },
    {
      name: "Recall, write",
      open: (page) =>
        openLesson(page, { step: "recall", phase: "write" }, FULL).then(
          () => undefined
        ),
      line: "Finish Recall and Answers; you can stop after them.",
      button: "Check",
    },
    {
      name: "Recall, exercise",
      open: (page) =>
        openLesson(
          page,
          { step: "recall", phase: "exercises", index: 0 },
          FULL,
          { queue: RECALL_EXERCISES }
        ).then(() => undefined),
      line: "Finish Recall and Answers; you can stop after them.",
      button: "Submit",
    },
    {
      name: "Answers",
      open: (page) =>
        openLesson(page, { step: "answers", index: 0 }, FULL, {
          queue: RECALL_EXERCISES,
        }).then(() => undefined),
      line: "Finish this step; you can stop after it.",
      button: "Stick it",
    },
    {
      name: "checkpoint exercise",
      open: async (page) => {
        seed.completeLesson(LEAP.id, LEAP.lessons[0], -3)
        const id = seed.session(
          LEAP.id,
          { unit: "checkpoint", moduleId: "the-rule", index: 0 },
          { checkpointQueue: LEAP.checkpoints, activeMs: FULL }
        )
        await page.goto(`/session/${id}`)
      },
      line: "Finish this exercise; you can stop after it.",
      button: "Sure",
    },
  ]
  test("a footer laid out across the bar keeps its layout beside the line", async ({
    page,
  }) => {
    test.skip(isPhone(), "the line sits above the buttons on a phone")
    await places.find((p) => p.name === "checkpoint exercise")!.open(page)
    // The first exercise fills in a word.
    await page
      .getByRole("textbox", { name: "Type the missing word" })
      .fill("2400")
    await page
      .getByRole("group", { name: "How sure are you?" })
      .getByRole("button", { name: "Sure", exact: true })
      .click()
    const next = page.getByRole("button", { name: "Next" })
    await expect(next).toBeVisible()
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(1)
    // Feedback's note stays at the left end of the bar and Next well apart
    // from it, as before time was up (justify-between).
    const bar = (await page.locator('[data-slot="action-bar"]').boundingBox())!
    const nextBox = (await next.boundingBox())!
    expect(nextBox.x - bar.x).toBeGreaterThan(bar.width / 3)
  })

  for (const place of places)
    test(`the line on ${place.name} @phone`, async ({ page }) => {
      await place.open(page)
      await expect(timer(page)).toHaveText("Time's up")
      await expect(main(page).getByText(place.line)).toBeVisible()
      await expect(main(page).getByText(ANY_LINE)).toHaveCount(1)
      await expectLineLayout(page, place.line, place.button)
    })

  test("no line in a full lesson, which counts up", async ({ page }) => {
    await openLesson(page, { step: "read" }, 4 * FULL, { kind: "full_lesson" })
    await expect(timer(page)).toHaveText("60 min")
    await expect(
      page.getByRole("button", { name: "Done reading" })
    ).toBeVisible()
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
  })
})

test.describe("the Recall question", () => {
  test("keeps Read's place while the question shows, so a reload reopens there", async ({
    page,
  }) => {
    // Read left at its third section (T007); time is up.
    const key = `read:${ENC.id}:${L1}`
    seed.startLesson(ENC.id, L1, { step: "read" }).saveDraft(key, "2")
    await openLesson(page, null, FULL)
    await expect(
      page.getByText("Picking up where you stopped · Read from the start")
    ).toBeVisible()
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(page.getByRole("button", { name: "Recall now" })).toBeVisible()
    // The brief is off the page: a scroll here must not save "nothing
    // reached" (v1.3 D29), even after the save's debounce.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.mouse.wheel(0, -200)
    await page.waitForTimeout(1_500)
    expect(seed.draft(key)).toBe("2")
    await page.reload()
    await expect(
      page.getByText("Picking up where you stopped · Read from the start")
    ).toBeVisible()
    await expect(
      page.getByRole("button", { name: "Done reading" })
    ).toBeVisible()
  })

  test("asks with time up, records nothing, and asks again after a reload @phone", async ({
    page,
  }) => {
    await openLesson(page, { step: "read" }, FULL)
    await expect(main(page).getByText(READ_LINE)).toBeVisible()
    const before = seed.learnerRows()
    await page.getByRole("button", { name: "Done reading" }).click()

    await expect(page.getByRole("heading", { name: QUESTION })).toBeVisible()
    await expect(main(page).getByText(TIME_UP_TEXT)).toBeVisible()
    await expect(timer(page)).toHaveText("Time's up")
    await expect(page.getByRole("button", { name: "Recall now" })).toBeFocused()
    // No footer line and no Done reading on the question (L2).
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
    await expect(
      page.getByRole("button", { name: "Done reading" })
    ).toHaveCount(0)
    expect(seed.learnerRows()).toEqual(before)
    // Audit the settled screen: Recall now fades in from disabled, and the
    // tap may have left the pointer over it.
    await page.mouse.move(0, 0)
    await expect(page.getByRole("button", { name: "Recall now" })).toHaveCSS(
      "opacity",
      "1"
    )
    await page.waitForTimeout(300)
    expect(await axe(page)).toEqual([])
    if (isPhone()) {
      // Full width, the default on top (L6).
      const now = (await page
        .getByRole("button", { name: "Recall now" })
        .boundingBox())!
      const stop = (await page
        .getByRole("button", { name: "Stop for today" })
        .boundingBox())!
      expect(now.y + now.height).toBeLessThanOrEqual(stop.y)
      expect(Math.round(now.width)).toBe(Math.round(stop.width))
      expect(now.width).toBeGreaterThan(300)
    }

    // A reload: nothing was chosen, so Read again, and Done reading asks.
    await page.reload()
    await expect(
      page.getByRole("button", { name: "Done reading" })
    ).toBeVisible()
    await expect(page.getByRole("heading", { name: QUESTION })).toHaveCount(0)
    expect(seed.learnerRows()).toEqual(before)
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(main(page).getByText(TIME_UP_TEXT)).toBeVisible()
  })

  test("asks with time left, in the time-left wording, agreeing with the header", async ({
    page,
  }) => {
    await openLesson(page, { step: "read" }, FULL - 2 * 60_000)
    await expect(timer(page)).toHaveText("2 min left")
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(
      main(page).getByText(
        `Recall takes about 6 min, more than the 2 min left. ${TAIL}`
      )
    ).toBeVisible()
    await expect(timer(page)).toHaveText("2 min left")
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
  })

  test("goes straight to Recall when it fits", async ({ page }) => {
    await openLesson(page, { step: "read" }, 0)
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(
      page.getByRole("heading", { name: "What do you remember?" })
    ).toBeVisible()
    await expect(page.getByRole("heading", { name: QUESTION })).toHaveCount(0)
  })

  test("Recall now runs Recall and Answers, then the session ends with confetti @phone", async ({
    page,
  }) => {
    const id = await openLesson(page, { step: "read" }, FULL)
    await page.getByRole("button", { name: "Done reading" }).click()
    await page.getByRole("button", { name: "Recall now" }).click()

    await expect(
      page.getByRole("heading", { name: "What do you remember?" })
    ).toBeVisible()
    await expect(timer(page)).toHaveText("Time's up")
    await expect(
      main(page).getByText(
        "Finish Recall and Answers; you can stop after them."
      )
    ).toBeVisible()
    expect(seed.sessionRow(id).ended_at).toBeNull()
    await page
      .getByRole("textbox", { name: "What do you remember?" })
      .fill("one key")
    await page.getByRole("button", { name: "Check" }).click()
    await page
      .getByRole("checkbox", {
        name: "A symmetric cipher uses the same secret key to encrypt and to decrypt.",
      })
      .click()
    await page
      .getByRole("button", { name: "Practice what you missed (2)" })
      .click()
    await page
      .getByRole("textbox", {
        name: "Why do cryptographers publish their algorithms instead of keeping them secret?",
      })
      .fill("experts find the flaws")
    await page.getByRole("button", { name: "Submit" }).click()
    await page
      .getByRole("checkbox", { name: "Public study finds weaknesses" })
      .click()
    await page.getByRole("button", { name: "Next" }).click()
    await page
      .getByRole("textbox", { name: "Type the missing word" })
      .fill("doubles")
    await page
      .getByRole("group", { name: "How sure are you?" })
      .getByRole("button", { name: "Sure", exact: true })
      .click()
    await page.getByRole("button", { name: "Next" }).click()

    // Answers: still past the budget, no second question.
    await expect(
      page.getByRole("heading", { name: "Add to your answers" })
    ).toBeVisible()
    await expect(
      main(page).getByText("Finish this step; you can stop after it.")
    ).toBeVisible()
    await page.getByRole("button", { name: "Skip this step" }).click()

    await expect(
      page.getByRole("heading", { name: "Lesson 1 complete" })
    ).toBeVisible()
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
    expect(seed.attempts("recall")).toHaveLength(2)
    const lessonConfetti = await confettiCount(page)
    await page.getByRole("button", { name: "Continue" }).click()

    // Time is spent, so the session ends after the lesson (v1.3 D30).
    await expect(
      main(page).getByRole("heading", { name: "Session complete" })
    ).toBeVisible()
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
    await expect.poll(() => confettiCount(page)).toBeGreaterThan(lessonConfetti)
    expect(seed.sessionRow(id).ended_at).not.toBeNull()
  })

  test("Stop for today ends with no confetti, and the next session opens at Recall @phone", async ({
    page,
  }) => {
    const id = await openLesson(page, { step: "read" }, FULL)
    await page.getByRole("button", { name: "Done reading" }).click()
    await page.getByRole("button", { name: "Stop for today" }).click()

    await expect(
      main(page).getByRole("heading", { name: "Session complete" })
    ).toBeVisible()
    await expect(
      main(page).getByText("Part of Lesson 1. Next time, Lesson 1 from Recall.")
    ).toBeVisible()
    await expect(main(page).getByText(ANY_LINE)).toHaveCount(0)
    // Confetti would have drawn its canvas by now.
    await page.waitForTimeout(1_500)
    expect(await confettiCount(page)).toBe(0)
    expect(seed.sessionRow(id).ended_at).not.toBeNull()
    expect(lessonPosition()).toEqual({ step: "recall", phase: "write" })

    await page.getByRole("button", { name: "Keep going" }).click()
    await expect(
      page.getByRole("heading", { name: "What do you remember?" })
    ).toBeVisible()
    await expect(
      main(page).getByText("Picking up where you stopped")
    ).toBeVisible()
  })

  test("× on the question counts as Stop for today and leaves", async ({
    page,
  }) => {
    const id = await openLesson(page, { step: "read" }, FULL)
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(page.getByRole("heading", { name: QUESTION })).toBeVisible()
    await exitButton(page).click()

    // The return path, not the summary (v1.3 D32).
    await expect(page).toHaveURL("/")
    expect(seed.sessionRow(id)).toMatchObject({
      position: JSON.stringify({ unit: "end", screen: "summary" }),
    })
    expect(seed.sessionRow(id).ended_at).not.toBeNull()
    expect(lessonPosition()).toEqual({ step: "recall", phase: "write" })
    expect(seed.attempts("recall")).toEqual([])

    await page.getByRole("button", { name: "Start session" }).click()
    await expect(
      page.getByRole("heading", { name: "What do you remember?" })
    ).toBeVisible()
  })

  test("× on the question while offline records nothing", async ({ page }) => {
    const id = await openLesson(page, { step: "read" }, FULL)
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(page.getByRole("heading", { name: QUESTION })).toBeVisible()
    let tries = 0
    await page.route(`**/session/${id}`, (route) => {
      const body = route.request().postData() ?? ""
      if (route.request().method() === "POST" && body.includes('"stop"')) {
        tries += 1
        return route.abort()
      }
      return route.continue()
    })
    await exitButton(page).click()
    await expect.poll(() => tries).toBeGreaterThan(1)
    expect(seed.sessionRow(id).ended_at).toBeNull()
    expect(lessonPosition()).toEqual({ step: "read" })
    await expect(page).toHaveURL(`/session/${id}`)
  })

  test("asks on the server's time from a second tab, and the session goes on", async ({
    page,
  }) => {
    const id = await openLesson(page, { step: "read" }, 60_000)
    await expect(timer(page)).toHaveText("14 min left")
    // Another tab used the time; this one has not reloaded.
    seed.activeMs(id, FULL)
    await page.getByRole("button", { name: "Done reading" }).click()
    await expect(main(page).getByText(TIME_UP_TEXT)).toBeVisible()
    await expect(timer(page)).toHaveText("Time's up")
    expect(seed.sessionRow(id).ended_at).toBeNull()
    expect(lessonPosition()).toEqual({ step: "read" })
  })

  test("an answer after another tab's is stale and shows the end screen", async ({
    page,
    context,
  }) => {
    const id = await openLesson(page, { step: "read" }, FULL)
    const other = await context.newPage()
    await other.goto(`/session/${id}`)
    for (const p of [page, other]) {
      await p.getByRole("button", { name: "Done reading" }).click()
      await expect(p.getByRole("heading", { name: QUESTION })).toBeVisible()
    }
    await other.getByRole("button", { name: "Stop for today" }).click()
    await expect(
      main(other).getByRole("heading", { name: "Session complete" })
    ).toBeVisible()

    await page.getByRole("button", { name: "Recall now" }).click()
    await expect(
      main(page).getByRole("heading", { name: "Session complete" })
    ).toBeVisible()
    expect(lessonPosition()).toEqual({ step: "recall", phase: "write" })
    await other.close()
  })
})
