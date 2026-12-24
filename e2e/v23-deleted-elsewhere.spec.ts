import { randomUUID } from "node:crypto"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"

import { STORAGE_STATE } from "./auth"
import { question, serveV2, sleep, text, tutor } from "./v2-harness"

// v2.3 T003: a subject deleted while it is open on another page or device
// (spec Edge Cases, SC-004; plan: Other pages and devices; decisions D40 to
// D50). The lessons have UUID ids, as Plato makes them: the clean-up of drafts
// takes only keys of that shape (D48, D49).

test.setTimeout(120_000)
const s = serveV2(22)

const MESSAGE = "This subject was deleted on another device or tab."
const NOT_FOUND = "Session not found"
const FAILURE = "Your tutor couldn’t finish"

/** One subject with an ended first lesson and an open second, one in its first meeting, one other. */
function ids() {
  return {
    a: randomUUID(),
    a1: randomUUID(),
    a2: randomUUID(),
    b: randomUUID(),
    b1: randomUUID(),
    c: randomUUID(),
    c1: randomUUID(),
  }
}
type Ids = ReturnType<typeof ids>

function seedOf(i: Ids, a2: object = {}) {
  return {
    reset: true,
    seed: {
      subjects: [
        {
          id: i.a,
          name: "Istio",
          points: [{ id: "p1", text: "Proxies" }],
          lessons: [
            { id: i.a1, number: 1, ended: true, note: "A note" },
            { id: i.a2, number: 2, started: true, ...a2 },
          ],
        },
        {
          id: i.b,
          name: null,
          lessons: [{ id: i.b1, number: 1, agreed: false, started: true }],
        },
        {
          id: i.c,
          name: "Sourdough",
          points: [{ id: "q1", text: "Starters" }],
          lessons: [{ id: i.c1, number: 1, started: true }],
        },
      ],
    },
  }
}

async function ready(page: Page, i: Ids, a2: object = {}) {
  await s.start()
  await s.connect(page)
  // The plan's one-time notice, seen: it would cover the page.
  s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = 1")
  expect((await s.seed(seedOf(i, a2))).status).toBe(200)
}

/** The delete, through T001's route. */
async function deleteSubject(id: string) {
  const res = await s.post(`/api/subjects/${id}/delete`)
  expect(res.status).toBe(200)
}

/**
 * The subject deleted with no page woken: T001's delete statement and its
 * cascade, without the wake-up or the clean-up (D49). Nothing of it is left.
 */
function deleteQuietly(subjectId: string) {
  s.deleteSubjectRow(subjectId)
  const r = s.rows()
  expect(r.subject.filter((x) => x.id === subjectId)).toEqual([])
  expect(r.lesson.filter((x) => x.subject_id === subjectId)).toEqual([])
  expect(r.point.filter((x) => x.subject_id === subjectId)).toEqual([])
}

type Frame = { t: string; v: boolean; u: string }

/**
 * Records, on every animation frame and DOM change, the page's text and
 * whether it is visible: the text it lays out (text nodes outside scripts and display:none ancestors; not `innerText`, which also drops hidden text), and the computed
 * `visibility` of <html> and <body> (D49). Frames go to the test as they are
 * seen, so a document the page leaves keeps its frames.
 */
