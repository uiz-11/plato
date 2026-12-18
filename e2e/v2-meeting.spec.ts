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
