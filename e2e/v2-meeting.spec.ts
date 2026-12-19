import { existsSync } from "node:fs"
import { join } from "node:path"

import { expect, test } from "@playwright/test"

import { question, text, tutor, serveV2 } from "./v2-harness"

// v2 T004: the first meeting through the built server, the scripted tutor and
// a real browser (plan: The meeting and the outline; SC-001; D68 to D76).

test.setTimeout(120_000)
const s = serveV2(8)

const outline = (points: string[], left = "installing it", minutes = 15) => ({
  type: "outline",
  points,
  left_out: left,
  minutes,
})

const send = async (
  page: import("@playwright/test").Page,
  isMobile: boolean | undefined,
  words: string
) => {
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill(words)
  if (isMobile) await page.getByRole("button", { name: "Send" }).click()
  else await box.press("Enter")
}

test("the built app carries the instruction files the installed Plato reads", () => {
  for (const f of ["meeting.md", "lesson.md"])
    expect(
      existsSync(join(import.meta.dirname, "..", ".next/standalone/tutor", f))
    ).toBe(true)
})

test("the first meeting, from the first sentence to the first lesson, with no form and no build @phone", async ({
  page,
  isMobile,
}) => {
  await s.start()
  // Not connected: the page goes to Today, and nothing is saved.
  expect(
    (await s.post("/api/lessons/new/say", { id: "m-0000000", text: "Istio" }))
      .status
  ).toBe(409)
  await page.goto(`${s.BASE}/lesson/new`)
  await expect(page).not.toHaveURL(/lesson\/new/)
  expect(s.rows().subject).toHaveLength(0)

  await s.connect(page)
  await page.goto(`${s.BASE}/lesson/new`)
  await expect(page.getByRole("heading", { name: "New subject" })).toBeVisible()
  await expect(page.locator("[data-entry]")).toHaveText(
    "What do you want to learn?"
  )
  // No stream is asked for: there is no lesson yet.
  await page.waitForTimeout(500)
  await expect(page.getByText("Can’t reach Plato")).toBeHidden()
  // Left without a word: nothing is behind it, and no call was made.
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect(page).not.toHaveURL(/lesson\/new/)
  expect(s.rows().subject).toHaveLength(0)
  expect(s.calls()).toBe(0)

  await page.goto(`${s.BASE}/lesson/new`)
  s.fake().respondWith(
    tutor({ pieces: [question("Did it come up at work?")], name: "Istio" })
  )
  await send(page, isMobile, "I want to learn Istio")
  await expect(page).toHaveURL(/\/lesson\/[0-9a-f-]{36}$/)
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  await expect(entries.nth(0)).toHaveText("What do you want to learn?")
  await expect(entries.nth(1)).toContainText("I want to learn Istio")
  await expect(entries.nth(2)).toHaveText("Did it come up at work?")
  await expect(page.getByRole("heading", { name: "Istio" })).toBeVisible()
  expect(s.rows().subject).toHaveLength(1)
  expect(s.rows().lesson[0]).toMatchObject({
    number: 1,
    agreed_at: null,
    started_at: null,
  })

  // The outline is shown; the learner asks for a change; it is shown again.
  s.fake().respondWith(
    tutor({
      pieces: [
        outline(["Why a helper", "Rules", "Identity"]),
        question("Right?"),
      ],
    }),
    tutor({
      pieces: [
        outline(
          ["Why a helper", "Rules", "Finding faults"],
          "installing it, trying new versions"
        ),
        question("Right now?"),
      ],
    })
  )
  await send(page, isMobile, "At work, to follow others")
  await expect(page.getByText("Right?")).toBeVisible()
  // Nothing is saved of it, and nothing taught or looked for.
  expect(s.rows().point).toHaveLength(0)
  await send(page, isMobile, "Swap the last for finding faults")
  await expect(page.getByText("Right now?")).toBeVisible()
  expect(s.rows().point).toHaveLength(0)
  expect(s.rows().lesson[0].started_at).toBeNull()

  // A reload in the middle of the meeting goes on from the same question.
  await page.reload()
  await expect(page.getByText("Right now?")).toBeVisible()
  await expect(page.getByRole("heading", { name: "Istio" })).toBeVisible()

  // The agreement, then the lesson's first turn on the same page.
  s.fake().respondWith(
    tutor({ pieces: [], agreed: "Yes, go" }),
    tutor({
      pieces: [
        text("Let us start with the trouble."),
        question("Clear so far?"),
      ],
    })
  )
  await send(page, isMobile, "Yes, go")
  await expect(page.getByText("Clear so far?")).toBeVisible()
  await expect(page).toHaveURL(/\/lesson\/[0-9a-f-]{36}$/)
  await expect(
    page.getByRole("heading", { name: "Istio · Lesson 1" })
  ).toBeVisible()
  const rows = s.rows()
  expect(rows.point.map((p) => p.text)).toEqual([
    "Why a helper",
    "Rules",
    "Finding faults",
  ])
  expect(rows.lesson[0].title).toBe("Why a helper")
  expect(rows.subject[0]).toMatchObject({
    lesson_minutes: 15,
    left_out: "installing it, trying new versions",
  })
  expect(rows.settings.length).toBeGreaterThan(0)
  expect(s.calls()).toBe(5)
  // The last request is the lesson's: its own file first, the agreed points in the outline.
  const last = s.fake().requestsTo("/v1/responses").at(-1)!.body as {
    input: { role?: string; content?: { text: string }[] }[]
  }
  expect(last.input[0].content![0].text).toContain("This is a lesson")
  expect(JSON.stringify(last.input)).toContain("Finding faults (not taught)")
  // No build was made.
  await page.reload()
  await expect(page.getByText("Clear so far?")).toBeVisible()
})

