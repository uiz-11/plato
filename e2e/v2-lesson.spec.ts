import { expect, test } from "@playwright/test"

import { question, sleep, text, tutor, serveV2 } from "./v2-harness"

// v2 T002: the lesson's page, through the built server and the scripted tutor
// (plan: A turn, Text, code and formulas; wireframes A and B; D15 to D24).

test.setTimeout(120_000)
const s = serveV2(7)

test("a turn on the page: the learner's words, the tutor's pieces, the question in bold @phone", async ({
  page,
  isMobile,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(s.lessonSeed())).status).toBe(200)
  s.fake().respondWith(
    tutor({
      pieces: [text("A proxy **passes** messages on."), question("Why?")],
      holdMs: 100,
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await expect(box).toHaveAttribute("placeholder", "Say it or type it…")
  await box.fill("hello there")
  if (isMobile) await page.getByRole("button", { name: "Send" }).click()
  else await box.press("Enter")
  await expect(box).toHaveValue("")
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  await expect(entries.nth(0)).toContainText("You")
  await expect(entries.nth(0)).toContainText("hello there")
  await expect(entries.nth(1)).toContainText("A proxy passes messages on.")
  await expect(entries.nth(1).locator("strong")).toHaveText("passes")
  await expect(entries.nth(2)).toHaveText("Why?")
  await expect(entries.nth(2).locator(".font-semibold")).toBeVisible()
  await expect(page.getByText("Using ChatGPT plan")).toBeVisible()
  expect(s.calls()).toBe(1)
})

const LIMIT = "subscription_sharing_usage_limit_exceeded"
const NOT_ELIGIBLE = "subscription_sharing_user_not_eligible"

test("the box does not move between the rows of the table, also at 320 px @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const box = page.getByRole("textbox", { name: "Your message" })
  const line = page.locator("[data-slot=lesson-box] > div:last-child")
  const where = async () => {
    const b = (await box.boundingBox())!
    const l = (await line.boundingBox())!
    return { box: b, line: { y: l.y, height: l.height } }
  }
  const seen: Record<string, unknown> = {}
  const mark = async (name: string, words: string | RegExp) => {
    await expect(line, name).toContainText(words)
    seen[name] = await where()
  }
  await page.goto(`${s.BASE}/lesson/l1`)
  await mark("empty", "Using ChatGPT plan")
  await box.fill("x")
  await mark("text", "Using ChatGPT plan")
  // The tutor writing: the box says so and cannot be edited.
  s.fake().respondWith(
    tutor({ pieces: [text("one"), question("two?")], holdMs: 600 })
  )
  await box.fill("go")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
  await expect(box).toHaveAttribute("placeholder", "Writing…")
  await expect(box).toHaveJSProperty("readOnly", true)
  await mark("writing", "Using ChatGPT plan")
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  // Each way it can fail, with the line it says. ChatGPT refusing goes last:
  // after it the connection is no longer usable, so Try again fails the same way.
  for (const [name, code, words] of [
    ["usage", LIMIT, "Usage limit reached"],
    ["unfinished", "something_else", "Your tutor couldn’t finish"],
    ["cannot", NOT_ELIGIBLE, "Can’t use ChatGPT"],
  ] as const) {
    s.fake().respondWith(
      tutor({
        pieces: [text("kept " + name), text("lost")],
        failAfter: { pieces: 1, code },
      })
    )
    if (name === "usage") {
      await box.fill("again")
      await page.getByRole("button", { name: "Send" }).click()
    } else {
      await page.getByRole("button", { name: "Try again" }).click()
    }
    await mark(name, words)
    // Room to spare, not just a fit: another machine's fonts are wider than
    // this one's (CI's Linux fonts need 12 px more than a Mac's), and a line
    // that only just fits here is cut there.
    expect(
      await line.evaluate(
        (e) =>
          e.clientWidth -
          (e.lastElementChild!.getBoundingClientRect().right -
            e.getBoundingClientRect().left)
      ),
      `the "${name}" line's spare room`
    ).toBeGreaterThanOrEqual(6)
    // D63: below 360 px the usage-limit line has no ChatGPT mark.
    if (name === "usage")
      await expect(line.locator("[data-slot=usage-mark]")).toBeHidden()
  }
  const first = seen.empty
  for (const [name, w] of Object.entries(seen))
    expect(w, `the box at "${name}"`).toEqual(first)
})

// D18: the id of a send belongs to the page and is used again only for the
// same words.
const learnerEntries = () =>
  (s.rows().entry as { who: string; body: string }[]).filter(
    (e) => e.who === "learner"
  )

test("a send whose answer is lost goes again with the same id and is saved once", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [question("Why?")], holdMs: 100 }))
  const ids: string[] = []
  let lost = true
  await page.route("**/api/lessons/l1/say", async (route) => {
    ids.push(JSON.parse(route.request().postData()!).id)
    if (lost) {
      lost = false
      await route.fetch() // the server has it, the page never hears
      await route.abort()
    } else await route.continue()
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("lost answer")
  await page.getByRole("button", { name: "Send" }).click()
  await expect.poll(() => ids.length).toBe(1)
  // The words stay in the box: the page does not know it was saved.
  await expect(page.locator("[data-entry]").first()).toContainText(
    "lost answer"
  )
  await expect(box).toHaveValue("lost answer")
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  await page.getByRole("button", { name: "Send" }).click()
  await expect(box).toHaveValue("")
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe(ids[0])
  expect(learnerEntries()).toHaveLength(1)
})