async function record(page: Page): Promise<Frame[]> {
  const frames: Frame[] = []
  await page.exposeBinding("__frame", (_src, f: Frame) => void frames.push(f))
  await page.addInitScript(() => {
    const send = (window as unknown as { __frame: (f: unknown) => void })
      .__frame
    let last = ""
    const rec = () => {
      const b = document.body
      if (!b) return
      const v =
        getComputedStyle(document.documentElement).visibility === "visible" &&
        getComputedStyle(b).visibility === "visible"
      // The text the page lays out: not its scripts (the data React draws
      // from) and nothing under a display:none ancestor, such as the 404's
      // <div hidden>. `checkVisibility()` leaves `visibility` to `v` below.
      let t = ""
      const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) {
        const el = walk.currentNode.parentElement
        if (el && el.tagName !== "SCRIPT" && el.checkVisibility())
          t += walk.currentNode.nodeValue
      }
      const key = `${v}${t}`
      if (key === last) return
      last = key
      void send({ t, v, u: location.pathname })
    }
    new MutationObserver(rec).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    const loop = () => {
      rec()
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  return frames
}
const shown = (frames: Frame[], words: string) =>
  frames.filter((f) => f.v && f.t.includes(words))

/** Every key of both storages that names the lesson's draft or last send. */
const draftKeys = (page: Page, lessonId: string) =>
  page.evaluate((id) => {
    const out: string[] = []
    for (const st of [localStorage, sessionStorage])
      for (let k = 0; k < st.length; k++) {
        const key = st.key(k)!
        if (key.startsWith(`plato.v2.draft.${id}`)) out.push(key)
      }
    return out
  }, lessonId)

async function onTodayWithMessage(page: Page) {
  await expect(page).toHaveURL(`${s.BASE}/`, { timeout: 5_000 })
  await expect(page.getByText(MESSAGE)).toBeVisible({ timeout: 5_000 })
}

/**
 * Opens a lesson and waits for the answer to its first `here`, so a delete
 * made after this is learned of by the path under test and not by that `here`.
 */
async function openLesson(page: Page, id: string) {
  const here = page.waitForResponse((r) => r.url().endsWith(`/${id}/here`))
  await page.goto(`${s.BASE}/lesson/${id}`)
  await here
}

/**
 * Holds the page's way to Today (the document or the data of `/`, not a
 * prefetch) until `release`, so the test can look at the lesson page as it
 * leaves: `reached` resolves when the page asks for Today.
 */
async function holdToday(page: Page) {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  let asked!: () => void
  const reached = new Promise<void>((r) => (asked = r))
  await page.route(
    (u) => u.pathname === "/",
    async (route) => {
      if (route.request().headers()["next-router-prefetch"])
        return route.continue()
      asked()
      await held
      await route.continue().catch(() => {})
    }
  )
  return { reached, release }
}

/** The page gets no stream, so only the request under test can tell it (D49). */
const noStream = (page: Page) => page.route("**/events?**", (r) => r.abort())

const today = (page: Page) => page.locator("h1", { hasText: "Today" })

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })

test("a send on a lesson that is not the subject's first goes to Today with the message, and its text is gone @phone", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await openLesson(page, i.a2)
  // The open stream stays; a new one (after the failed send) cannot answer
  // `deleted`, so only the send's own answer can tell the page.
  await noStream(page)
  await box(page).fill("text not sent")
  expect(await draftKeys(page, i.a2)).toEqual([`plato.v2.draft.${i.a2}`])
  deleteQuietly(i.a)
  const hold = await holdToday(page)
  await page.getByRole("button", { name: "Send" }).click()
  // At once, from the send's own answer: not from the next sign of presence,
  // 20 s later.
  await Promise.race([
    hold.reached,
    sleep(5_000).then(() => {
      throw new Error("the send's answer did not take the page to Today")
    }),
  ])
  // As it leaves, before Today's own clean-up: no draft and no last send (D44).
  expect(page.url()).toBe(`${s.BASE}/lesson/${i.a2}`)
  expect(await draftKeys(page, i.a2)).toEqual([])
  hold.release()
  await onTodayWithMessage(page)
  expect(await draftKeys(page, i.a2)).toEqual([])
  // By replace: Back goes to the page before the lesson (connect's Settings
  // page), not to the lesson's address, which would come back to Today (D47).
  await page.goBack()
  await expect(page).toHaveURL(`${s.BASE}/settings/connections`)
})

test("a reload on a first meeting goes to Today with the message, and no frame shows the not-found page @phone", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  const rec = await record(page)
  await openLesson(page, i.b1)
  await box(page).fill("first words not sent")
  deleteQuietly(i.b)
  await page.reload()
  await onTodayWithMessage(page)
  expect(await draftKeys(page, i.b1)).toEqual([])
  // The recorder is alive: it saw the message (the positive control).
  expect(shown(rec, MESSAGE).length).toBeGreaterThan(0)
  expect(shown(rec, NOT_FOUND)).toEqual([])
})

