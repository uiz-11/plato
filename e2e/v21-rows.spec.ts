import { expect, test, type Page } from "@playwright/test"

import { serveV2, sleep } from "./v2-harness"

// v2.1 T003, SC-005's first line (the gap T003's Verify left): every row of
// buttons and every line under the box is one line in Chinese, does not
// overflow, and is as high and as padded as the same row in English, at 390
// and at 320 px. Each scene below is a state of a real page or dialog; the
// scene is drawn in English and in Chinese and the two are compared element
// by element. The checks are in `problems`, which a line of 30 characters
// that the test puts in itself must fail.

test.setTimeout(600_000)
const s = serveV2(18)

const WIDTHS = [390, 320]
const DAY = "2026-12-01"
const SAID = [
  { who: "tutor", kind: "question", text: "What do you want to learn?" },
  { who: "learner", text: "Something" },
]

interface Item {
  /** Where it is, tag and the first words (English and Chinese differ). */
  what: string
  tag: string
  h: number
  right: number
  left: number
  lines: number
  over: boolean
  pad: string
  /** Counts lines by what is drawn; the box's own text has none. */
  counted: boolean
}

type Drawn = Awaited<ReturnType<typeof measureNow>>

/** Every button, link, field and the line under the box that is drawn now. */
async function measure(page: Page): Promise<Drawn> {
  // A dialog zooms in from 95 % while it opens, and a box drawn then is 5 % smaller.
  await page.evaluate(() =>
    Promise.all(
      document.getAnimations().map((a) => a.finished.catch(() => null))
    )
  )
  return measureNow(page)
}

function measureNow(
  page: Page
): Promise<{ items: Item[]; skipped: string[]; page: number }> {
  return page.evaluate(() => {
    const SEL = [
      "button",
      "a[href]",
      "[role=button]",
      "[role=tab]",
      "[role=menuitem]",
      "select",
      "input:not([type=hidden])",
      "textarea",
      "[data-slot=lesson-box] > div:last-child",
    ].join(",")
    // How far the drawn text reaches past the element's own box (a link's
    // tap area is a pseudo-element that sticks out, so scrollWidth is no use).
    const reach = (el: Element) => {
      const box = el.getBoundingClientRect()
      let most = 0
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        // Text only for a screen reader is a box of 1 px.
        const own = n.parentElement!.getBoundingClientRect()
        if (own.width <= 1.5 || own.height <= 1.5) continue
        const r = document.createRange()
        r.selectNodeContents(n)
        for (const b of r.getClientRects())
          if (b.width > 0)
            most = Math.max(most, b.right - box.right, box.left - b.left)
      }
      return most
    }
    const tops = (el: Element) => {
      const set = new Set<number>()
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = n as Text
        if (!t.data.trim()) continue
        const own = t.parentElement!.getBoundingClientRect()
        if (own.width <= 1.5 || own.height <= 1.5) continue
        const r = document.createRange()
        r.selectNodeContents(t)
        for (const b of r.getClientRects())
          if (b.width > 0) set.add(Math.round(b.top / 4))
      }
      return set.size
    }
    const items = []
    const skipped: string[] = []
    for (const el of document.querySelectorAll(SEL)) {
      const b = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (b.width === 0 || b.height === 0 || style.visibility === "hidden")
        continue
      // A link inside a sentence wraps with the sentence, in English too: it
      // is left out only when its block holds words besides links. A link that
      // is all of its list item (the navigation) is a row.
      if (el.tagName === "A") {
        const block = el.closest("p, li")
        if (block) {
          const copy = block.cloneNode(true) as Element
          copy.querySelectorAll("a, button").forEach((x) => x.remove())
          if ((copy.textContent ?? "").trim()) {
            skipped.push(
              `a:${(el.textContent ?? "").trim().slice(0, 12)} (in a sentence)`
            )
            continue
          }
        }
      }
      // The skip link waits off the window until it is focused.
      if (el.tagName === "A" && el.getAttribute("href")!.startsWith("#")) {
        skipped.push(
          `a:${(el.textContent ?? "").trim().slice(0, 12)} (off the window until focused)`
        )
        continue
      }
      const field = ["TEXTAREA", "INPUT", "SELECT"].includes(el.tagName)
      items.push({
        what: `${el.tagName.toLowerCase()}:${(el.textContent ?? "").trim().slice(0, 12)}`,
        tag: el.tagName,
        h: Math.round(b.height * 10) / 10,
        right: Math.round(b.right * 10) / 10,
        left: Math.round(b.left * 10) / 10,
        lines: field ? 1 : tops(el),
        over: reach(el) > 1,
        pad: [
          style.paddingTop,
          style.paddingRight,
          style.paddingBottom,
          style.paddingLeft,
        ].join(" "),
        counted: !field,
      })
    }
    return {
      items,
      skipped,
      page:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    }
  })
}