test("the same words from another page, and other words from this one, are new sends", async ({
  page,
  context,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [text("ok")], holdMs: 50 }))
  const sendFrom = async (p: typeof page, words: string) => {
    const ids: string[] = []
    await p.route("**/api/lessons/l1/say", async (route) => {
      ids.push(JSON.parse(route.request().postData()!).id)
      await route.continue()
    })
    const box = p.getByRole("textbox", { name: "Your message" })
    await box.fill(words)
    await p.getByRole("button", { name: "Send" }).click()
    await expect(box).toHaveValue("")
    await expect(p.getByRole("button", { name: "Send" })).toBeVisible({
      timeout: 10_000,
    })
    return ids
  }
  await page.goto(`${s.BASE}/lesson/l1`)
  const first = await sendFrom(page, "same words")
  const other = await sendFrom(page, "other words")
  const second = await context.newPage()
  await second.goto(`${s.BASE}/lesson/l1`)
  const again = await sendFrom(second, "same words")
  expect(new Set([first[0], other[0], again[0]]).size).toBe(3)
  expect(
    learnerEntries().map((e) => (JSON.parse(e.body) as { text: string }).text)
  ).toEqual(["same words", "other words", "same words"])
})

// D18: once a message is saved, the same words sent again from the same page
// are a new message (the learner answers "yes" twice).
test("the same words sent twice from one page are two messages", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(
    tutor({ pieces: [text("ok"), question("Clear?")], holdMs: 50 })
  )
  const ids: string[] = []
  await page.route("**/api/lessons/l1/say", async (route) => {
    ids.push(JSON.parse(route.request().postData()!).id)
    await route.continue()
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  for (let n = 1; n <= 2; n++) {
    s.fake().respondWith(
      tutor({ pieces: [text("ok"), question("Clear?")], holdMs: 50 })
    )
    await box.fill("yes")
    await page.getByRole("button", { name: "Send" }).click()
    await expect(box).toHaveValue("")
    await expect(page.locator("[data-entry=learner]")).toHaveCount(n)
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
      timeout: 10_000,
    })
  }
  expect(ids).toHaveLength(2)
  expect(ids[0]).not.toBe(ids[1])
  expect(
    learnerEntries().map((e) => (JSON.parse(e.body) as { text: string }).text)
  ).toEqual(["yes", "yes"])
  // Each message got its own turn: two answers.
  await expect(page.locator("[data-entry=text]")).toHaveCount(2)
})

