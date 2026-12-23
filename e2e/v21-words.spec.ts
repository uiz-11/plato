import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { question, serveV2, tutor } from "./v2-harness"

// v2.1 T002: the Chinese reaches every page and state (SC-001, SC-002, SC-004;
// decisions D34, D35). The scan visits each route with Chinese saved and
// collects everything a learner or a screen reader gets: the visible text, the
// accessible names, the placeholder, the tab title. Every Latin word must be
// one of B15's names or one the test itself put in (`owned`).

test.setTimeout(180_000)
const s = serveV2(14)

/** B15: not translated. */
const NAMES = [
  "Plato",
  "ChatGPT",
  "Tailscale",
  // The Language select shows each language by its own name (B7).
  "English",
]

// The words the test itself puts into the database: every string of the seed
// below, so a word the app invents is not hidden by one of these.
const ownedWords = (seed: unknown): string[] =>
  JSON.stringify(seed).match(/[A-Za-z][A-Za-z’']*/g) ?? []

// The address of the fake provider's account, which the test connects.
const ACCOUNT = ownedWords("learner@example.com")

/** Every Latin word on the page that is neither a name nor owned, with where. */
async function foreign(page: Page, owned: string[] = []): Promise<string[]> {
  const allowed = [...NAMES, ...ownedWords(SEED), ...ACCOUNT, ...owned]
  return page.evaluate((allowed) => {
    const ok = new Set(allowed.map((w) => w.toLowerCase()))
    const found: string[] = []
    const check = (where: string, text: string | null) => {
      for (const w of (text ?? "").match(/[A-Za-z][A-Za-z’']*/g) ?? [])
        if (!ok.has(w.toLowerCase())) found.push(`${where}: ${w}`)
    }
    check("title", document.title)
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT
    )
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!
      // Code is the command the learner copies; a script or style is not text.
      if (el.closest("pre, code, script, style, noscript")) continue
      const css = getComputedStyle(el)
      if (css.display === "none" || css.visibility === "hidden") continue
      check(`text ${el.tagName.toLowerCase()}`, n.textContent)
    }
    for (const a of ["aria-label", "title", "placeholder", "alt"])
      for (const el of document.querySelectorAll(`[${a}]`)) {
        // The toast region's name is B14's line, and the library appends the
        // name of its shortcut (alt+T), which is the one exception.
        if (el.matches("section[aria-label$=' alt+T']")) {
          check(
            `${a} of the toasts`,
            el.getAttribute(a)!.replace(/ alt\+T$/, "")
          )
          continue
        }
        check(`${a} of ${el.tagName.toLowerCase()}`, el.getAttribute(a))
      }
    return found
  }, allowed)
}

const zh = () => s.write("UPDATE settings SET language = 'zh'")
const en = () => s.write("UPDATE settings SET language = 'en'")

const ENTRIES = [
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
const NOTE = {
  diagram: 2,
  explanation: "Each program has a proxy [f1].",
  stuck: "Why the rules still hold.",
  said: [3],
  question: "How does Maps know it is Orders?",
}
const points = (id: string) => [
  { id: `${id}p1`, text: "Proxies", taughtDay: "2026-12-01" },
  { id: `${id}p2`, text: "Rules", taughtDay: null },
]
const SEED = {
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
          {
            id: "s1l1",
            number: 1,
            started: true,
            ended: true,
            title: "Proxies",
            material: "A proxy passes traffic between programs.",
            note: JSON.stringify(NOTE),
            entries: ENTRIES,
          },
          {
            id: "s1l2",
            number: 2,
            started: true,
            ended: true,
            title: "Rules",
            afterFailure: "could_not_finish",
          },
          { id: "s1l3", number: 3, title: "Later" },
        ],
      },
      {
        id: "s2",
        name: "Other",
        lessons: [
          { id: "s2l1", number: 1, agreed: false, entries: ENTRIES.slice(2) },
        ],
      },
    ],
  },
}

