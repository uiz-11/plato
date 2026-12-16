import { expect, test, type Page } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { Seed } from "./seed"

// The failed step in plain words (v1.6 T009; FR-010; wireframes D). A course
// build's four rows, a declined request, a build a later one replaced, and
// each place the sentence shows: the build page's row and what a screen reader
// hears, the request on Today, and the toast.

const RAW = "passages/lesson-2.md: unsupported claim (and 69 more problems)"
const SECOND = "; you can edit your request or rebuild it from a step."
const ROWS = [
  [
    "key_questions",
    "The key questions for this course didn't pass Plato's checks",
  ],
  ["scope", "The course outline didn't pass Plato's checks"],
  ["research", "The sources for this course didn't pass Plato's checks"],
  ["publish", "The course couldn't be published"],
] as const

let seed: Seed
test.beforeEach(async () => {
  seed = new Seed().reset()
  await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
})
test.afterEach(() => seed.reset().close())

/** An outline build of "How tides work" that failed at `at`. */
function failed(
  at: string,
  attempts = 3,
  reason = RAW,
  id = "b-tides",
  activity = true
) {
  seed
    .request("r-tides", "How tides work, for sailing a small boat.", 30)
    .build(id, "r-tides", {
      state: "not_built",
      targetKind: "outline",
      stage: at,
      attempts,
      notBuiltReason: reason,
      activity: activity ? [`${at} failed: ${reason}`] : [],
      results: {
        key_questions: { questions: ["Q1?"], policies: [] },
        scope: { lessons: ["L1", "L2"] },
        research: { sources: [] },
      },
    })
}

const stageRow = (page: Page, s: string) =>
  page.locator(`[data-slot=build-stages] > li[data-stage=${s}]`)

for (const [at, first] of ROWS)
  test(`a course build that failed at ${at} says ${first} (D2)`, async ({
    page,
  }) => {
    failed(at)
    seed.noticesShown()
    await page.goto("/builds/b-tides")
    const row = stageRow(page, at)
    await expect(row.locator("[data-slot=failed-reason]")).toHaveText(
      `${first}${SECOND}`
    )
    // The row keeps its words, and the page says the sentence nowhere raw.
    await expect(row).toContainText("Failed · try 3 of 3")
    await expect(page.getByText("69 more problems")).toHaveCount(1)
    // ...except in the build's activity, which keeps the full reason.
    await expect(row.getByRole("list", { name: "Activity" })).toContainText(RAW)
  })

test("the sentence is on its own line from the step name, 10 px above the next row (D2) @phone", async ({
  page,
}) => {
  failed("research", 3, RAW, "b-tides", false)
  seed.noticesShown()
  await page.goto("/builds/b-tides")
  const row = stageRow(page, "research")
  const at = await row.evaluate((li) => {
    const p = li.querySelector("[data-slot=failed-reason]")!
    const box = p.getBoundingClientRect()
    const text = document.createRange()
    text.selectNodeContents(p)
    const name = li.querySelector("span.font-medium")!.getBoundingClientRect()
    const head = li.querySelector("span.font-medium")!.parentElement!
    return {
      left: text.getBoundingClientRect().left - name.left,
      under: box.top - head.getBoundingClientRect().bottom,
      gap:
        li.nextElementSibling!.getBoundingClientRect().top -
        text.getBoundingClientRect().bottom,
      font: getComputedStyle(p).fontFamily,
    }
  })
  expect(Math.abs(at.left)).toBeLessThanOrEqual(1)
  // Under the row's line, not beside it.
  expect(at.under).toBeGreaterThanOrEqual(-4)
  expect(Math.abs(at.gap - 10)).toBeLessThanOrEqual(1)
  expect(at.font).not.toMatch(/mono/i)
})

/** Every text the live region takes from now on. */
async function record(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __said: string[] }
    w.__said = []
    const p = document.querySelector("main p[role=status]")!
    new MutationObserver(() => {
      if (p.textContent) w.__said.push(p.textContent)
    }).observe(p, { childList: true, characterData: true, subtree: true })
  })
  return () =>
    page.evaluate(() => (window as unknown as { __said: string[] }).__said)
}

test("a running build that fails with the page open is said once, with its whole sentence (D2, D68)", async ({
  page,
}) => {
  seed.request("r-tides", "How tides work, for sailing a small boat.", 30)
  seed.build("b-live", "r-tides", {
    state: "paused",
    pauseReason: "learner",
    targetKind: "outline",
    stage: "research",
    stageStatus: "paused",
    attempts: 3,
    minutesAgo: 1,
  })
  seed.running("b-live").noticesShown()
  await page.goto("/builds/b-live")
  await expect(page.locator("main p[role=status]")).toHaveText("")
  const said = await record(page)
  seed.fail("b-live", "research", RAW)
  const whole = `Not built: The sources for this course didn't pass Plato's checks${SECOND}`
  await expect(page.locator("main p[role=status]")).toHaveText(whole)
  // Let a late refresh land, then read everything the region took.
  await page.waitForTimeout(1500)
  expect(await said()).toEqual([whole])
})

test("a request Key questions declined keeps the model's own reason (FR-010)", async ({
  page,
}) => {
  failed(
    "key_questions",
    1,
    "This asks for medical advice, which Plato can't teach."
  )
  seed.noticesShown()
  await page.goto("/builds/b-tides")
  await expect(page.locator("main [data-slot=build-alert]")).toContainText(
    "This asks for medical advice, which Plato can't teach."
  )
  await expect(page.getByText("didn't pass Plato's checks")).toHaveCount(0)
  await page.goto("/")
  await expect(page.locator("[data-slot=request-tile]")).toContainText(
    "This asks for medical advice, which Plato can't teach."
  )
})

test("a build a later one replaced has the first part only (D table)", async ({
  page,
}) => {
  failed("research")
  // A later build of the request, which also failed at Research.
  seed.build("b-tides-2", "r-tides", {
    state: "not_built",
    targetKind: "outline",
    stage: "research",
    attempts: 3,
    notBuiltReason: RAW,
    minutesAgo: 5,
  })
  seed.noticesShown()
  await page.goto("/builds/b-tides")
  const card = page.locator("main [data-slot=build-alert]")
  await expect(card).toContainText(
    "The sources for this course didn't pass Plato's checks. This request was built again"
  )
  await expect(card).not.toContainText("you can edit your request")
})

test("the request on Today and the toast say the same sentence (D5, D6) @phone", async ({
  page,
}) => {
  failed("research")
  // The ending's notice is pending: the toast shows it.
  await page.goto("/")
  const sentence = `The sources for this course didn't pass Plato's checks${SECOND}`
  await expect(page.locator("[data-slot=request-tile]")).toContainText(sentence)
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: sentence })
  ).toBeVisible()
  await expect(page.getByText("69 more problems")).toHaveCount(0)
})