// D63: from 360 px the usage-limit line has the ChatGPT mark, on one line.
test("the usage-limit line has the ChatGPT mark at 360 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(
    tutor({
      pieces: [text("kept"), text("lost")],
      failAfter: { pieces: 1, code: LIMIT },
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  await page.getByRole("textbox", { name: "Your message" }).fill("go")
  await page.getByRole("button", { name: "Send" }).click()
  const line = page.locator("[data-slot=lesson-box] > div:last-child")
  await expect(line).toContainText("Usage limit reached")
  await expect(line.locator("[data-slot=usage-mark]")).toBeVisible()
  expect((await line.boundingBox())!.height).toBeLessThanOrEqual(18)
})

// D21, wireframes B "Coming back": a lesson opened again rests at the tutor's
// last question, also when the answer above it is taller than the window.
test("a lesson opened again rests at the tutor's last question @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 })
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const long = Array.from(
    { length: 30 },
    (_, i) => `line ${i} of a long answer.`
  ).join("\n\n")
  s.fake().respondWith(
    tutor({ pieces: [text(long), question("Which line?")], holdMs: 50 })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  await page.getByRole("textbox", { name: "Your message" }).fill("start")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.locator("[data-entry=question]")).toHaveCount(1)
  await page.reload()
  const seen = () =>
    page.evaluate(() => {
      const a = document.querySelector("[data-slot=lesson-entries]")!
      const q = document.querySelector('[data-entry="question"]')!
      const r = q.getBoundingClientRect()
      const w = a.getBoundingClientRect()
      return {
        tall: a.scrollHeight > a.clientHeight * 2,
        inside: r.top >= w.top - 1 && r.bottom <= w.bottom + 1,
      }
    })
  await expect.poll(async () => (await seen()).tall).toBe(true)
  await expect.poll(async () => (await seen()).inside).toBe(true)
})

// D16: a stream that is lost is opened again by the page itself, from the last
// entry it holds. The 502 is made with `page.route` and the waits with
// `page.clock`, so nothing here waits for 3 s or 25 s.
test("a lost stream is opened again every 3 s from the last entry, and what was said meanwhile shows once", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(
    tutor({ pieces: [text("first reply"), question("q1?")], holdMs: 50 })
  )
  await page.clock.install()
  const opened: { after: string | null; answered: number }[] = []
  let down = false
  await page.route("**/api/lessons/l1/events**", async (route) => {
    const url = new URL(route.request().url())
    opened.push({
      after: url.searchParams.get("after"),
      answered: down ? 502 : 200,
    })
    if (down) await route.fulfill({ status: 502, body: "bad gateway" })
    else await route.continue()
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("hello")
  await page.getByRole("button", { name: "Send" }).click()
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  const lastId = (s.rows().entry.at(-1) as { id: number }).id
  const unreachable = page.getByText("Can’t reach Plato")
  await expect(unreachable).toHaveCount(0)

  // The stream goes quiet and the address answers 502.
  down = true
  await box.fill("kept while down")
  await page.clock.runFor(26_000)
  await expect(unreachable).toBeVisible()
  // While it is down the lesson goes on.
  s.fake().respondWith(
    tutor({ pieces: [text("second reply"), question("q2?")], holdMs: 50 })
  )
  expect(
    (
      await s.post("/api/lessons/l1/say", {
        id: "m-late-0001",
        text: "while down",
      })
    ).status
  ).toBe(200)
  await expect.poll(() => s.rows().entry.length, { timeout: 10_000 }).toBe(6)
  const tries = opened.length
  await page.clock.runFor(3_000)
  await expect.poll(() => opened.length).toBe(tries + 1)
  await page.clock.runFor(3_000)
  await expect.poll(() => opened.length).toBe(tries + 2)
  await expect(unreachable).toBeVisible()
  await expect(box).toHaveValue("kept while down")
  await expect(entries).toHaveCount(3)

  // The address answers again: the next try, 3 s later, gets the rest.
  down = false
  await page.clock.runFor(3_000)
  await expect(entries).toHaveCount(6)
  await expect(unreachable).toHaveCount(0)
  await expect(box).toHaveValue("kept while down")
  expect(opened.slice(-3).map((o) => [o.after, o.answered])).toEqual([
    [String(lastId), 502],
    [String(lastId), 502],
    [String(lastId), 200],
  ])
  expect(opened.filter((o) => o.after === String(lastId))).toHaveLength(3)
  // Each piece once.
  await expect(entries.filter({ hasText: "second reply" })).toHaveCount(1)
  await expect(entries.filter({ hasText: "while down" })).toHaveCount(1)
})

// D18: a page that is not a secure context has no `crypto.randomUUID`; its id
// is then made from random bytes and still passes the server's rule.
test("a page without crypto.randomUUID sends an id the server accepts", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [question("Why?")], holdMs: 50 }))
  await page.addInitScript(() => {
    Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined })
  })
  const ids: string[] = []
  await page.route("**/api/lessons/l1/say", async (route) => {
    ids.push(JSON.parse(route.request().postData()!).id)
    await route.continue()
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe("undefined")
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("no uuid here")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(box).toHaveValue("")
  expect(ids).toHaveLength(1)
  expect(ids[0]).toMatch(/^m-[0-9a-f]{32}$/)
  expect(ids[0]).toMatch(/^[\w-]{8,64}$/)
  expect(
    (s.rows().entry as { who: string; client_id: string }[]).filter(
      (e) => e.who === "learner"
    )
  ).toMatchObject([{ client_id: ids[0] }])
})

