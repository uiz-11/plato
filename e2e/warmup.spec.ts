import { expect, test, type Page } from "@playwright/test"

import { ENC, Seed } from "./seed"

// Warm up skips concepts reviewed earlier in the session (v1.3 T008, FR-013,
// D38): the prompts the player shows leave out the session's reviewed
// concept.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

// Lesson 1's concepts in authored order, each by a phrase of its first
// recall prompt.
const PROMPTS: [string, string][] = [
  ["c-shared-key", "In a symmetric cipher, what decrypts the ciphertext?"],
  ["c-kerckhoffs", "What should stay secret in a well-designed cipher?"],
  ["c-key-length", "possible values does an"],
]

/** The concepts whose prompts the page shows now. */
async function promptsShown(page: Page): Promise<string[]> {
  const main = await page.getByRole("main").innerText()
  return PROMPTS.filter(([, text]) => main.includes(text)).map(([c]) => c)
}

test("the warm-up skips a concept reviewed in the session @phone", async ({
  page,
}) => {
  // Lesson 1 done yesterday; a session at Lesson 2 that has reviewed one of
  // Lesson 1's concepts.
  seed.completeLesson(ENC.id, ENC.lessons[0], -1)
  const id = seed.session(ENC.id, { unit: "lesson", lessonId: ENC.lessons[1] })
  seed.attempt("review", ENC.id, {
    offset: 0,
    conceptId: "c-kerckhoffs",
    sessionId: id,
  })

  await page.goto(`/session/${id}`)
  const shown: string[] = []
  for (const n of [1, 2]) {
    await expect(
      page.getByRole("heading", { name: `Warm up ${n} of 2 · from Lesson 1` })
    ).toBeVisible()
    shown.push(...(await promptsShown(page)))
    await page.getByRole("button", { name: "Show answer" }).click()
    await page.getByRole("button", { name: "Next" }).click()
  }
  expect(shown).toEqual(["c-shared-key", "c-key-length"])

  // Then Guess first.
  await expect(
    page.getByRole("heading", { name: "Guess 1 of 2 · It's fine to be wrong" })
  ).toBeVisible()
})
