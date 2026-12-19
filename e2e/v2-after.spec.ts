import { expect, test } from "@playwright/test"

import { serveV2, tutor } from "./v2-harness"

// v2 T006: the work after a lesson, through the built server and a real
// browser (plan: After the lesson; D100 to D111). The cases themselves are in
// lib/tutor/after.test.ts.

test.setTimeout(120_000)
const s = serveV2(10)

const ended = () =>
  s.lessonSeed({
    closed: true,
    turns: [{ id: "t1", state: "done", taught: ["p1"] }],
    entries: [
      {
        who: "tutor",
        kind: "question",
        text: "What is a proxy?",
        point: "p1",
        turn: "t1",
      },
      { who: "learner", text: "a middleman between two programs" },
    ],
  })

test("a lesson the learner leaves after its close gets its note, its marks and its memory, once, and Plato's own pages are unchanged @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(ended())).status).toBe(200)
  s.fake().respondWith(
    tutor({
      tool: "after",
      rawArguments: JSON.stringify({
        question: "Where would a middleman hurt?",
        said: [2],
        explanation: "A proxy sits between two programs.",
        grades: [{ point: "p1", grade: "remembered", quote: "a middleman" }],
        memory: { learner: { add: ["explains with a middleman"] } },
      }),
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.getByText("What is a proxy?")).toBeVisible()
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect.poll(() => s.rows().lesson[0].note_saved_at).not.toBeNull()
  const l = s.rows().lesson[0]
  expect(JSON.parse(l.note as string)).toMatchObject({
    explanation: "A proxy sits between two programs.",
    said: [2],
    question: "Where would a middleman hurt?",
  })
  expect(s.rows().point.find((p) => p.id === "p1")).toMatchObject({
    last_grade: "remembered",
  })
  expect(s.rows().tutor_memory.find((m) => m.kind === "learner")?.text).toBe(
    "explains with a middleman"
  )
  // The worker's own look finds nothing more to do.
  await s.post("/api/test/worker")
  await page.waitForTimeout(300)
  expect(s.afterCalls()).toBe(1)
  expect(s.calls()).toBe(0)
})

test("a call left running by a killed Plato is run again at the next start, and the note is saved once @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(ended())).status).toBe(200)
  // The first Plato ended the lesson and was killed in the middle of the call.
  s.fake().respondWith({ hang: true } as never)
  await page.goto(`${s.BASE}/lesson/l1`)
  await page.getByRole("button", { name: "Leave the lesson" }).click()
  await expect.poll(() => s.afterCalls()).toBe(1)
  await s.kill()
  expect(s.rows().lesson[0].note_saved_at).toBeNull()
  expect(s.rows().lesson[0].after_running_at).not.toBeNull()
  s.fake().respondWith(
    tutor({
      tool: "after",
      rawArguments: JSON.stringify({ question: "Again?" }),
    })
  )
  await s.start()
  await expect.poll(() => s.rows().lesson[0].note_saved_at).not.toBeNull()
  expect(s.rows().lesson[0].after_runs).toBe(1)
  expect(s.afterCalls()).toBe(2)
})