// D19: the tutor's Markdown draws no script, frame, image, link or request to
// another host, whatever it holds.
test("a piece full of HTML, links, images and formulas draws none of them and asks no other host", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const payload = [
    "words kept: ALPHA",
    "<script>window.__x = 1</script>",
    '<iframe src="https://other.test/frame"></iframe>',
    '<img src="https://other.test/raw.png" onerror="window.__x = 2">',
    "[click me](javascript:window.__x=3)",
    "[data link](data:text/html,<b>x</b>)",
    "![alt](https://other.test/md.png)",
    "![ref][1]",
    "<https://other.test/auto>",
    "```html\n<img src=https://other.test/code.png>\n```",
    "$$\\href{javascript:window.__x=4}{formula}$$",
    "$$\\url{https://other.test/url}$$",
    "$$\\includegraphics{https://other.test/tex.png}$$",
    "",
    "[1]: https://other.test/ref.png",
  ].join("\n\n")
  s.fake().respondWith(tutor({ pieces: [text(payload), question("Done?")] }))
  const other: string[] = []
  const own: string[] = []
  await page.route(/other\.test/, async (route) => {
    other.push(route.request().url())
    await route.abort()
  })
  page.on("request", (r) => {
    if (r.url().startsWith(s.BASE)) own.push(r.url())
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("go")
  await page.getByRole("button", { name: "Send" }).click()
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  await expect(entries.nth(1)).toContainText("ALPHA")
  const body = entries.nth(1)
  // Nothing drawn that could run, load or lead away.
  for (const sel of [
    "script",
    "iframe",
    "img",
    "a",
    "object",
    "embed",
    "svg image",
  ])
    await expect(body.locator(sel), sel).toHaveCount(0)
  expect(
    await page.evaluate(() => (window as { __x?: number }).__x)
  ).toBeUndefined()
  await page.waitForTimeout(500)
  expect(other).toEqual([])
  // The scan can see: this page asked its own host, and a request to the
  // other host from the same page is caught.
  expect(own.length).toBeGreaterThan(0)
  await page.evaluate(() => {
    const i = new Image()
    i.src = "https://other.test/control.png"
  })
  await expect.poll(() => other).toEqual(["https://other.test/control.png"])
  await expect(entries.nth(1)).not.toHaveCount(0)
})

// D21: the page follows a long answer but keeps the learner's last message at
// the top; scrolling up stops it until the next message. In a real browser,
// on a phone-sized window too.
test("a long answer is followed from the learner's message, and scrolling up stops it until the next message @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 560 })
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const long = (word: string) =>
    Array.from(
      { length: 14 },
      (_, i) => `${word} line ${i} of a long answer.`
    ).join("\n\n")
  await page.goto(`${s.BASE}/lesson/l1`)
  const area = page.locator("[data-slot=lesson-entries]")
  const box = page.getByRole("textbox", { name: "Your message" })
  const send = async (words: string) => {
    await box.fill(words)
    await page.getByRole("button", { name: "Send" }).click()
  }
  // The learner's last message, as far from the top of the scrolling area as it is.
  const gap = () =>
    page.evaluate(() => {
      const a = document.querySelector("[data-slot=lesson-entries]")!
      const mine = a.querySelectorAll('[data-entry="learner"]')
      const m = mine[mine.length - 1] as HTMLElement
      return Math.round(
        m.getBoundingClientRect().top - a.getBoundingClientRect().top
      )
    })
  const top = () => area.evaluate((e) => Math.round(e.scrollTop))
  const height = () => area.evaluate((e) => e.scrollHeight)

  s.fake().respondWith(tutor({ pieces: [text(long("first"))], holdMs: 50 }))
  await send("first message")
  await expect(page.locator("[data-entry]")).toHaveCount(2)
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })

  // The second answer comes in three pieces, a second apart.
  s.fake().respondWith(
    tutor({
      pieces: [text(long("second")), text(long("third")), question("Why?")],
      holdMs: 1_000,
    })
  )
  await send("second message")
  // With two pieces in, the answer is longer than the window and the message
  // is at the top, not scrolled past.
  await expect(page.locator("[data-entry]")).toHaveCount(5, { timeout: 15_000 })
  expect(await height()).toBeGreaterThan(560 * 2)
  expect(Math.abs(await gap())).toBeLessThanOrEqual(24)
  expect(await top()).toBeGreaterThan(0)
  // The learner scrolls up, and the writing goes on without moving the page.
  await area.evaluate((e) => {
    e.scrollTop = 0
  })
  await expect.poll(top).toBe(0)
  const before = await height()
  await expect(page.locator("[data-entry]")).toHaveCount(6, { timeout: 15_000 })
  expect(await height()).toBeGreaterThan(before)
  expect(await top()).toBe(0)
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })

  // Their next message brings the page back to following.
  s.fake().respondWith(tutor({ pieces: [text(long("fourth"))], holdMs: 50 }))
  await send("third message")
  await expect(page.locator("[data-entry]")).toHaveCount(8)
  expect(Math.abs(await gap())).toBeLessThanOrEqual(24)
  expect(await top()).toBeGreaterThan(0)
})

