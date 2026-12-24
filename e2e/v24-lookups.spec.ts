import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"
import { join } from "node:path"

import { question, serveV2, text, tutor } from "./v2-harness"

// v2.4 T002 through the built server: the tools run there, and a fact found
// in a lesson shows its source number. The cases themselves are in
// lib/tutor/tools.test.ts.

test.setTimeout(120_000)
const s = serveV2(24)

const call = (name: string, args: object) => ({ name, arguments: args })
const PRIVATE = "http://10.0.0.1/"

test("a kept passage is cited and its number opens its source; an address that is not public is refused @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  // Lesson 1's source is kept for the subject and is not in lesson 2's material.
  const seeded = s.lessonSeed({
    number: 2,
    entries: [{ who: "tutor", kind: "question", text: "Ready?" }],
  })
  seeded.seed.subjects[0].lessons.unshift({
    id: "l0",
    number: 1,
    started: true,
    ended: true,
    material: "A sidecar proxy passes traffic.",
  } as never)
  expect((await s.seed(seeded)).status).toBe(200)
  s.fake().respondWith(
    tutor({
      lookups: [
        call("look_in_kept", { query: "sidecar proxy" }),
        call("search_web", { query: "proxy" }),
      ],
    }),
    {
      output: [
        {
          type: "web_search_call",
          id: "ws_1",
          status: "completed",
          action: { sources: [{ type: "url", url: PRIVATE }] },
        },
      ],
    },
    tutor({ lookups: [call("read_page", { url: PRIVATE })] }),
    tutor({ pieces: [text("It passes traffic [k1]."), question("Clear?")] })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox")
  await box.fill("What is a sidecar?")
  await page.getByRole("button", { name: "Send" }).click()

  await expect(page.getByText("Clear?")).toBeVisible()
  await page.getByRole("button", { name: "Source 1" }).click()
  const panel = page.getByRole("dialog")
  await expect(panel).toContainText("Quote of A sidecar proxy passes traffic.")
  await expect(
    panel.getByRole("link", { name: "Open example.test" })
  ).toHaveAttribute("href", "https://example.test/l0")

  const d = new Database(join(s.folder(), "plato.db"), { readonly: true })
  try {
    expect(
      d
        .prepare(
          "SELECT kind, outcome, reason FROM lookup WHERE kind != 'write' ORDER BY id"
        )
        .all()
    ).toEqual([
      { kind: "kept", outcome: "ok", reason: null },
      { kind: "search", outcome: "ok", reason: null },
      { kind: "page", outcome: "refused", reason: "address" },
    ])
  } finally {
    d.close()
  }
})
