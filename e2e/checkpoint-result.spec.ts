import { expect, test, type Page } from "@playwright/test"

import { ENC, Seed } from "./seed"

// The checkpoint result (v1.3 T005, FR-007, FR-008, SC-003): the module's
// exercises under their lessons, what was wrong with the answer, Reread, and
// a look-back from each row.

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

const MODULE = "shared-secrets"
const QUEUE = ENC.checkpoints.slice(0, 6)
const mc = (optionId: string, type: "mc" | "scenario" = "mc") => ({
  kind: "exercise",
  confidence: "sure",
  response: { type, optionId },
})

/**
 * Checkpoint 1 answered over two sessions: the first three in an earlier one,
 * the rest in the live one, which stands on the result. Wrong: bits, vendor,
 * asked after the right key.
 * Lesson 1 owns key, bits, vendor; Lesson 2 owns download, short and spot, a
 * question of both lessons (K-a).
 */
function answered() {
  const earlier = "earlier-session"
  const live = seed.session(
    ENC.id,
    { unit: "checkpoint", moduleId: MODULE, index: QUEUE.length },
    { checkpointQueue: QUEUE }
  )
  seed
    .attempt("checkpoint", ENC.id, {
      offset: -1,
      sessionId: earlier,
      exerciseId: "x-secrets-key",
      response: mc("x-secrets-key-copy"),
    })
    .attempt("checkpoint", ENC.id, {
      offset: -1,
      sessionId: earlier,
      exerciseId: "x-secrets-bits",
      correct: false,
      response: {
        kind: "exercise",
        confidence: "sure",
        response: { type: "fill", text: "24" },
      },
    })
    .attempt("checkpoint", ENC.id, {
      offset: -1,
      sessionId: earlier,
      exerciseId: "x-secrets-vendor",
      correct: false,
      response: mc("x-secrets-vendor-secret", "scenario"),
    })
  for (const [exerciseId, response] of [
    ["x-secrets-download", mc("x-secrets-download-hash")],
    [
      "x-secrets-spot",
      {
        kind: "exercise",
        confidence: "sure",
        response: {
          type: "spot",
          sentenceId: "x-secrets-spot-aes",
          fixId: "x-secrets-spot-nokey",
        },
      },
    ],
    [
      "x-secrets-short",
      {
        kind: "exercise",
        confidence: null,
        response: { type: "short", text: "collisions", ticked: [0, 1, 2] },
      },
    ],
  ] as const)
    seed.attempt("checkpoint", ENC.id, {
      offset: 0,
      sessionId: live,
      exerciseId,
      response,
      ...(exerciseId === "x-secrets-short"
        ? { correct: null, selfMark: "full" as const }
        : {}),
    })
  return live
}

const rows = (page: Page) => page.locator("button[data-right]")
const section = (page: Page, name: RegExp) => page.getByRole("region", { name })

async function open(page: Page) {
  await page.goto(`/session/${answered()}`)
  await expect(
    page.getByRole("heading", { name: "Module 1 checkpoint" })
  ).toBeVisible()
}

test("The result lists the exercises of both sessions under their lessons, wrong first @phone", async ({
  page,
}) => {
  await open(page)
  await expect(page.getByText("4 of 6 right")).toBeVisible()
  await expect(rows(page)).toHaveCount(6)
  const one = section(page, /^Lesson 1 ·/)
  const two = section(page, /^Lesson 2 ·/)
  // Lesson 1: the two wrong ones first, with what was given; the right one last.
  await expect(one).toContainText("1 of 3 right")
  await expect(one.locator("button[data-right]")).toHaveCount(3)
  await expect(one.locator("button[data-right]").nth(0)).toHaveAttribute(
    "data-right",
    "false"
  )
  await expect(one.locator("button[data-right]").nth(0)).toContainText(
    "You wrote: 24"
  )
  await expect(one.locator("button[data-right]").nth(1)).toContainText(
    "You picked: The in-house product"
  )
  await expect(one.locator("button[data-right]").nth(2)).toHaveAttribute(
    "data-right",
    "true"
  )
  // Lesson 2 holds the question of both lessons: it is under the later one.
  await expect(two).toContainText("3 of 3 right")
  await expect(two.locator("button[data-right]")).toHaveCount(3)
  await expect(page.locator("[data-slot=mastery-meter]")).toHaveCount(0)
  await expect(
    page.getByText("The ideas behind the two you missed come back")
  ).toBeVisible()
})