// D22: Enter that picks a word of an input method does not send; Enter on
// words already in the box does. Chromium's own input-method commands make the
// composition.
test("Enter that ends a pinyin composition does not send, the next Enter does", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [question("为什么?")], holdMs: 50 }))
  const sent: string[] = []
  await page.route("**/api/lessons/l1/say", async (route) => {
    sent.push(JSON.parse(route.request().postData()!).text)
    await route.continue()
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.focus()
  const cdp = await page.context().newCDPSession(page)
  const keys = await page.evaluate(() => {
    const seen: { composing: boolean; code: number }[] = []
    document.addEventListener(
      "keydown",
      (e) => seen.push({ composing: e.isComposing, code: e.keyCode }),
      true
    )
    ;(window as unknown as { __keys: typeof seen }).__keys = seen
    return seen.length
  })
  expect(keys).toBe(0)
  await cdp.send("Input.imeSetComposition", {
    text: "nihao",
    selectionStart: 5,
    selectionEnd: 5,
  })
  // Enter while the composition is open.
  await cdp.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  })
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  })
  // The browser itself calls that key part of the composition.
  expect(
    await page.evaluate(
      () => (window as unknown as { __keys: { composing: boolean }[] }).__keys
    )
  ).toEqual([expect.objectContaining({ composing: true })])
  await page.waitForTimeout(300)
  expect(sent).toEqual([])
  // The word is put in the box; Enter on it then sends.
  await cdp.send("Input.insertText", { text: "你好" })
  await expect(box).toHaveValue("你好")
  await box.press("Enter")
  await expect(box).toHaveValue("")
  expect(sent).toEqual(["你好"])
})

// D22: on a phone the return key makes a new line and only Send sends.
test("on a phone Enter makes a new line and only Send sends", async ({
  browser,
}) => {
  await s.start()
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  })
  const page = await context.newPage()
  try {
    await s.connect(page)
    await s.seed(s.lessonSeed())
    s.fake().respondWith(tutor({ pieces: [question("Why?")], holdMs: 50 }))
    await page.goto(`${s.BASE}/lesson/l1`)
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(
      true
    )
    const box = page.getByRole("textbox", { name: "Your message" })
    await box.fill("one")
    await box.press("Enter")
    await box.pressSequentially("two")
    await expect(box).toHaveValue("one\ntwo")
    await expect(page.locator("[data-entry]")).toHaveCount(0)
    await page.getByRole("button", { name: "Send" }).click()
    await expect(box).toHaveValue("")
    await expect(page.locator("[data-entry]").first()).toContainText("one")
  } finally {
    await context.close()
  }
})