/**
 * Rows that really are more than one line, named with the reason; every other
 * counted row must be one line in Chinese, whatever English does.
 */
const TWO_LINES: [string, string][] = [
  [
    "a:Proxies",
    "a note's link on a subject page is its title and, under it, its day line: two lines by design, in English too",
  ],
]

/** What is wrong with the Chinese drawing of a scene against its English one. */
export function problems(width: number, en: Drawn, zh: Drawn): string[] {
  const out: string[] = []
  if (zh.page > 0) out.push(`the page is ${zh.page} px wider than the window`)
  if (en.items.length !== zh.items.length)
    out.push(
      `${en.items.length} rows in English (${en.items.map((i) => i.what).join(" | ")}), ${zh.items.length} in Chinese (${zh.items.map((i) => i.what).join(" | ")})`
    )
  zh.items.forEach((z, i) => {
    const e = en.items[i]
    if (!e) return
    const at = `${z.what} (${e.what})`
    const named = TWO_LINES.some(([what]) => z.what.startsWith(what))
    if (z.counted && (named ? z.lines !== e.lines : z.lines > 1))
      out.push(`${at}: ${z.lines} lines, English ${e.lines}`)
    if (z.over) out.push(`${at}: overflows its own box`)
    if (z.right > width + 0.5 || z.left < -0.5)
      out.push(`${at}: leaves the window (${z.left}..${z.right})`)
    if (Math.abs(z.h - e.h) > 0.5)
      out.push(`${at}: ${z.h} px high, English ${e.h}`)
    if (z.pad !== e.pad) out.push(`${at}: padding ${z.pad}, English ${e.pad}`)
  })
  return out
}

interface Scene {
  name: string
  /** The server's state, before the language is set. */
  seed?: () => Promise<unknown> | unknown
  /** What the learner does to get there. */
  open: (page: Page) => Promise<void>
  /** The first-run notice is part of what is measured. */
  notice?: boolean
}

const lesson = (extra: object = {}) => ({
  reset: true,
  seed: {
    subjects: [
      {
        id: "s1",
        name: "Istio",
        minutes: 15,
        points: [
          { id: "p1", text: "Proxies" },
          { id: "p2", text: "Rules" },
        ],
        lessons: [
          { id: "l1", number: 1, started: true, entries: SAID, ...extra },
        ],
      },
    ],
  },
})

/**
 * WebKit on Linux does not send a Secure cookie to http://127.0.0.1 (Chromium
 * and WebKit on macOS do), so the learner's cookie is set again without it;
 * the server does not look at the flag.
 */
async function plain(page: Page) {
  const ctx = page.context()
  await ctx.addCookies(
    (await ctx.cookies()).map((c) => ({ ...c, secure: false }))
  )
}

const go = (path: string) => async (page: Page) => {
  await plain(page)
  await page.goto(`${s.BASE}${path}`)
  await page.waitForLoadState("load")
  await sleep(400)
}