test("a deleted lesson in a fresh tab, and an id that never existed, show v2.1's not-found page and no message", async ({
  page,
  browser,
}) => {
  const i = ids()
  await ready(page, i)
  await openLesson(page, i.a2)
  await expect(box(page)).toBeVisible()
  await deleteSubject(i.a)
  await onTodayWithMessage(page)

  const fresh = await browser.newContext({ storageState: STORAGE_STATE })
  for (const id of [i.a2, randomUUID()]) {
    const tab = await fresh.newPage()
    const rec = await record(tab)
    const res = await tab.goto(`${s.BASE}/lesson/${id}`)
    expect(res?.status()).toBe(404)
    await expect(tab.getByRole("heading", { name: NOT_FOUND })).toBeVisible()
    await expect(tab.getByText(MESSAGE)).toHaveCount(0)
    // The same recorder sees the not-found page when it is shown.
    expect(shown(rec, NOT_FOUND).length).toBeGreaterThan(0)
    await tab.close()
  }
  await fresh.close()
})

for (const where of [
  "a lesson that is not the subject's first",
  "a first meeting",
])
  test(`the tutor writing on ${where}: Today with the message within 5 s, never the failure line @phone`, async ({
    page,
  }) => {
    const i = ids()
    const first = where === "a first meeting"
    await ready(page, i)
    const rec = await record(page)
    const lessonId = first ? i.b1 : i.a2
    s.fake().respondWith(
      tutor({ pieces: [text("One piece."), question("Two?")], holdMs: 30_000 })
    )
    await openLesson(page, lessonId)
    await box(page).fill("go on")
    await page.getByRole("button", { name: "Send" }).click()
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
    await deleteSubject(first ? i.b : i.a)
    await onTodayWithMessage(page)
    expect(shown(rec, MESSAGE).length).toBeGreaterThan(0)
    expect(shown(rec, FAILURE)).toEqual([])
    expect(shown(rec, "Try again")).toEqual([])
  })

test("a stream opened after the delete answers deleted, and the page goes to Today", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  // The page's stream is cut, so it learns only when it opens a new one.
  await page.route("**/events?**", (r) => r.abort())
  await openLesson(page, i.a2)
  await expect(box(page)).toBeVisible()
  await deleteSubject(i.a)
  await page.unroute("**/events?**")
  // The page tries again every 3 s.
  await expect(page).toHaveURL(`${s.BASE}/`, { timeout: 8_000 })
  await expect(page.getByText(MESSAGE)).toBeVisible()
})

test("with no stream, the page's sign that the learner is there learns of it within 20 s", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await noStream(page)
  await page.clock.install()
  await openLesson(page, i.a2)
  await expect(box(page)).toBeVisible()
  await box(page).fill("x")
  deleteQuietly(i.a)
  await page.clock.fastForward(21_000)
  await onTodayWithMessage(page)
})

test("Stop and Try again pressed after the delete go to Today with the message", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i, {
    failure: "could_not_finish",
    turns: [{ id: "t1", state: "failed" }],
  })
  await openLesson(page, i.a2)
  const retry = page.getByRole("button", { name: "Try again" })
  await expect(retry).toBeVisible()
  deleteQuietly(i.a)
  await retry.click()
  await onTodayWithMessage(page)

  // Stop, on another subject's lesson while the tutor writes.
  s.fake().respondWith(
    tutor({ pieces: [text("One piece."), question("Two?")], holdMs: 30_000 })
  )
  await openLesson(page, i.c1)
  await box(page).fill("go on")
  await page.getByRole("button", { name: "Send" }).click()
  const stop = page.getByRole("button", { name: "Stop" })
  await expect(stop).toBeVisible()
  deleteQuietly(i.c)
  await stop.click()
  await onTodayWithMessage(page)
})

test("a bare 404 from the server keeps the text and the page", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await page.route("**/say", (r) =>
    r.fulfill({ status: 404, body: "Not Found" })
  )
  await openLesson(page, i.a2)
  await box(page).fill("kept")
  const said = page.waitForResponse((r) => r.url().endsWith("/say"))
  await page.getByRole("button", { name: "Send" }).click()
  expect((await said).status()).toBe(404)
  // Time to leave, had it taken the 404 for a deleted lesson (the send case leaves at once).
  await page.waitForTimeout(1_500)
  await expect(box(page)).toHaveValue("kept")
  await expect(page).toHaveURL(`${s.BASE}/lesson/${i.a2}`)
  expect(await draftKeys(page, i.a2)).toContain(`plato.v2.draft.${i.a2}`)
})

