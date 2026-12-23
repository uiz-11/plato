import { expect, test, type Page } from "@playwright/test"

import { E2E_PASSCODE } from "./auth"
import { serveV2, sleep, tutor } from "./v2-harness"

// v2 T008: Today's blocks, the subject's page, its notes and the whole page,
// through the built server and a real browser (plan: Today, the subject and
// Settings; wireframes C and D; decisions D80 to D89). Every row of the
// combinations is in lib/tutor/today.test.ts.

test.setTimeout(120_000)
const s = serveV2(12)
const DAY = "2026-12-01"
const TICK = { PLATO_SUBJECTS_TICK_MS: "400" }

type Lesson = Record<string, unknown>
const said = [
  { who: "tutor", kind: "question", text: "What do you want to learn?" },
  { who: "learner", text: "Something" },
]
const points = (id: string, allTaught = false) => [
  { id: `${id}p1`, text: "Proxies", taughtDay: DAY },
  { id: `${id}p2`, text: "Rules", taughtDay: allTaught ? DAY : null },
]
const ended = (id: string, extra: Lesson = {}): Lesson => ({
  id: `${id}l1`,
  number: 1,
  started: true,
  ended: true,
  title: "Proxies",
  note: "{}",
  ...extra,
})
/** The ended lesson's note not saved, with every point taught in its turn or not. */
const noteLeft = (id: string, allTaught: boolean, extra: Lesson = {}) =>
  ended(id, {
    note: undefined,
    turns: [
      { id: `${id}t1`, state: "done", taught: allTaught ? [`${id}p2`] : [] },
    ],
    entries: said,
    ...extra,
  })
const next = (id: string, extra: Lesson = {}): Lesson => ({
  id: `${id}l2`,
  number: 2,
  title: "Rules",
  ...extra,
})

interface Row {
  id: string
  name: string | null
  allTaught?: boolean
  noPoints?: boolean
  lessons: Lesson[]
  title: string
  words: string
  /** The words on the subject's bar, where they differ. */
  bar?: string
  link?: "Manage usage" | "Open Settings"
  button: "Continue" | "Try again" | "Start" | null
  notes: boolean
}

const W = {
  both: {
    going: (l: string) =>
      `Your tutor is writing your note and preparing ${l}. You can close Plato.`,
    usage_limit: (l: string) =>
      `ChatGPT usage limit reached before your tutor finished your note and ${l}.`,
    cannot_use: (l: string) =>
      `Plato can’t use your ChatGPT account, so your note and ${l} aren’t finished.`,
    could_not_finish: (l: string) =>
      `Your tutor couldn’t finish your note and ${l}.`,
  },
  next: {
    going: (l: string) => `Your tutor is preparing ${l}. You can close Plato.`,
    usage_limit: (l: string) =>
      `ChatGPT usage limit reached before your tutor finished preparing ${l}.`,
    cannot_use: (l: string) =>
      `Plato can’t use your ChatGPT account, so ${l} isn’t prepared.`,
    could_not_finish: (l: string) => `Your tutor couldn’t prepare ${l}.`,
  },
  note: {
    going: () => "Your tutor is writing your note. You can close Plato.",
    usage_limit: () =>
      "ChatGPT usage limit reached before your tutor finished your note.",
    cannot_use: () =>
      "Plato can’t use your ChatGPT account, so your note isn’t finished.",
    could_not_finish: () => "Your tutor couldn’t finish your note.",
  },
} as const
const LINKS = {
  going: undefined,
  usage_limit: "Manage usage",
  cannot_use: "Open Settings",
  could_not_finish: undefined,
} as const