// What SC-002 lists: each route and state of the wireframes. The list of what
// is left out is empty, and a test says so (D36).
const SKIPPED: string[] = []

test("SC-002: Chinese reaches every route and state, and no skipped list is left", async ({
  page,
  browser,
}) => {
  expect(SKIPPED).toEqual([])
  await s.start()

  // The first visit: the offer, in Chinese.
  zh()
  await page.goto(`${s.BASE}/`)
  const offer = page.getByRole("alertdialog")
  await expect(offer).toBeVisible()
  expect(await foreign(page)).toEqual([])
  // Left open: answering it would end the offer, and Connect below needs it.
  // The pages behind it, and the pages that are not found, with the offer on.
  for (const path of [
    "/settings/preferences",
    "/settings/connections",
    "/nowhere",
    "/lesson/no-such-lesson",
  ]) {
    await page.goto(`${s.BASE}${path}`)
    expect(await foreign(page), path).toEqual([])
  }

  // Connected, with subjects in several states.
  en()
  await s.connect(page)
  expect((await s.seed(SEED)).status).toBe(200)
  zh()
  s.fake().respondWith({ hang: true })
  const routes = [
    "/",
    "/subject/s1",
    "/subject/s1/note/s1l1",
    "/subject/s1/page/s1l1",
    "/subject/s1/page/s1l2",
    "/lesson/s2l1",
    "/lesson/new",
    "/settings/preferences",
    "/settings/connections",
  ]
  for (const path of routes) {
    await page.goto(`${s.BASE}${path}`)
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans")
    await page.waitForTimeout(300)
    expect(await foreign(page), path).toEqual([])
  }

  // The ⋯ menu and the disconnect dialog on Connections.
  await page.goto(`${s.BASE}/settings/connections`)
  // The notice of plan usage is on every page until it is answered.
  await page.getByRole("button", { name: "知道了" }).click()
  await page.getByRole("button", { name: "ChatGPT 操作" }).click()
  expect(await foreign(page), "the menu").toEqual([])
  await page.getByRole("menuitem", { name: "断开连接" }).click()
  const confirm = page.getByRole("alertdialog")
  await expect(confirm).toBeVisible()
  expect(await foreign(page), "the disconnect dialog").toEqual([])

  // The second browser's context, which has the same saved language.
  const other = await browser.newContext({
    storageState: await page.context().storageState(),
  })
  const second = await other.newPage()
  await second.goto(`${s.BASE}/subject/s1`)
  expect(await foreign(second), "the second context").toEqual([])
  await other.close()

  // The unlock page with no cookie, and a page the server refuses.
  const bare = await browser.newContext(locked)
  const lock = await bare.newPage()
  await lock.goto(`${s.BASE}/unlock`)
  expect(await foreign(lock), "unlock").toEqual([])
  // The server's answer to a wrong passcode is a word of the list.
  await lock.locator("#passcode").fill("not the passcode, no")
  await lock.getByRole("button").click()
  await expect(lock.locator("#passcode-error")).toBeVisible()
  expect(await foreign(lock), "unlock, wrong").toEqual([])
  await bare.close()
})

test("the same scan finds the English of v2's pages with English saved, and a stray word in Chinese", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(SEED)).status).toBe(200)
  en()
  await page.goto(`${s.BASE}/`)
  // Positive control: English has many words that are not owned.
  expect((await foreign(page)).length).toBeGreaterThan(5)
  zh()
  await page.goto(`${s.BASE}/`)
  expect(await foreign(page)).toEqual([])
  // Mutation: one English word put into a page turns the scan red, and names it.
  await page.evaluate(() => {
    const p = document.createElement("p")
    p.textContent = "Continue"
    document.querySelector("main, body")!.append(p)
  })
  expect(await foreign(page)).toEqual(["text p: Continue"])
  await page.evaluate(() => {
    document.body.setAttribute("aria-label", "Stray label")
  })
  expect(await foreign(page)).toEqual([
    "text p: Continue",
    "aria-label of body: Stray",
    "aria-label of body: label",
  ])
})