test("text still being typed as the page leaves is not written back", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await openLesson(page, i.a2)
  await box(page).fill("before")
  const hold = await holdToday(page)
  await deleteSubject(i.a)
  // The page has learned of it (through its stream) and is on its way to Today.
  await hold.reached
  expect(await draftKeys(page, i.a2)).toEqual([])
  await box(page).press("End")
  await page.keyboard.type("more keys", { delay: 20 })
  expect(await draftKeys(page, i.a2)).toEqual([])
  hold.release()
  await onTodayWithMessage(page)
  expect(await draftKeys(page, i.a2)).toEqual([])
})

test("the text sent before the delete is in no row and no file", async ({
  page,
}) => {
  const i = ids()
  const SENT = `Sent before"删除前 ${randomUUID().slice(0, 8)}`
  await ready(page, i)
  s.fake().respondWith(tutor({ pieces: [text("Noted."), question("More?")] }))
  await openLesson(page, i.a2)
  await box(page).fill(SENT)
  await page.getByRole("button", { name: "Send" }).click()
  await expect(box(page)).toHaveValue("")
  await expect(page.getByText("More?")).toBeVisible()
  const forms = [SENT, JSON.stringify(SENT).slice(1, -1)].map((f) =>
    Buffer.from(f, "utf8")
  )
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      if (n === "backups") return []
      return statSync(p).isDirectory() ? files(p) : [p]
    })
  const hits = () =>
    files(s.folder()).filter((f) => {
      const bytes = readFileSync(f)
      return forms.some((b) => bytes.includes(b))
    })
  // It is there before (the search works).
  expect(JSON.stringify(s.rows())).toContain(SENT.slice(-8))
  await deleteSubject(i.a)
  await onTodayWithMessage(page)
  await expect.poll(hits, { timeout: 10_000 }).toEqual([])
  expect(JSON.stringify(s.rows())).not.toContain(SENT.slice(-8))
})

test("a phone closed before the delete drops the subject's drafts on its next load, and keeps the rest", async ({
  page,
  browser,
}) => {
  const i = ids()
  await ready(page, i)
  await openLesson(page, i.a2)
  await box(page).fill("the deleted subject's text")
  await openLesson(page, i.c1)
  await box(page).fill("another subject's text")
  await page.goto(`${s.BASE}/lesson/new`)
  await box(page).fill("a new subject's text")
  const saved = await page.context().storageState()
  await page.close()

  await deleteSubject(i.a)
  // Opened on Today (the shell's layout) and on another lesson (the player's).
  for (const first of ["/", `/lesson/${i.c1}`]) {
    const later = await browser.newContext({ storageState: saved })
    const tab = await later.newPage()
    await tab.goto(`${s.BASE}${first}`)
    const keys = () =>
      tab.evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith("plato.v2.draft."))
      )
    await expect
      .poll(async () => (await keys()).sort(), {
        timeout: 5_000,
        message: first,
      })
      .toEqual([`plato.v2.draft.${i.c1}`, "plato.v2.draft.new"].sort())
    await later.close()
  }
})

/** Starts a subject on /lesson/new, then types text and does not send it. */
async function newSubjectWithDraft(page: Page) {
  s.fake().respondWith(
    tutor({ pieces: [question("Did it come up at work?")], name: "Rust" })
  )
  await box(page).fill("I want to learn Rust")
  // The button, not Enter, which starts a new line on a phone.
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page).toHaveURL(/\/lesson\/[0-9a-f-]{36}$/)
  await expect(page.getByText("Did it come up at work?")).toBeVisible()
  const id = page.url().split("/").at(-1)!
  await box(page).fill("unsent words")
  await expect.poll(() => draftKeys(page, id)).toContain(`plato.v2.draft.${id}`)
  return id
}