// Every row of the wireframes' two C tables, one subject each.
function tableRows(): Row[] {
  const rows: Row[] = [
    {
      id: "a",
      name: null,
      noPoints: true,
      lessons: [{ id: "al1", number: 1, agreed: false, entries: said }],
      title: "First meeting",
      words: "You left partway",
      button: "Continue",
      notes: false,
    },
    {
      id: "b",
      name: "Reading music",
      noPoints: true,
      lessons: [
        {
          id: "bl1",
          number: 1,
          agreed: false,
          entries: said,
          failure: "usage_limit",
        },
      ],
      title: "First meeting",
      words: "ChatGPT usage limit reached",
      button: "Continue",
      notes: false,
    },
    {
      id: "c",
      name: "What next",
      allTaught: true,
      lessons: [ended("c"), next("c", { agreed: false, entries: said })],
      title: "What’s next",
      words: "You left partway",
      button: "Continue",
      notes: true,
    },
    {
      id: "d",
      name: "Usage out",
      lessons: [
        ended("d"),
        next("d", { started: true, failure: "usage_limit", entries: said }),
      ],
      title: "Rules",
      words: "ChatGPT usage limit reached",
      button: "Continue",
      notes: true,
    },
    {
      id: "e",
      name: "Waiting",
      lessons: [ended("e"), next("e", { started: true, entries: said })],
      title: "Rules",
      words: "You left partway",
      button: "Continue",
      notes: true,
    },
  ]
  let n = 0
  for (const kind of [
    "going",
    "usage_limit",
    "cannot_use",
    "could_not_finish",
  ] as const) {
    const failure = kind === "going" ? null : kind
    for (const col of ["both", "next", "note"] as const) {
      const id = `w${n++}`
      rows.push({
        id,
        name: `Work ${kind} ${col}`,
        allTaught: false,
        lessons:
          col === "both"
            ? [noteLeft(id, false, { afterFailure: failure })]
            : col === "next"
              ? [
                  ended(id),
                  next(id, { prepared: false, prepareFailure: failure }),
                ]
              : [noteLeft(id, true, { afterFailure: failure })],
        title: col === "note" ? "Finished" : "Rules",
        words: W[col][kind]("this lesson"),
        bar: W[col][kind]("lesson 2"),
        link: LINKS[kind],
        button: kind === "going" ? null : "Try again",
        notes: true,
      })
    }
  }
  rows.push(
    {
      id: "f",
      name: "Finished",
      allTaught: true,
      lessons: [ended("f")],
      title: "Finished",
      words: "Start to choose what’s next",
      button: "Start",
      notes: true,
    },
    {
      id: "r",
      name: "Ready",
      lessons: [ended("r"), next("r")],
      title: "Rules",
      words: "About 15 min",
      button: "Start",
      notes: true,
    }
  )
  return rows
}

const seedRows = (rows: Row[]) =>
  s.seed({
    reset: true,
    seed: {
      subjects: rows.map((r, i) => ({
        id: r.id,
        name: r.name,
        minutes: 15,
        lastWorkedAt: -i * 1000,
        points: r.noPoints ? [] : points(r.id, r.allTaught),
        lessons: r.lessons,
      })),
    },
  })

/** Connects, and sends away the plan's one-time notice that shell pages show after it. */
async function connect(page: Page) {
  await s.connect(page)
  await page.goto(`${s.BASE}/`)
  const got = page.getByRole("button", { name: "Got it" })
  await got.click()
  await expect(got).toBeHidden()
}

const block = (page: Page, id: string) =>
  page.locator(`[data-slot="subject-block"][data-subject="${id}"]`)