/** Settles the first-run notices a shell page shows once. */
const quiet = async (page: Page) => {
  const got = page.getByRole("button", { name: /Got it|知道了/ })
  if (await got.isVisible().catch(() => false)) await got.click()
}

const ended = (id: string, extra: object = {}) => ({
  id: `${id}l1`,
  number: 1,
  started: true,
  ended: true,
  title: "Proxies",
  note: "{}",
  ...extra,
})
const next = (id: string, extra: object = {}) => ({
  id: `${id}l2`,
  number: 2,
  title: "Rules",
  ...extra,
})
const taught = (id: string, all = false) => [
  { id: `${id}p1`, text: "Proxies", taughtDay: DAY },
  { id: `${id}p2`, text: "Rules", taughtDay: all ? DAY : null },
]
const noteLeft = (id: string, extra: object = {}) =>
  ended(id, {
    note: undefined,
    turns: [{ id: `${id}t1`, state: "done", taught: [] }],
    entries: SAID,
    ...extra,
  })

/** Today's blocks, one subject for each state of C's tables that has a button or a line. */
const today = () => {
  const subjects: object[] = []
  const add = (id: string, lessons: object[], allTaught = false, name = id) =>
    subjects.push({
      id,
      name: `Subject ${name}`,
      minutes: 15,
      lastWorkedAt: -subjects.length * 1000,
      points: taught(id, allTaught),
      lessons,
    })
  add("a", [ended("a"), next("a", { started: true, entries: SAID })]) // Continue
  add("r", [ended("r"), next("r")]) // Start, About 15 min
  add("f", [ended("f")], true) // Finished
  for (const failure of ["usage_limit", "cannot_use", "could_not_finish"]) {
    add(`n${failure}`, [
      noteLeft(`n${failure}`, { afterFailure: failure }),
      next(`n${failure}`),
    ])
    add(`p${failure}`, [
      ended(`p${failure}`),
      next(`p${failure}`, { prepared: false, prepareFailure: failure }),
    ])
    add(`l${failure}`, [
      next(`l${failure}`, { started: true, failure, entries: SAID }),
    ])
  }
  return { reset: true, seed: { subjects } }
}