// SC-004 (D35): the scripted lesson that starts a new subject runs in both
// languages, and what goes to the provider is the same, byte for byte.
const outline = (points: string[]) => ({
  type: "outline",
  points,
  left_out: "installing it",
  minutes: 15,
})

/** The recorded calls to the provider, as the tutor sent them. */
const record = (calls: { body?: unknown }[]) =>
  calls.map((r) => JSON.stringify(r.body))

async function newSubject(
  page: Page,
  language: "en" | "zh",
  extra: Record<string, unknown> = {}
): Promise<string[]> {
  s.fake().requests.length = 0
  expect((await s.seed({ reset: true, seed: { subjects: [] } })).status).toBe(
    200
  )
  s.write("UPDATE settings SET language = ?", language)
  s.fake().respondWith(
    tutor({
      pieces: [question("Did it come up at work?")],
      name: "Istio",
      ...extra,
    }),
    tutor({ pieces: [outline(["Why a helper", "Rules"]), question("Right?")] })
  )
  const box = page.getByRole("textbox", {
    name: language === "en" ? "Your message" : "你的消息",
  })
  await page.goto(`${s.BASE}/lesson/new`)
  await box.fill("I want to learn Istio")
  await box.press("Enter")
  await expect(page).toHaveURL(/\/lesson\/[0-9a-f-]{36}$/)
  await expect(page.getByText("Did it come up at work?")).toBeVisible()
  await box.fill("At work")
  await box.press("Enter")
  await expect(page.getByText("Right?")).toBeVisible()
  return record(s.fake().requestsTo("/v1/responses"))
}

/** What differs between two runs only by the ids and times the server makes. */
const steady = (calls: string[]) =>
  calls.map((c) =>
    c
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        "<id>"
      )
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<time>")
      // The server counts its calls for as long as it runs.
      .replace(/plato-\d+/g, "plato-<n>")
  )

test("SC-004: the new-subject lesson sends the provider the same calls in both languages", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const english = await newSubject(page, "en")
  const chinese = await newSubject(page, "zh")
  expect(english.length).toBeGreaterThan(1)
  // Positive control: the record is not empty and has the learner's words.
  expect(english.join()).toContain("I want to learn Istio")
  expect(steady(chinese)).toEqual(steady(english))
})

test("SC-001: the language and the words come from the server, with no script run", async ({
  page,
  browser,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(SEED)).status).toBe(200)
  zh()
  const request = page.context().request
  for (const path of [
    "/",
    "/subject/s1",
    "/lesson/s2l1",
    "/settings/preferences",
  ]) {
    const r = await request.get(`${s.BASE}${path}`)
    const html = await r.text()
    expect(html, path).toMatch(/<html[^>]*lang="zh-Hans"/)
    expect(html, path).toMatch(/[一-鿿]/)
    // Not the English of v2's words.
    expect(html, path).not.toMatch(/Skip to content|New subject/)
  }
  // The unlock page with no cookie, and a lesson that is not there.
  const bare = await browser.newContext(locked)
  const unlock = await (await bare.request.get(`${s.BASE}/unlock`)).text()
  expect(unlock).toMatch(/<html[^>]*lang="zh-Hans"/)
  expect(unlock).toContain("解锁")
  // A page that is not found answers 404 with Chinese in what the server sends.
  // Next 16 sends it as a script payload that the browser draws (the shell is
  // `<html id="__next_error__">` with no `lang`), so the words are looked for
  // in the payload; the e2e of the scan draws it.
  for (const path of ["/lesson/no-such-lesson", "/nowhere"]) {
    const none = await request.get(`${s.BASE}${path}`)
    expect(none.status(), path).toBe(404)
    expect(await none.text(), path).toContain("找不到")
  }
  // Once its scripts run, the page marks itself (SC-001's exception).
  for (const path of ["/lesson/no-such-lesson", "/nowhere"]) {
    await page.goto(`${s.BASE}${path}`)
    await expect(page.locator("html"), path).toHaveAttribute("lang", "zh-Hans")
  }
  await bare.close()
  // English saved: the same pages say so.
  en()
  const back = await (await request.get(`${s.BASE}/subject/s1`)).text()
  expect(back).toMatch(/<html[^>]*lang="en"/)
  await page.goto(`${s.BASE}/nowhere`)
  await expect(page.locator("html")).toHaveAttribute("lang", "en")
})