test("each row of the C tables shows its title, words and button on Today, and its words and button on the subject's bar @phone", async ({
  page,
  browser,
}) => {
  await s.start()
  await connect(page)
  const rows = tableRows()
  // The work going on must stay going on while the test reads it.
  s.fake().respondWith({ hang: true }, { hang: true })
  expect((await seedRows(rows)).status).toBe(200)
  await page.goto(`${s.BASE}/`)
  await expect(page.locator('[data-slot="subject-block"]')).toHaveCount(
    rows.length
  )
  // The one last worked on first.
  expect(
    await page
      .locator('[data-slot="subject-block"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-subject")))
  ).toEqual(rows.map((r) => r.id))
  for (const r of rows) {
    const b = block(page, r.id)
    await expect(b.getByRole("heading", { level: 2 })).toHaveText(
      r.name ?? "New subject"
    )
    await expect(b.getByRole("heading", { level: 3 })).toHaveText(r.title)
    await expect(b.locator('[data-slot="block-words"]')).toContainText(r.words)
    if (r.link)
      await expect(b.getByRole("link", { name: r.link })).toHaveAttribute(
        "href",
        r.link === "Manage usage"
          ? "https://chatgpt.com/settings/usage"
          : "/settings/connections"
      )
    await expect(b.getByRole("button")).toHaveCount(r.button ? 1 : 0)
    if (r.button) await expect(b.getByRole("button")).toHaveText(r.button)
    await expect(b.getByRole("link", { name: "Notes" })).toHaveCount(
      r.notes ? 1 : 0
    )
  }
  // Only the first block's Continue is black; the others, and Try again, are outlined.
  const bg = (id: string) =>
    block(page, id)
      .getByRole("button")
      .evaluate((e) => getComputedStyle(e).backgroundColor)
  const outlined = await bg("b")
  expect(await bg("a")).not.toBe(outlined)
  expect(await bg("w3")).toBe(outlined)
  expect(await bg("r")).toBe(outlined)

  // The subject's bar, as the server draws it: opening the page with its
  // script would run the stopped work again (D84).
  const still = await browser.newContext({
    javaScriptEnabled: false,
    viewport: page.viewportSize(),
    storageState: await page.context().storageState(),
  })
  try {
    const p = await still.newPage()
    for (const r of rows) {
      await p.goto(`${s.BASE}/subject/${r.id}`)
      const bar = p.locator('[data-slot="subject-bar"]')
      await expect(bar.locator('[data-slot="block-words"]')).toContainText(
        r.bar ?? r.words
      )
      await expect(bar.getByRole("button")).toHaveCount(r.button ? 1 : 0)
      if (r.button) await expect(bar.getByRole("button")).toHaveText(r.button)
    }
  } finally {
    await still.close()
  }
})

test("SC-009: two subjects; a lesson not prepared yet has no length and no Start until it is; the one left partway continues, the other starts its own; a meeting left before its outline shows its name @phone", async ({
  page,
}) => {
  await s.start(TICK)
  await connect(page)
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "m",
              name: "Reading music",
              lessons: [{ id: "ml1", number: 1, agreed: false, entries: said }],
            },
            {
              id: "i",
              name: "Istio",
              minutes: 15,
              lastWorkedAt: -1000,
              points: points("i"),
              lessons: [
                ended("i"),
                next("i", { prepared: false, prepareRunning: true }),
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  await page.goto(`${s.BASE}/`)
  const istio = block(page, "i")
  await expect(block(page, "m").getByRole("heading", { level: 2 })).toHaveText(
    "Reading music"
  )
  await expect(block(page, "m").getByRole("button")).toHaveText("Continue")
  await expect(istio.getByRole("heading", { level: 3 })).toHaveText("Rules")
  await expect(istio.locator('[data-slot="block-words"]')).toHaveText(
    "Your tutor is preparing this lesson. You can close Plato."
  )
  await expect(istio.getByRole("button")).toHaveCount(0)
  // Prepared by the worker: the page changes by itself, with the minute.
  s.write(
    "UPDATE lesson SET prepared_at = ?, prepare_running_at = NULL WHERE id = 'il2'",
    Date.now()
  )
  await expect(istio.locator('[data-slot="block-words"]')).toHaveText(
    "About 15 min"
  )
  s.fake().respondWith(
    tutor({ pieces: [{ type: "question", text: "Ready?" }] })
  )
  await istio.getByRole("button", { name: "Start" }).click()
  await expect(page).toHaveURL(`${s.BASE}/lesson/il2`)
  await expect.poll(() => s.calls()).toBe(1)
  await page.goto(`${s.BASE}/`)
  await block(page, "m").getByRole("button", { name: "Continue" }).click()
  await expect(page).toHaveURL(`${s.BASE}/lesson/ml1`)
  expect(s.rows().lesson.find((l) => l.id === "ml1")?.ended_at).toBeNull()
})

test("Today changes without a reload when the worker saves a note, and when a lesson ends after 30 minutes @phone", async ({
  page,
}) => {
  // The minute's tick is left at a minute, so only a wake-up's line can
  // refresh the page here.
  await s.start()
  await connect(page)
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "n",
              name: "Istio",
              minutes: 15,
              points: points("n"),
              lessons: [noteLeft("n", true)],
            },
            {
              id: "o",
              name: "Music",
              minutes: 15,
              lastWorkedAt: -1000,
              points: points("o"),
              lessons: [
                ended("o"),
                next("o", { started: true, entries: said }),
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  const stream = page.waitForResponse((r) =>
    r.url().endsWith("/api/subjects/events")
  )
  await page.goto(`${s.BASE}/`)
  await stream
  // The refresh made when the stream opens is over before anything changes.
  await sleep(1000)
  const n = block(page, "n")
  await expect(n.locator('[data-slot="block-words"]')).toHaveText(
    "Your tutor is writing your note. You can close Plato."
  )
  s.fake().respondWith(
    tutor({
      tool: "after",
      rawArguments: JSON.stringify({ question: "Why a proxy?" }),
    })
  )
  // The worker's look takes the note.
  await s.post("/api/test/worker")
  await expect(n.locator('[data-slot="block-words"]')).toHaveText(
    "Start to choose what’s next"
  )
  expect(s.afterCalls()).toBe(1)

  const o = block(page, "o")
  await expect(o.locator('[data-slot="block-words"]')).toHaveText(
    "You left partway"
  )
  // 31 minutes later, with nothing done on the lesson: the worker's look ends
  // it, and Today says its note is being written, without a reload.
  await page.evaluate(() => ((window as { kept?: number }).kept = 1))
  s.fake().respondWith({ hang: true })
  await s.post("/api/test/clock", { ms: 31 * 60_000 })
  await s.post("/api/test/worker")
  await expect(o.locator('[data-slot="block-words"]')).toHaveText(
    "Your tutor is writing your note and preparing this lesson. You can close Plato."
  )
  expect(await page.evaluate(() => (window as { kept?: number }).kept)).toBe(1)
})

test("the minute's refresh: with nothing woken, a note saved today says Yesterday once the day changes, without a reload @phone", async ({
  page,
}) => {
  await s.start(TICK)
  await connect(page)
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "y",
              name: "Istio",
              minutes: 15,
              points: points("y", true),
              lessons: [ended("y")],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  const stream = page.waitForResponse((r) =>
    r.url().endsWith("/api/subjects/events")
  )
  await page.goto(`${s.BASE}/subject/y`)
  await stream
  const row = page.locator('[data-slot="notes"] li').first()
  await expect(row).toContainText("· Today")
  // The refresh made when the stream opens is over before the day changes,
  // so only the minute's line can bring Yesterday.
  await page.waitForTimeout(1000)
  await page.evaluate(() => ((window as { kept?: number }).kept = 1))
  await s.post("/api/test/clock", { ms: 24 * 60 * 60_000 })
  await expect(row).toContainText("· Yesterday")
  expect(await page.evaluate(() => (window as { kept?: number }).kept)).toBe(1)
})

/** A subject whose note's work stopped; every point is taught in its turn. */
const stopped = () =>
  s.seed({
    reset: true,
    seed: {
      subjects: [
        {
          id: "s1",
          name: "Istio",
          minutes: 15,
          points: points("s1"),
          lessons: [noteLeft("s1", true, { afterFailure: "could_not_finish" })],
        },
      ],
    },
  })
const noteOk = () =>
  tutor({
    tool: "after",
    rawArguments: JSON.stringify({ question: "Why a proxy?" }),
  })

test("the subject's page opened on stopped work shows it stopped, runs it again once, and a second visit once it is done runs nothing @phone", async ({
  page,
}) => {
  await s.start()
  await connect(page)
  expect((await stopped()).status).toBe(200)
  s.fake().respondWith(noteOk())
  const first = await page.goto(`${s.BASE}/subject/s1`)
  // The server drew the stopped words before the page ran it again.
  expect(await first!.text()).toContain("Your tutor couldn’t finish your note.")
  await expect.poll(() => s.afterCalls()).toBe(1)
  const bar = page.locator('[data-slot="subject-bar"]')
  await expect(bar.locator('[data-slot="block-words"]')).toHaveText(
    "Start to choose what’s next"
  )
  await page.goto(`${s.BASE}/subject/s1`)
  await expect(bar.getByRole("button", { name: "Start" })).toBeVisible()
  await sleep(1500)
  expect(s.afterCalls()).toBe(1)
})

test("the subject's page opened in two tabs at once runs the stopped work once", async ({
  page,
  context,
}) => {
  await s.start()
  await connect(page)
  expect((await stopped()).status).toBe(200)
  // The call stays open, so the second tab comes while the work runs.
  s.fake().respondWith({ hang: true })
  const other = await context.newPage()
  await Promise.all([
    page.goto(`${s.BASE}/subject/s1`),
    other.goto(`${s.BASE}/subject/s1`),
  ])
  await expect.poll(() => s.afterCalls()).toBe(1)
  for (const p of [page, other])
    await expect(
      p.locator('[data-slot="subject-bar"] [data-slot="block-words"]')
    ).toHaveText("Your tutor is writing your note. You can close Plato.")
  await sleep(1000)
  expect(s.afterCalls()).toBe(1)
})

test("Try again on Today runs the stopped work again, and opening a subject where nothing stopped starts nothing @phone", async ({
  page,
}) => {
  await s.start()
  await connect(page)
  expect((await stopped()).status).toBe(200)
  s.fake().respondWith(noteOk())
  await page.goto(`${s.BASE}/`)
  const b = block(page, "s1")
  await expect(b.locator('[data-slot="block-words"]')).toHaveText(
    "Your tutor couldn’t finish your note."
  )
  // The first block's Try again is outlined; its Start, once it shows, is black (D87).
  const bg = (name: string) =>
    b
      .getByRole("button", { name })
      .evaluate((e) => getComputedStyle(e).backgroundColor)
  const tryAgainBg = await bg("Try again")
  await b.getByRole("button", { name: "Try again" }).click()
  await expect.poll(() => s.afterCalls()).toBe(1)
  await expect(b.locator('[data-slot="block-words"]')).toHaveText(
    "Start to choose what’s next"
  )
  // The pointer left on the clicked spot would hover the new button, and its
  // colour would still be fading from the hover when read.
  await page.mouse.move(0, 0)
  await page.addStyleTag({ content: "* { transition: none !important }" })
  expect(await bg("Start")).not.toBe(tryAgainBg)

  // Nothing stopped: opening the subject asks ChatGPT nothing.
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "s2",
              name: "Ready",
              minutes: 15,
              points: points("s2"),
              lessons: [ended("s2"), next("s2")],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  const before = s.fake().requestsTo("/v1/responses").length
  await page.goto(`${s.BASE}/subject/s2`)
  await expect(
    page.locator('[data-slot="subject-bar"]').getByRole("button", {
      name: "Start",
    })
  ).toBeVisible()
  await sleep(1500)
  expect(s.fake().requestsTo("/v1/responses").length).toBe(before)
})

test("the subjects' stream and Start, Try again and opening need the passcode, and without it ask ChatGPT nothing", async ({
  page,
}) => {
  await s.start()
  await connect(page)
  expect((await stopped()).status).toBe(200)
  s.fake().respondWith(noteOk())
  const asked = () => s.fake().requestsTo("/v1/responses").length
  const before = asked()
  for (const action of ["start", "retry", "open"])
    expect(
      (await fetch(`${s.BASE}/api/subjects/s1/${action}`, { method: "POST" }))
        .status,
      action
    ).toBe(401)
  expect((await fetch(`${s.BASE}/api/subjects/events`)).status).toBe(401)
  await sleep(1000)
  expect(asked()).toBe(before)
  // With the passcode the same requests are answered, and open runs the work.
  const AUTH = { authorization: `Bearer ${E2E_PASSCODE}` }
  const events = await fetch(`${s.BASE}/api/subjects/events`, {
    headers: AUTH,
  })
  expect(events.status).toBe(200)
  await events.body?.cancel()
  expect(
    (
      await fetch(`${s.BASE}/api/subjects/s1/open`, {
        method: "POST",
        headers: AUTH,
      })
    ).status
  ).toBe(200)
  await expect.poll(() => s.afterCalls()).toBe(1)
})

test("SC-004: Start on two pages at once makes one lesson and both open it, also with every point taught @phone", async ({
  page,
  context,
}) => {
  await s.start()
  await connect(page)
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "r",
              name: "Ready",
              minutes: 15,
              points: points("r"),
              lessons: [ended("r"), next("r")],
            },
            {
              id: "f",
              name: "Finished",
              minutes: 15,
              lastWorkedAt: -1000,
              points: points("f", true),
              lessons: [ended("f")],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  s.fake().respondWith(
    tutor({ pieces: [{ type: "question", text: "Ready?" }], endHoldMs: 500 }),
    tutor({
      pieces: [{ type: "question", text: "What next?" }],
      endHoldMs: 500,
    })
  )
  const other = await context.newPage()
  for (const p of [page, other]) await p.goto(`${s.BASE}/`)
  await Promise.all(
    [page, other].map((p) =>
      block(p, "r").getByRole("button", { name: "Start" }).click()
    )
  )
  for (const p of [page, other])
    await expect(p).toHaveURL(`${s.BASE}/lesson/rl2`)
  await expect.poll(() => s.calls()).toBe(1)

  for (const p of [page, other]) await p.goto(`${s.BASE}/`)
  await Promise.all(
    [page, other].map((p) =>
      block(p, "f").getByRole("button", { name: "Start" }).click()
    )
  )
  await expect(page).toHaveURL(/\/lesson\/[\w-]+$/)
  const made = s.rows().lesson.filter((l) => l.subject_id === "f")
  expect(made).toHaveLength(2)
  const meeting = made.find((l) => l.number === 2)!
  expect(meeting.agreed_at).toBeNull()
  for (const p of [page, other])
    await expect(p).toHaveURL(`${s.BASE}/lesson/${meeting.id}`)
  await expect.poll(() => s.calls()).toBe(2)
})

test("Start and Continue without ChatGPT open the dialog, and nothing starts @phone", async ({
  page,
}) => {
  await s.start()
  page.setDefaultTimeout(15_000)
  // The first visit's offer, sent away as a learner would.
  await page.goto(`${s.BASE}/settings/connections`)
  const offer = page.getByRole("alertdialog")
  await offer.getByRole("button", { name: "Not now" }).click()
  await expect(offer).toBeHidden()
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "r",
              name: "Ready",
              minutes: 15,
              points: points("r"),
              lessons: [ended("r"), next("r")],
            },
            {
              id: "e",
              name: "Waiting",
              minutes: 15,
              lastWorkedAt: -1000,
              points: points("e"),
              lessons: [
                ended("e"),
                next("e", { started: true, entries: said }),
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  await page.goto(`${s.BASE}/`)
  for (const [id, name] of [
    ["r", "Start"],
    ["e", "Continue"],
  ] as const) {
    await block(page, id).getByRole("button", { name }).click()
    const dialog = page.getByRole("alertdialog", {
      name: "Fix your ChatGPT connection",
    })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText("Plato needs it to continue.")
    await expect(
      dialog.getByRole("link", { name: "Go to Settings" })
    ).toHaveAttribute("href", "/settings/connections")
    await dialog.getByRole("button", { name: "Not now" }).click()
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(`${s.BASE}/`)
  }
  expect(s.rows().lesson.find((l) => l.id === "rl2")?.started_at).toBeNull()
  expect(s.fake().requestsTo("/v1/responses")).toHaveLength(0)
})

test("SC-002, SC-004: the note draws its diagram, code, formulas and sources; the whole page opens from it, with no way to start the lesson; the notes list and what is not found @phone", async ({
  page,
}) => {
  await s.start()
  await connect(page)
  // Entries are numbered from 1 in this order.
  const entries = [
    {
      who: "tutor",
      text: "A proxy sits next to each program [f1]. In code: `retry(3)`, and the odds $$p^2$$.",
    },
    {
      who: "tutor",
      kind: "diagram",
      text: "",
      body: {
        description: "Orders asks Maps through a proxy.",
        boxes: [
          { id: "o", words: "Orders" },
          { id: "m", words: "Maps", look: "focus" },
        ],
        arrows: [{ from: "o", to: "m" }],
      },
    },
    { who: "learner", text: "So the proxy tries again <b>for</b> it?" },
    { who: "tutor", kind: "question", text: "What does istiod do?" },
  ]
  const note = {
    diagram: 2,
    explanation:
      "Each program has a proxy [f1]:\n\n```\nretry(3)\n```\n\nand $$x^2 + y^2 = z^2$$",
    stuck: "Why the rules still hold.",
    said: [3],
    question: "How does Maps know it is Orders?",
  }
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "s1",
              name: "Istio",
              minutes: 15,
              leftOut: "installing it",
              points: points("s1"),
              lessons: [
                ended("s1", {
                  material: "A proxy passes traffic between programs.",
                  note: JSON.stringify(note),
                  entries,
                }),
                {
                  id: "s1l2",
                  number: 2,
                  started: true,
                  ended: true,
                  title: "Rules",
                  afterFailure: "could_not_finish",
                },
                next("s1", { id: "s1l3", number: 3, title: "Later" }),
              ],
            },
            {
              id: "s2",
              name: "Other",
              lessons: [
                {
                  id: "s2l1",
                  number: 1,
                  started: true,
                  ended: true,
                  note: "{}",
                },
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  s.fake().respondWith({ hang: true })
  const html = await (await page.goto(`${s.BASE}/subject/s1`))!.text()
  // Lesson 2's note stopped (opening the page then runs it again, D84).
  // (The number sits in its own no-wrap span since v2.1 T003, so read the text.)
  expect(html.replace(/<[^>]*>/g, "")).toContain("Lesson 2 · Note not finished")
  // The outline ticks the points taught; notes newest first.
  await expect(page.locator('[data-slot="outline"] li')).toHaveCount(2)
  await expect(
    page.locator('[data-slot="outline"] li[data-taught]')
  ).toHaveCount(1)
  await expect(page.getByText("Leaving out: installing it")).toBeVisible()
  const rows = page.locator('[data-slot="notes"] li')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText("Rules")
  await expect(rows.nth(0).getByRole("link")).toHaveAttribute(
    "href",
    "/subject/s1/page/s1l2"
  )
  await expect(rows.nth(1)).toContainText("Lesson 1 · Today")
  await rows.nth(1).getByRole("link").click()
  await expect(page).toHaveURL(`${s.BASE}/subject/s1/note/s1l1`)

  const n = page.locator('[data-slot="note"]')
  const main = page.locator("main")
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Proxies")
  await expect(
    n.getByRole("img", { name: /Orders asks Maps through a proxy/ })
  ).toBeVisible()
  await expect(n.locator("pre code")).toContainText("retry(3)")
  await expect(n.locator(".katex")).toHaveCount(1)
  await expect(n.getByText("Why the rules still hold.")).toBeVisible()
  await expect(n.getByText("How does Maps know it is Orders?")).toBeVisible()
  // What you said opens in place, the words as sent.
  const toggle = n.getByRole("button", { name: "What you said" })
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await toggle.click()
  await expect(
    n.getByText("So the proxy tries again <b>for</b> it?")
  ).toBeVisible()
  // A source number opens its panel, and closing it puts focus back.
  const mark = n.getByRole("button", { name: "Source 1" })
  await mark.click()
  const panel = page.getByRole("dialog")
  await expect(panel).toContainText("Source of s1l1")
  await page.keyboard.press("Escape")
  await expect(panel).toBeHidden()
  await expect(mark).toBeFocused()

  await page.getByRole("link", { name: "See the whole page" }).click()
  await expect(page).toHaveURL(`${s.BASE}/subject/s1/page/s1l1`)
  const whole = page.locator('[data-slot="whole-page"]')
  await expect(whole.locator("[data-entry]")).toHaveCount(4)
  await expect(whole.locator("code")).toContainText("retry(3)")
  await expect(whole.locator(".katex")).toHaveCount(1)
  await expect(whole.getByRole("img")).toBeVisible()
  const wmark = whole.getByRole("button", { name: "Source 1" })
  await wmark.click()
  await expect(page.getByRole("dialog")).toContainText("Source of s1l1")
  await page.keyboard.press("Escape")
  await expect(wmark).toBeFocused()
  // No box and no way to start it.
  await expect(main.getByRole("textbox")).toHaveCount(0)
  await expect(
    main.getByRole("button", { name: /Start|Continue|Send/ })
  ).toHaveCount(0)
  await main.getByRole("link", { name: "Note" }).click()
  await expect(page).toHaveURL(`${s.BASE}/subject/s1/note/s1l1`)

  // Another subject's lesson, an unended one, an unknown subject: not found.
  for (const path of [
    "/subject/s1/note/s2l1",
    "/subject/s1/page/s2l1",
    "/subject/s1/note/s1l3",
    "/subject/s1/page/s1l3",
    "/subject/nope",
  ]) {
    const r = await page.goto(`${s.BASE}${path}`)
    expect(r!.status(), path).toBe(404)
    await expect(page.getByText("Page not found")).toBeVisible()
  }
})