const GROUP_A: Scene[] = [
  {
    name: "lesson: empty box, plan line",
    seed: () => s.seed(lesson()),
    open: go("/lesson/l1"),
  },
  {
    name: "lesson: a text in the box",
    seed: () => s.seed(lesson()),
    open: async (page) => {
      await go("/lesson/l1")(page)
      await page.locator("[data-slot=lesson-box] textarea").fill("hello")
    },
  },
  {
    name: "lesson: the tutor writing",
    seed: () => s.seed(lesson({ turns: [{ id: "t1", state: "running" }] })),
    open: go("/lesson/l1"),
  },
  {
    name: "lesson: usage limit line",
    seed: () => s.seed(lesson({ failure: "usage_limit" })),
    open: go("/lesson/l1"),
  },
  {
    name: "lesson: cannot use ChatGPT line",
    seed: () => s.seed(lesson({ failure: "cannot_use" })),
    open: go("/lesson/l1"),
  },
  {
    name: "lesson: the tutor could not finish line",
    seed: () => s.seed(lesson({ failure: "could_not_finish" })),
    open: go("/lesson/l1"),
  },
  {
    name: "lesson: ended",
    seed: () => s.seed(lesson({ ended: true, title: "Proxies", note: "{}" })),
    open: go("/lesson/l1"),
  },
  {
    name: "lesson: the page cannot reach Plato",
    seed: () => s.seed(lesson()),
    open: async (page) => {
      await page.route("**/api/lessons/l1/events**", (r) =>
        r.fulfill({ status: 502, body: "bad gateway" })
      )
      await go("/lesson/l1")(page)
      await sleep(1500)
    },
  },
  {
    name: "today: every state of C's tables",
    seed: () => s.seed(today()),
    open: go("/"),
  },
  {
    name: "subject page: a subject with a lesson to continue",
    seed: () => s.seed(today()),
    open: go("/subject/a"),
  },
  {
    name: "subject page: finished",
    seed: () => s.seed(today()),
    open: go("/subject/f"),
  },
  {
    name: "subject page: usage limit on the note",
    seed: () => s.seed(today()),
    open: go("/subject/nusage_limit"),
  },
  {
    name: "subject page: could not prepare the lesson",
    seed: () => s.seed(today()),
    open: go("/subject/pcould_not_finish"),
  },
  {
    name: "settings: preferences",
    seed: () => s.seed(today()),
    open: go("/settings/preferences"),
  },
  {
    name: "settings: connections, connected",
    seed: () => s.seed(today()),
    open: go("/settings/connections"),
  },
  {
    name: "settings: connections, the account menu",
    seed: () => s.seed(today()),
    open: async (page) => {
      await go("/settings/connections")(page)
      await page.locator("button[aria-haspopup=menu]").first().click()
      await sleep(300)
    },
  },
  {
    name: "settings: connections, the disconnect dialog",
    seed: () => s.seed(today()),
    open: async (page) => {
      await go("/settings/connections")(page)
      await page.locator("button[aria-haspopup=menu]").first().click()
      await page.getByRole("menuitem").last().click()
      await sleep(400)
    },
  },
  {
    name: "settings: connections, needs reconnecting",
    seed: async () => {
      await s.seed(today())
      s.write("UPDATE chatgpt_registration SET state = 'needs_reconnecting'")
    },
    open: go("/settings/connections"),
  },
  {
    name: "settings: connections, not eligible",
    seed: async () => {
      await s.seed(today())
      s.write("UPDATE chatgpt_registration SET state = 'not_eligible'")
    },
    open: go("/settings/connections"),
  },
  {
    name: "settings: connections, plan usage off",
    seed: async () => {
      await s.seed(today())
      s.write("UPDATE chatgpt_registration SET plan_usage = 0")
    },
    open: go("/settings/connections"),
  },
  {
    name: "today: Start with ChatGPT needing a fix opens its dialog",
    seed: async () => {
      await s.seed(today())
      s.write("UPDATE chatgpt_registration SET state = 'needs_reconnecting'")
    },
    open: async (page) => {
      await go("/")(page)
      await page
        .locator('[data-slot="subject-block"][data-subject="r"] button')
        .click()
      await sleep(500)
    },
  },
  {
    name: "settings: preferences, a text written and saved",
    seed: () => s.seed(today()),
    open: async (page) => {
      await go("/settings/preferences")(page)
      await page.locator("textarea").first().fill("short answers")
      await page.locator("button[type=submit], form button").last().click()
      await sleep(800)
    },
  },
  {
    name: "settings: preferences, the save fails",
    seed: () => s.seed(today()),
    open: async (page) => {
      await page.route("**/settings/preferences", (r) =>
        r.request().method() === "POST" ? r.abort() : r.continue()
      )
      await go("/settings/preferences")(page)
      await page.locator("textarea").first().fill("short answers")
      await page.locator("button[type=submit], form button").last().click()
      await sleep(800)
    },
  },
  { name: "not found", seed: () => s.seed(today()), open: go("/nothing-here") },
  {
    name: "today: the notice after plan usage is first on",
    notice: true,
    seed: async () => {
      await s.seed(today())
      s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = NULL")
    },
    open: go("/"),
  },
]

/** One scene drawn in both languages at one width. */
async function drawn(page: Page, scene: Scene, width: number) {
  const both: Record<string, Drawn> = {}
  for (const language of ["en", "zh"]) {
    // A page left open may still be on its way somewhere else.
    await page.goto("about:blank")
    await scene.seed?.()
    s.write("UPDATE settings SET language = ?", language)
    await page.setViewportSize({ width, height: 800 })
    await scene.open(page)
    if (!scene.notice) await quiet(page)
    both[language] = await measure(page)
  }
  return both
}

