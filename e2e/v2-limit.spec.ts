import { expect, test, type Page, type Request } from "@playwright/test"

import { question, text, tutor, serveV2 } from "./v2-harness"

// v2 T005: the page's signs, leaving, and the end of a lesson, through the
// built server and a real browser (plan: Time and the limit, How a lesson
// ends; D90 to D97). The numbers of the limit itself are in lib/tutor/limit.test.ts.

test.setTimeout(120_000)
const s = serveV2(9)
const MIN = 60_000

/** The requests to a lesson action that the page makes. */
const watch = (page: Page, action: string) => {
  const seen: Request[] = []
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith(`/api/lessons/l1/${action}`))
      seen.push(r)
  })
  return seen
}

// The tutor's question has a turn, as every one the tutor writes does; only the
// first question of a subject has none, and the page draws that one from the
// list (v2.1 D33).
const started = (extra: object = {}) =>
  s.lessonSeed({
    turns: [{ id: "t1", state: "done" }],
    entries: [
      { who: "learner", text: "hello" },
      { who: "tutor", kind: "question", text: "Ready?", turn: "t1" },
    ],
    ...extra,
  })

test("the page signs every 20 s while it is in view and the learner did something in the last 5 minutes @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(started())).status).toBe(200)
  await page.clock.install()
  const here = watch(page, "here")
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("Ready?")).toBeVisible()
  await page.clock.runFor(1)
  const first = here.length
  expect(first).toBeGreaterThanOrEqual(1)
  // Every 20 s while the learner is there.
  await page.clock.runFor(60 * 1000)
  expect(here.length - first).toBe(3)
  // Doing something keeps it going: a key every 4 minutes for 12 minutes.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("a")
    await page.clock.runFor(4 * MIN)
  }
  const afterKeys = here.length
  expect(afterKeys - first).toBeGreaterThan(30)
  // Five minutes with nothing done: the signs stop.
  await page.clock.runFor(6 * MIN)
  const stopped = here.length
  await page.clock.runFor(2 * MIN)
  expect(here.length).toBe(stopped)
  expect(stopped - afterKeys).toBeLessThanOrEqual(16)
  // A press brings them back.
  await page.keyboard.press("b")
  await page.clock.runFor(41 * 1000)
  expect(here.length).toBeGreaterThan(stopped)
})

test("a page that is not in view, and a scroll that Plato made, are not the learner @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const long = Array.from(
    { length: 40 },
    (_, i) => `Line ${i} of an answer`
  ).join("\n\n")
  expect((await s.seed(started())).status).toBe(200)
  await page.clock.install()
  const here = watch(page, "here")
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("Ready?")).toBeVisible()
  await page.clock.runFor(6 * MIN) // silent: no longer active
  const quiet = here.length
  // The tutor answers a message sent from another device and the page follows
  // its writing: that scroll is Plato's.
  s.fake().respondWith(
    tutor({ pieces: [text(long), question("Clear?")], holdMs: 50 })
  )
  await s.post("/api/lessons/l1/say", {
    id: "other-device-1",
    text: "from elsewhere",
  })
  await expect(page.getByText("Clear?")).toBeVisible()
  await page.clock.runFor(2 * MIN)
  expect(here.length).toBe(quiet)
  // The learner scrolls: they are there again.
  await page.mouse.move(100, 200)
  await page.mouse.wheel(0, -300)
  // The browser hands the wheel to the page on its next frame: in real time.
  await page.waitForTimeout(300)
  await page.clock.runFor(41 * 1000)
  expect(here.length).toBeGreaterThan(quiet)
  // Out of view: nothing is sent.
  const seen = here.length
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      get: () => "hidden",
      configurable: true,
    })
  })
  await page.keyboard.press("c")
  await page.clock.runFor(2 * MIN)
  expect(here.length).toBe(seen)
})

test("going to another page leaves the lesson; a reload does not @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(started())).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("Ready?")).toBeVisible()
  const leaves = watch(page, "leave")
  await page.reload()
  await expect(page.getByText("Ready?")).toBeVisible()
  await page.waitForTimeout(500)
  expect(leaves).toHaveLength(0)
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect.poll(() => leaves.length).toBeGreaterThanOrEqual(1)
})

test("a lesson with nothing said is taken away when the learner leaves, and starts again with its material @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect(
    (
      await s.seed(
        s.lessonSeed({
          started: false,
          material: "THE FACTS",
          title: "Proxies",
        })
      )
    ).status
  ).toBe(200)
  s.fake().respondWith(
    tutor({ pieces: [text("Let us begin."), question("Ready?")] }),
    tutor({ pieces: [text("Again."), question("Ready now?")] })
  )
  expect((await s.post("/api/lessons/l1/start")).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("Ready?")).toBeVisible()
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect.poll(() => s.rows().entry.length).toBe(0)
  expect(s.rows().lesson[0]).toMatchObject({
    started_at: null,
    ended_at: null,
    material: expect.stringContaining("THE FACTS"),
  })
  expect(s.rows().turn).toHaveLength(0)
  expect((await s.post("/api/lessons/l1/start")).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("Ready now?")).toBeVisible()
  const last = s.fake().requestsTo("/v1/responses").at(-1)!.body
  expect(JSON.stringify(last)).toContain("THE FACTS")
})

test("a lesson the tutor closed ends when the learner leaves, and its address shows no box; text not sent is gone @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(started({ closed: true }))).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("Ready?")).toBeVisible()
  await page
    .getByRole("textbox", { name: "Your message" })
    .fill("one more thing")
  // The draft is kept in the browser while the lesson is open.
  const drafts = () =>
    page.evaluate(
      () =>
        Object.keys(localStorage).filter(
          (k) => localStorage.getItem(k) === "one more thing"
        ).length
    )
  await expect.poll(drafts).toBe(1)
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect.poll(() => s.rows().lesson[0].ended_at).not.toBeNull()
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("This lesson has ended.")).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(
    0
  )
  // And it is gone once the lesson has ended.
  expect(await drafts()).toBe(0)
})

test("a locked phone: after 29 minutes the lesson goes on, after 31 it has ended, and the text not sent is still there, also after a reload, and cannot be sent @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(started())).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("my unsent thought")
  await page.waitForTimeout(300)
  // The page's last sign was a moment ago; the phone locks and nothing comes.
  await s.post("/api/test/clock", { ms: 29 * MIN })
  await s.post("/api/test/worker")
  expect(s.rows().lesson[0].ended_at).toBeNull()
  await s.post("/api/test/clock", { ms: 31 * MIN })
  await s.post("/api/test/worker")
  await expect(page.getByText("This lesson has ended.")).toBeVisible()
  await expect(box).toHaveValue("my unsent thought")
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled()
  await page.reload()
  await expect(page.getByText("This lesson has ended.")).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveValue(
    "my unsent thought"
  )
  // Nothing was sent to the tutor; the only call is the note of the ended lesson.
  expect(s.calls()).toBe(0)
  await expect.poll(() => s.afterCalls()).toBe(1)
})

test("two pages: the tutor closed the lesson and one page leaves; it ends on both @phone", async ({
  page,
  context,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(started({ closed: true }))).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const other = await context.newPage()
  other.setDefaultTimeout(15_000)
  await other.goto(`${s.BASE}/lesson/l1`)
  await expect(other.getByText("Ready?")).toBeVisible()
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect(other.getByText("This lesson has ended.")).toBeVisible()
})