test("SC-002: the tab title of each route is B13's, and the names a screen reader says are B14's", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(SEED)).status).toBe(200)
  zh()
  const titles: [string, string][] = [
    ["/", "Plato"],
    ["/settings/preferences", "设置 · Plato"],
    ["/settings/connections", "设置 · Plato"],
    ["/lesson/s2l1", "上课 · Plato"],
    ["/subject/s1", "Istio · Plato"],
    ["/subject/s1/note/s1l1", "Proxies · Plato"],
    ["/subject/s1/page/s1l1", "上课 · Plato"],
    ["/nowhere", "找不到页面 · Plato"],
  ]
  for (const [path, title] of titles) {
    await page.goto(`${s.BASE}${path}`)
    await expect(page, path).toHaveTitle(title)
  }
  // The notice of plan usage is on every page until it is answered.
  await page.goto(`${s.BASE}/`)
  await page.getByRole("button", { name: "知道了" }).click()
  // The lesson's header and box, by the accessibility tree.
  await page.goto(`${s.BASE}/lesson/s2l1`)
  const tree = await page.locator("body").ariaSnapshot()
  for (const name of ["离开这节课", "你的消息", "发送"])
    expect(tree, name).toContain(`"${name}"`)
  // Today: the navigation, the gear and the new-subject plus.
  await page.goto(`${s.BASE}/`)
  const today = await page.locator("body").ariaSnapshot()
  for (const name of ["主导航", "设置", "新建课程"])
    expect(today, name).toContain(`"${name}"`)
  // A diagram's name.
  await page.goto(`${s.BASE}/subject/s1/page/s1l1`)
  await expect(page.getByRole("img", { name: /蓝色部分：Maps/ })).toBeVisible()
})

test("SC-002: a draft stays when the language is changed in another context, and a subject's English title stays English", async ({
  page,
  browser,
}) => {
  await s.start()
  await s.connect(page)
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "t1",
              name: "Tutor notes",
              points: points("t1"),
              lessons: [
                {
                  id: "t1l1",
                  number: 1,
                  started: true,
                  ended: true,
                  title: "Proxies",
                  note: "{}",
                },
                {
                  id: "t1l2",
                  number: 2,
                  started: true,
                  entries: ENTRIES.slice(2),
                },
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  en()
  // The notice of plan usage is on every page until it is answered.
  await page.goto(`${s.BASE}/`)
  await page.getByRole("button", { name: "Got it" }).click()
  await page.goto(`${s.BASE}/lesson/t1l2`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("a draft not yet sent")
  // Another context saves Chinese through the page's own select.
  const other = await browser.newContext({
    storageState: await page.context().storageState(),
  })
  const second = await other.newPage()
  await second.goto(`${s.BASE}/settings/preferences`)
  await second.locator("#preferences-language").selectOption("zh")
  await expect(second.locator("html")).toHaveAttribute("lang", "zh-Hans")
  await other.close()
  await page.reload()
  await expect(page.getByRole("textbox", { name: "你的消息" })).toHaveValue(
    "a draft not yet sent"
  )
  // The subject's own title is as it was saved, in Chinese Plato too.
  await page.goto(`${s.BASE}/subject/t1`)
  await expect(page.getByRole("heading", { name: "Tutor notes" })).toBeVisible()
  await expect(page).toHaveTitle("Tutor notes · Plato")
})