// D23: two pages of one lesson ask the server the same things, and the server
// answers each as it would the first.
test("Try again pressed on both pages at once starts one call", async ({
  page,
  context,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const other = await context.newPage()
  s.fake().respondWith(
    tutor({
      pieces: [text("kept"), text("lost")],
      failAfter: { pieces: 1, code: "something_else" },
    })
  )
  for (const p of [page, other]) await p.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("go")
  await page.getByRole("button", { name: "Send" }).click()
  const again = (p: typeof page) => p.getByRole("button", { name: "Try again" })
  await expect(again(page)).toBeVisible()
  await expect(again(other)).toBeVisible()
  expect(s.calls()).toBe(1)
  s.fake().respondWith(
    tutor({ pieces: [text("fine now"), question("Why?")], holdMs: 300 })
  )
  // Both press in the same moment, each naming the failed call.
  await Promise.all(
    [page, other].map((p) =>
      again(p).evaluate((b) => (b as HTMLButtonElement).click())
    )
  )
  const fine = (p: typeof page) =>
    p.locator("[data-entry]").filter({ hasText: "fine now" })
  await expect(fine(page)).toHaveCount(1)
  await expect(fine(other)).toHaveCount(1)
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  await sleep(500)
  expect(s.calls()).toBe(2)
})

test("a message sent from a page that has not heard the tutor is writing is refused and stays in its box", async ({
  page,
  context,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const other = await context.newPage()
  // The second page's stream never answers: it has not lost it, and it does
  // not hear that the tutor is writing, so it believes the tutor is idle.
  await other.route("**/api/lessons/l1/events**", () => {})
  const statuses: number[] = []
  other.on("response", (r) => {
    if (r.url().endsWith("/say")) statuses.push(r.status())
  })
  s.fake().respondWith(
    tutor({ pieces: [text("slowly"), question("Why?")], holdMs: 1_500 })
  )
  for (const p of [page, other]) await p.goto(`${s.BASE}/lesson/l1`)
  await page
    .getByRole("textbox", { name: "Your message" })
    .fill("from the first")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
  other.setDefaultTimeout(8_000)
  const box = other.getByRole("textbox", { name: "Your message" })
  await box.fill("from the second")
  await other.getByRole("button", { name: "Send" }).click()
  await expect.poll(() => statuses).toEqual([409])
  await expect(box).toHaveValue("from the second")
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  const learner = (s.rows().entry as { who: string; body: string }[]).filter(
    (e) => e.who === "learner"
  )
  expect(learner.map((e) => JSON.parse(e.body).text)).toEqual([
    "from the first",
  ])
})

// D18: what is typed and not sent is kept on this device for this lesson; what
// was sent is gone from it.
test("an unsent draft is still there after a reload, and a sent one is not", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [question("Why?")], holdMs: 50 }))
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("not sent yet")
  await page.reload()
  await expect(box).toHaveValue("not sent yet")
  // A send that fails keeps the words too.
  let fail = true
  await page.route("**/api/lessons/l1/say", (route) =>
    fail ? route.abort() : route.continue()
  )
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
  await expect(box).toHaveValue("not sent yet")
  await page.reload()
  await expect(box).toHaveValue("not sent yet")
  // Sent, it goes from the box and does not come back.
  fail = false
  await page.getByRole("button", { name: "Send" }).click()
  await expect(box).toHaveValue("")
  await expect(page.locator("[data-entry]").first()).toContainText(
    "not sent yet"
  )
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  await page.reload()
  await expect(box).toHaveValue("")
})

// SC-002: code and formulas are drawn, a formula with a mistake shows its
// source, money is money, nothing is wider than 320 px, and the box does not
// make a phone zoom (its text is 16 px).
test("code, formulas, a formula with a mistake and money are drawn, at 320 px, with a 16 px box @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const piece = [
    "Money is money: it costs $5 and then $6, and $5 is not a formula.",
    "Inline code: `kubectl get pods`.",
    "```yaml\napiVersion: networking.istio.io/v1\nkind: VirtualService\nmetadata:\n  name: a-rather-long-name-that-does-not-fit-in-three-hundred-and-twenty-pixels\n```",
    "A formula: $$x^2 + y^2 = z^2$$",
    "A formula with a mistake: $$\\frac{1}{$$",
  ].join("\n\n")
  s.fake().respondWith(tutor({ pieces: [text(piece), question("Clear?")] }))
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await expect
    .poll(() => box.evaluate((e) => getComputedStyle(e).fontSize))
    .toBe("16px")
  await box.fill("go")
  await page.getByRole("button", { name: "Send" }).click()
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  const body = entries.nth(1)
  await expect(body).toContainText("it costs $5 and then $6, and $5 is not")
  await expect(
    body.locator("code").filter({ hasText: "kubectl get pods" })
  ).toHaveCount(1)
  await expect(body.locator("pre")).toContainText("kind: VirtualService")
  // One formula is drawn by KaTeX, the one with the mistake stays as its source.
  await expect(body.locator(".katex")).toHaveCount(1)
  await expect(body).toContainText("\\frac{1}{")
  // Nothing makes the page wider than the window.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true)
  expect(
    await page.evaluate(() => {
      const a = document.querySelector("[data-slot=lesson-entries]")!
      return a.scrollWidth <= a.clientWidth
    })
  ).toBe(true)
})