test("every row and every line under the box in Chinese is one line, inside, as high and as padded as in English, at 390 and 320 px @webkit", async ({
  page,
}) => {
  await s.start()
  await plain(page)
  await s.connect(page)
  await page.waitForLoadState("networkidle")
  await go("/")(page)
  await quiet(page)
  const bad: string[] = []
  let rows = 0
  for (const scene of GROUP_A)
    for (const width of WIDTHS) {
      const { en, zh } = await drawn(page, scene, width)
      rows += zh.items.length
      if (zh.skipped.length)
        console.log(`SKIPPED ${scene.name} @${width}: ${zh.skipped.join(", ")}`)
      for (const p of problems(width, en, zh))
        bad.push(`${scene.name} @${width}: ${p}`)
    }
  expect(rows, "rows measured").toBeGreaterThan(150)
  expect(bad).toEqual([])
})

// The first visit: the offer of the plan, the connection before any sign-in,
// the unlock page. Their state is the unconnected Plato's.
const GROUP_B: Scene[] = [
  { name: "the first visit's offer", open: go("/settings/connections") },
  { name: "today before anything", open: go("/") },
  { name: "the unlock page", open: go("/unlock") },
]

test("the first visit's offer, the unconnected pages and the unlock page in Chinese keep their rows @webkit", async ({
  page,
  context,
}) => {
  await s.start()
  const bad: string[] = []
  for (const scene of GROUP_B)
    for (const width of WIDTHS) {
      const both: Record<string, Drawn> = {}
      for (const language of ["en", "zh"]) {
        // A page that has not been visited asks again each time.
        s.write("UPDATE settings SET language = ?", language)
        s.write("UPDATE chatgpt_connection SET offer_seen_at = NULL")
        await page.setViewportSize({ width, height: 800 })
        if (scene.name === "the unlock page") await context.clearCookies()
        await scene.open(page)
        both[language] = await measure(page)
      }
      for (const p of problems(width, both.en, both.zh))
        bad.push(`${scene.name} @${width}: ${p}`)
    }
  expect(bad).toEqual([])
})

// A line of 30 characters put into a row, by the test itself, must be found.
test("a row that holds 30 Chinese characters, or loses its padding, or breaks onto two lines, is found", async ({
  page,
}) => {
  await s.start()
  await plain(page)
  await s.connect(page)
  const scene = GROUP_A[4]
  const width = 320
  const { en, zh } = await drawn(page, scene, width)
  expect(problems(width, en, zh)).toEqual([])
  const put = (change: (el: Element) => void) =>
    page.evaluate(
      `(${change.toString()})(document.querySelector("[data-slot=lesson-box] > div:last-child"))`
    )
  // 30 characters in the line under the box.
  await put((el) => {
    const long = document.createElement("span")
    long.textContent = "字".repeat(30)
    el.prepend(long)
  })
  expect(problems(width, en, await measure(page)).join("\n")).toMatch(
    /overflows|leaves the window/
  )
  // The line allowed to wrap: more than one line, and higher.
  await scene.open(page)
  await put((el) => {
    ;(el as HTMLElement).style.whiteSpace = "normal"
    ;(el as HTMLElement).style.height = "auto"
    const long = document.createElement("span")
    long.textContent = "字".repeat(30)
    el.prepend(long)
  })
  expect(problems(width, en, await measure(page)).join("\n")).toMatch(
    /2 lines|3 lines|px high/
  )
  // A button that lost its padding: the Send button of a box with text.
  const sent = GROUP_A[1]
  const both = await drawn(page, sent, width)
  expect(problems(width, both.en, both.zh)).toEqual([])
  await page.evaluate(() => {
    ;(
      document.querySelector("[data-slot=lesson-box] button") as HTMLElement
    ).style.padding = "0"
  })
  expect(problems(width, both.en, await measure(page)).join("\n")).toMatch(
    /padding/
  )
})