/** Back to Today, whose layout comes from the router's cache; its text is still there after the page has settled. */
async function backToTodayKeeps(page: Page, id: string) {
  // The refresh Today asks for once its stream is open: its effects have run.
  const settled = page.waitForResponse((r) =>
    r.url().endsWith("/api/subjects/events")
  )
  await page.goBack()
  await expect(today(page)).toBeVisible()
  await settled
  await page.waitForTimeout(1_000)
  expect(await draftKeys(page, id)).toContain(`plato.v2.draft.${id}`)
}

test("Back to Today keeps the unsent text of a lesson made since Today was drawn @phone", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await page.goto(`${s.BASE}/`)
  await page.getByRole("button", { name: "New subject" }).first().click()
  await expect(page).toHaveURL(`${s.BASE}/lesson/new`)
  await backToTodayKeeps(page, await newSubjectWithDraft(page))
})

test("Back to Today keeps the unsent text of a lesson made in another tab", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await page.goto(`${s.BASE}/`)
  await page.getByRole("button", { name: "Continue" }).first().click()
  await expect(page).toHaveURL(/\/lesson\/[0-9a-f-]{36}$/)
  const other = await page.context().newPage()
  await other.goto(`${s.BASE}/lesson/new`)
  const id = await newSubjectWithDraft(other)
  await backToTodayKeeps(page, id)
})

test("the message on Today shows once: not after a reload, another page or Back, and one at a time", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await openLesson(page, i.a2)
  await expect(box(page)).toBeVisible()
  await deleteSubject(i.a)
  await onTodayWithMessage(page)

  // A second message while the first still shows: one toast, the second (D47).
  await page.locator(`a[href="/settings"]:visible`).first().click()
  await expect(page).toHaveURL(/\/settings/)
  await page.evaluate(() =>
    sessionStorage.setItem("plato.v2.today-message", "A second message")
  )
  await expect(page.getByText(MESSAGE)).toBeVisible()
  await page.goBack()
  await expect(page.getByText("A second message")).toBeVisible()
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(1)

  // Two in a row: the second replaces the first.
  await openLesson(page, i.c1)
  await expect(box(page)).toBeVisible()
  await deleteSubject(i.c)
  await onTodayWithMessage(page)
  await expect(page.getByText(MESSAGE)).toHaveCount(1)

  expect(
    await page.evaluate(() => sessionStorage.getItem("plato.v2.today-message"))
  ).toBeNull()
  await page.reload()
  await expect(today(page)).toBeVisible()
  await expect(page.getByText(MESSAGE)).toHaveCount(0)
  await page.locator(`a[href="/settings"]:visible`).first().click()
  await expect(page).toHaveURL(/\/settings/)
  await page.goBack()
  await expect(today(page)).toBeVisible()
  await expect(page.getByText(MESSAGE)).toHaveCount(0)
})

test("a lesson reset in place opens as before in the tab that had it", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  await openLesson(page, i.c1)
  await expect(box(page)).toBeVisible()
  // Nothing said: leaving resets it in place, with the same id.
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect(page).toHaveURL(`${s.BASE}/`)
  await openLesson(page, i.c1)
  await expect(box(page)).toBeVisible()
  await expect(page.getByText(MESSAGE)).toHaveCount(0)
})

test("the unlock page renders no lesson id; Today's does (the control)", async ({
  page,
}) => {
  const i = ids()
  await ready(page, i)
  const unlock = await (await fetch(`${s.BASE}/unlock`)).text()
  expect(unlock).toContain("<html")
  const todayHtml = (await (await page.goto(`${s.BASE}/`))?.text()) ?? ""
  for (const id of [i.a1, i.a2, i.b1, i.c1]) expect(unlock).not.toContain(id)
  expect(todayHtml).toContain(i.a2)
})

test("ten reloads after ten deletes: each goes to Today with the message, and no frame shows the not-found page", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = 1")
  const rec = await record(page)
  for (let k = 0; k < 10; k++) {
    const i = ids()
    expect((await s.seed(seedOf(i))).status).toBe(200)
    await openLesson(page, i.a2)
    await expect(box(page)).toBeVisible()
    deleteQuietly(i.a)
    await page.reload()
    await onTodayWithMessage(page)
    expect(shown(rec, NOT_FOUND), `run ${k + 1}`).toEqual([])
  }
})