// Wireframes H: a 1 px line along the top of the bottom bar, across the whole
// window and in the header's colour, with 16 px above the box and below the
// line under it (the maintainer's pick).
for (const colorScheme of ["light", "dark"] as const)
  test.describe(`the bottom bar's line, ${colorScheme}`, () => {
    test.use({ colorScheme })

    test("runs across the window with 16 px each side of the box, at every width @phone", async ({
      page,
      isMobile,
    }) => {
      await s.start()
      await s.connect(page)
      await s.seed(s.lessonSeed())
      await page.goto(`${s.BASE}/lesson/l1`)
      await expect(
        page.getByRole("textbox", { name: "Your message" })
      ).toBeVisible()
      for (const width of isMobile ? [390, 320] : [1280]) {
        await page.setViewportSize({ width, height: 700 })
        const m = await page.evaluate(() => {
          const bar = document.querySelector("[data-slot=lesson-bar]")!
          const box = document.querySelector("[data-slot=lesson-box]")!
          const head = document.querySelector("header")!
          const b = bar.getBoundingClientRect()
          const x = box.getBoundingClientRect()
          const cb = getComputedStyle(bar)
          const ch = getComputedStyle(head)
          return {
            left: b.left,
            width: b.width,
            line: cb.borderTopWidth,
            style: cb.borderTopStyle,
            colour: cb.borderTopColor,
            headColour: ch.borderBottomColor,
            page: getComputedStyle(document.body).backgroundColor,
            // The page's ground as drawn, 0 (black) to 255 (white).
            ground: (() => {
              const c = document.createElement("canvas").getContext("2d")!
              c.fillStyle = getComputedStyle(document.body).backgroundColor
              c.fillRect(0, 0, 1, 1)
              return c.getImageData(0, 0, 1, 1).data[1]
            })(),
            above: Math.round(x.top - b.top),
            below: Math.round(b.bottom - x.bottom),
          }
        })
        // The scheme took: a light page in light, a dark one in dark.
        if (colorScheme === "light") expect(m.ground).toBeGreaterThan(200)
        else expect(m.ground).toBeLessThan(60)
        expect(m.left, `${width}`).toBe(0)
        expect(m.width, `${width}`).toBe(width)
        expect(m.line, `${width}`).toBe("1px")
        expect(m.style, `${width}`).toBe("solid")
        expect(m.colour, `${width}`).toBe(m.headColour)
        expect(m.colour, `${width}`).not.toBe(m.page)
        // 1 px line, then 16 px to the box; 16 px under the line below it.
        expect(m.above, `${width}`).toBe(17)
        expect(m.below, `${width}`).toBe(16)
      }
    })
  })