test("Reread shows only on a lesson with a miss, opens the whole lesson and writes nothing @phone", async ({
  page,
}) => {
  await open(page)
  const reread = page.getByRole("button", { name: /^Reread Lesson/ })
  await expect(reread).toHaveCount(1)
  await expect(
    section(page, /^Lesson 1 ·/).getByRole("button", { name: /^Reread/ })
  ).toBeVisible()
  const before = seed.learnerRows()
  await reread.click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText("Lesson 1 ·")
  await expect(sheet).toContainText("min read")
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await expect(reread).toBeFocused()
  expect(seed.learnerRows()).toEqual(before)
})

test("A row opens its look-back; Next walks the checkpoint in the order asked and ends on the result @phone", async ({
  page,
}) => {
  await open(page)
  const before = seed.learnerRows()
  const back = page.locator('[data-slot="look-back"]')
  await section(page, /^Lesson 1 ·/)
    .locator("button[data-right]")
    .last()
    .click()
  // The first question of the earlier session: nothing before it.
  await expect(back.locator("h2")).toContainText("1 of 6 · Lessons 1–2")
  await expect(page.getByRole("button", { name: "Previous" })).toHaveAttribute(
    "aria-disabled",
    "true"
  )
  for (let n = 2; n <= 6; n++) {
    await page.getByRole("button", { name: "Next" }).click()
    await expect(back.locator("h2")).toContainText(`${n} of 6 · Lessons 1–2`)
  }
  await page.getByRole("button", { name: "Next" }).click()
  await expect(back).toHaveCount(0)
  await expect(
    page.getByRole("heading", { name: "Module 1 checkpoint" })
  ).toBeVisible()
  expect(seed.learnerRows()).toEqual(before)
})

test("Back to results closes a look-back opened from a row, and Previous from the last row walks back @phone", async ({
  page,
}) => {
  await open(page)
  // The last question asked, from the later lesson's group.
  await section(page, /^Lesson 2 ·/)
    .locator("button[data-right]")
    .last()
    .click()
  const back = page.locator('[data-slot="look-back"]')
  await expect(back.locator("h2")).toContainText(/^[1-6] of 6/)
  await expect(
    page.getByRole("button", { name: "Back to results" })
  ).toBeVisible()
  await page.getByRole("button", { name: "Previous" }).click()
  await page.getByRole("button", { name: "Back to results" }).click()
  await expect(back).toHaveCount(0)
  await expect(page.getByText("4 of 6 right")).toBeVisible()
})

test("A result with nothing wrong has no line about reviews and no Reread @phone", async ({
  page,
}) => {
  const live = seed.session(
    ENC.id,
    { unit: "checkpoint", moduleId: MODULE, index: QUEUE.length },
    { checkpointQueue: QUEUE }
  )
  for (const exerciseId of QUEUE)
    seed.attempt("checkpoint", ENC.id, {
      offset: 0,
      sessionId: live,
      exerciseId,
    })
  await page.goto(`/session/${live}`)
  await expect(page.getByText("6 of 6 right")).toBeVisible()
  await expect(page.getByText("come back in your reviews")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Reread/ })).toHaveCount(0)
})

test("Module 2's result lists only Module 2's questions, with Module 1's answered too @phone", async ({
  page,
}) => {
  // Module 1 finished earlier, all right.
  for (const exerciseId of QUEUE)
    seed.attempt("checkpoint", ENC.id, {
      offset: -2,
      sessionId: "module-1-session",
      exerciseId,
    })
  const second = ENC.checkpoints.slice(6)
  const live = seed.session(
    ENC.id,
    { unit: "checkpoint", moduleId: "public-keys", index: second.length },
    { checkpointQueue: second }
  )
  second.forEach((exerciseId, i) =>
    seed.attempt("checkpoint", ENC.id, {
      offset: 0,
      sessionId: live,
      exerciseId,
      correct: i !== 0,
      response: mc("x-public-clock-none"),
    })
  )
  await page.goto(`/session/${live}`)
  await expect(
    page.getByRole("heading", { name: "Module 2 checkpoint" })
  ).toBeVisible()
  await expect(page.getByText("5 of 6 right").first()).toBeVisible()
  await expect(rows(page)).toHaveCount(6)
  await expect(
    page.getByRole("region", { name: /^Lesson [12] ·/ })
  ).toHaveCount(0)
})

test("A late tap on Continue, where Next was, does not skip the result @phone", async ({
  page,
}) => {
  await open(page)
  // Straight after the result is on screen, as a tap that arrives late would.
  await page.getByRole("button", { name: "Continue" }).click({ force: true })
  await page.waitForTimeout(800)
  await expect(
    page.getByRole("heading", { name: "Module 1 checkpoint" })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled()
})
