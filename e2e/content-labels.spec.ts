import { readFileSync } from "node:fs"
import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"

import { ENC, Seed } from "./seed"

// The labels of claims (v1 §5.3): a general claim shows as plain text, an
// uncertain or a contested one says so after it. Reread shows a whole lesson.

const [FIRST, , , FOURTH] = ENC.lessons

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterEach(() => {
  seed.reset().close()
})

/** The claims a lesson's file labels `kind`, as plain text. */
function claims(lesson: string, kind: string): string[] {
  const file = join(
    "e2e/fixtures/content/courses",
    ENC.id,
    "lessons",
    `${lesson}.md`
  )
  const label = new RegExp(`:${kind}\\[([^\\]]+)\\]`, "g")
  return [...readFileSync(file, "utf8").matchAll(label)].map((m) =>
    m[1].replace(/[`*_]/g, "")
  )
}

async function reread(page: Page, number: number, lesson: string) {
  seed.completeLesson(ENC.id, lesson, -1)
  await page.goto(`/courses/${ENC.id}/syllabus`)
  await page
    .getByRole("button", { name: new RegExp(`^Reread Lesson ${number},`) })
    .click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toBeVisible()
  return sheet
}

test("general claims are there with no label, seen or read out @phone", async ({
  page,
}) => {
  const general = claims(FIRST, "general")
  expect(general).toHaveLength(8)
  const sheet = await reread(page, 1, FIRST)
  for (const claim of general) await expect(sheet).toContainText(claim)

  expect(await page.content()).not.toMatch(/general knowledge/i)
  const spoken = await sheet.ariaSnapshot()
  expect(spoken).toContain(general[0])
  expect(spoken).not.toMatch(/general knowledge|\[general/i)
})

test("uncertain and contested claims keep their labels @phone", async ({
  page,
}) => {
  const sheet = await reread(page, 4, FOURTH)
  for (const kind of ["uncertain", "contested"]) {
    const [claim, ...rest] = claims(FOURTH, kind)
    expect(rest).toEqual([])
    await expect(sheet).toContainText(`${claim} [${kind}]`)
  }
  const [general] = claims(FOURTH, "general")
  await expect(sheet).toContainText(general)
  await expect(sheet).not.toContainText(/general knowledge/i)
})