// SC-004: a lesson open on two pages shows what is sent from either one.
test("two pages open on one lesson: what one sends and the tutor answers shows once on the other", async ({
  page,
  context,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const other = await context.newPage()
  s.fake().respondWith(
    tutor({ pieces: [text("reply one"), question("Next?")], holdMs: 100 })
  )
  for (const p of [page, other]) await p.goto(`${s.BASE}/lesson/l1`)
  const box = (p: typeof page) =>
    p.getByRole("textbox", { name: "Your message" })
  await box(page).fill("from the first page")
  await page.getByRole("button", { name: "Send" }).click()
  for (const p of [page, other]) {
    await expect(p.getByText("Next?")).toBeVisible()
    await expect(
      p.locator("[data-entry]").filter({ hasText: "from the first page" })
    ).toHaveCount(1)
    await expect(
      p.locator("[data-entry]").filter({ hasText: "reply one" })
    ).toHaveCount(1)
  }
  // And the other way round.
  s.fake().respondWith(tutor({ pieces: [question("Again?")], holdMs: 100 }))
  await box(other).fill("from the second page")
  await other.getByRole("button", { name: "Send" }).click()
  for (const p of [page, other]) {
    await expect(p.getByText("Again?")).toBeVisible()
    await expect(
      p.locator("[data-entry]").filter({ hasText: "from the second page" })
    ).toHaveCount(1)
  }
  expect(s.calls()).toBe(2)
})

// SC-002: whatever the tutor sends, the learner's words stay as they were,
// also after a reload.
test("a script that edits and deletes the learner's words changes nothing on the page, live or after a reload", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(
    tutor({
      pieces: [
        { type: "edit", entry: 1, text: "changed by the tutor" },
        { type: "delete", entry: 1 },
        question("ok?"),
      ],
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  await page.getByRole("textbox", { name: "Your message" }).fill("my own words")
  await page.getByRole("button", { name: "Send" }).click()
  const mine = page.locator("[data-entry]").filter({ hasText: "my own words" })
  await expect(page.getByText("ok?")).toBeVisible()
  await expect(mine).toHaveCount(1)
  await expect(page.getByText("changed by the tutor")).toHaveCount(0)
  await page.reload()
  await expect(page.getByText("ok?")).toBeVisible()
  await expect(mine).toHaveCount(1)
  await expect(page.getByText("changed by the tutor")).toHaveCount(0)
  const rows = s.rows().entry as { who: string; body: string }[]
  expect(
    rows.filter((r) => r.who === "learner").map((r) => JSON.parse(r.body).text)
  ).toContain("my own words")
  expect(JSON.stringify(rows)).not.toContain("changed by the tutor")
})

// D169: the area gets shorter, as when the phone app's keyboard comes up. At
// rest it keeps its bottom edge, so the tutor's last question stays in view;
// while the tutor writes and the page follows, it stays where D21 puts it.
test("a shorter window keeps the last question at the bottom, and D21's place while the tutor writes @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 })
  await s.start()
  await s.connect(page)
  const long = (word: string) =>
    Array.from(
      { length: 10 },
      (_, i) => `${word} line ${i} of a long answer.`
    ).join("\n\n")
  await s.seed(
    s.lessonSeed({
      entries: [
        { who: "tutor", text: long("earlier") },
        { who: "learner", text: "a question of mine" },
        { who: "tutor", text: long("later") },
        { who: "tutor", kind: "question", text: "The last question?" },
      ],
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const area = page.locator("[data-slot=lesson-entries]")
  const last = page.locator('[data-entry="question"]').last()
  await expect(last).toBeVisible()
  // How far the question's bottom is above the area's bottom.
  const under = () =>
    page.evaluate(() => {
      const a = document.querySelector("[data-slot=lesson-entries]")!
      const q = [...a.querySelectorAll('[data-entry="question"]')].pop()!
      return Math.round(
        a.getBoundingClientRect().bottom - q.getBoundingClientRect().bottom
      )
    })
  const top = () => area.evaluate((e) => Math.round(e.scrollTop))
  const rest = await under()
  expect(rest).toBeGreaterThanOrEqual(0)
  expect(rest).toBeLessThan(100)
  const before = await top()
  expect(before).toBeGreaterThan(0)
  await page.setViewportSize({ width: 360, height: 420 })
  await expect.poll(top).toBeGreaterThan(before)
  await expect.poll(under).toBe(rest)
  // Shorter again from there, as when the emoji keyboard replaces the
  // letters: measured from 420, not from the first height.
  await page.setViewportSize({ width: 360, height: 340 })
  await expect.poll(under).toBe(rest)
  // Back to the full height, and the learner's scroll is not counted: the
  // next answer is still followed (D21).
  await page.setViewportSize({ width: 360, height: 760 })

  // While the tutor writes a long answer, the page holds the learner's
  // message at its top (D21); a shorter window leaves it there.
  s.fake().respondWith(
    tutor({
      pieces: [text(long("next")), text(long("more")), question("Why?")],
      holdMs: 1_500,
    })
  )
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("my answer")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
  await expect(page.locator("[data-entry]")).toHaveCount(7, { timeout: 15_000 })
  const gap = () =>
    page.evaluate(() => {
      const a = document.querySelector("[data-slot=lesson-entries]")!
      const mine = a.querySelectorAll('[data-entry="learner"]')
      const m = mine[mine.length - 1] as HTMLElement
      return Math.round(
        m.getBoundingClientRect().top - a.getBoundingClientRect().top
      )
    })
  expect(Math.abs(await gap())).toBeLessThanOrEqual(24)
  await page.setViewportSize({ width: 360, height: 420 })
  await sleep(300)
  expect(Math.abs(await gap())).toBeLessThanOrEqual(24)
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
})