test("with every point taught the next lesson is a meeting, left and gone on with a day later; with one point left it is a lesson and no meeting @phone", async ({
  page,
  isMobile,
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
              id: "s1",
              name: "Istio",
              points: [
                { id: "p1", text: "Proxies", taughtDay: "2026-12-10" },
                { id: "p2", text: "Rules", taughtDay: "2026-12-11" },
              ],
              lessons: [
                { id: "l1", number: 1, started: true, ended: true, note: "{}" },
                { id: "l2", number: 2, agreed: false },
              ],
            },
            {
              id: "s2",
              name: "Music",
              points: [
                { id: "q1", text: "Notes", taughtDay: "2026-12-10" },
                { id: "q2", text: "Rhythm" },
              ],
              lessons: [
                { id: "m1", number: 1, started: true, ended: true, note: "{}" },
                { id: "m2", number: 2, title: "Rhythm" },
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)

  // The meeting: nothing is called until the learner says something.
  await page.goto(`${s.BASE}/lesson/l2`)
  await expect(page.getByRole("heading", { name: "Istio" })).toBeVisible()
  expect(s.calls()).toBe(0)
  s.fake().respondWith(
    tutor({
      pieces: [text("All four points are done."), question("What next?")],
    })
  )
  expect((await s.post("/api/lessons/l2/start")).status).toBe(200)
  await expect(page.getByText("What next?")).toBeVisible()
  expect(s.calls()).toBe(1)
  s.fake().respondWith(tutor({ pieces: [question("What about it?")] }))
  await send(page, isMobile, "more about security")
  await expect(page.getByText("What about it?")).toBeVisible()
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect(page).not.toHaveURL(/lesson\/l2/)

  // A day later it goes on from the same question.
  expect((await s.post("/api/test/clock", { days: 1 })).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l2`)
  await expect(page.getByText("What next?")).toBeVisible()
  s.fake().respondWith(
    tutor({
      pieces: [outline(["Security basics"], "", 15), question("Right?")],
    }),
    tutor({ pieces: [], agreed: "Yes" }),
    tutor({ pieces: [text("Security starts here."), question("Ready?")] })
  )
  await send(page, isMobile, "for work")
  await expect(page.getByText("Right?")).toBeVisible()
  await send(page, isMobile, "Yes")
  await expect(page.getByText("Ready?")).toBeVisible()
  await expect(
    page.getByRole("heading", { name: "Istio · Lesson 2" })
  ).toBeVisible()
  expect(
    s
      .rows()
      .point.filter((p) => p.subject_id === "s1")
      .map((p) => p.text)
  ).toEqual(["Proxies", "Rules", "Security basics"])
  const sent = s.fake().requestsTo("/v1/responses")
  const history = JSON.stringify((sent[2].body as { input: unknown }).input)
  expect(history).toContain("more about security")
  expect(history).toContain("What next?")

  // One point left: a lesson of its own file, and no meeting.
  const before = s.calls()
  s.fake().respondWith(tutor({ pieces: [text("Rhythm."), question("Clear?")] }))
  expect((await s.post("/api/lessons/m2/start")).status).toBe(200)
  await vi_wait(() => s.calls() === before + 1)
  const body = s.fake().requestsTo("/v1/responses").at(-1)!.body as {
    input: { content?: { text: string }[] }[]
  }
  expect(body.input[0].content![0].text).toContain("This is a lesson")
  expect(JSON.stringify(body.input)).toContain("Rhythm (not taught)")
})

async function vi_wait(cond: () => boolean) {
  const deadline = Date.now() + 10_000
  while (!cond()) {
    if (Date.now() > deadline) throw new Error("timed out")
    await new Promise((r) => setTimeout(r, 100))
  }
}
