import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { expect, test, type Page, type TestInfo } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { Seed } from "./seed"

// The sidebar's Pause all builds / Resume all builds button (v1.4 T010;
// FR-010, FR-011; wireframes B1, B9, B11 and their rule table; decisions
// D55–D58). Running builds use the server's fixture builder, whose model
// calls the test holds through the builder gate (lib/builds/builder-gate.ts).

const GATE = "/api/test/builder-gate"
/** Screenshots for the design walk-through, outside the repo. */
const SHOTS = process.env.PLATO_E2E_SHOTS

let seed: Seed
test.beforeEach(async ({ page }) => {
  seed = new Seed().reset()
  await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
  await gate(page, { hold: null, fail: false, release: true })
})
test.afterEach(async ({ page }) => {
  // Nothing may stay held for the next spec.
  await gate(page, { hold: null, fail: false, release: true })
  seed.reset().close()
})

type GateState = { hold: string | null; fail: boolean; held: number }

async function gate(
  page: Page,
  body: { hold?: string | null; fail?: boolean; release?: true }
): Promise<GateState> {
  const res = await page.request.post(GATE, { data: body })
  expect(res.ok()).toBe(true)
  return (await res.json()) as GateState
}

const held = async (page: Page) =>
  ((await (await page.request.get(GATE)).json()) as GateState).held

async function shot(page: Page, info: TestInfo, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  // Let a tooltip or toast settle.
  await page.waitForTimeout(400)
  await page.screenshot({
    path: join(
      SHOTS.replace(/^~/, homedir()),
      `${name}-${info.project.name}.png`
    ),
  })
}

/** The status line's words, without the plan usage beside them. */
const status = (page: Page) =>
  page.locator("[data-slot=build-status] > span").first()
/** The sidebar's build line on desktop, the line under the header on a phone. */
const line = (page: Page) =>
  page.locator("[data-slot=build-line]").filter({ visible: true })
const indicator = (page: Page) =>
  page.locator("[data-slot=build-indicator]").filter({ visible: true })
const pauseAll = (page: Page) =>
  line(page).getByRole("button", { name: "Pause all builds" })
const resumeAll = (page: Page) =>
  line(page).getByRole("button", { name: "Resume all builds" })
/** The line's one button, whichever it is. */
const button = (page: Page) => line(page).locator("[data-slot=pause-all]")

async function choose(page: Page, item: string) {
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: item }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
}

async function cancelHere(page: Page) {
  await choose(page, "Cancel build")
  await page
    .getByRole("alertdialog", { name: "Cancel this build?" })
    .getByRole("button", { name: "Cancel build" })
    .click()
  await expect(status(page)).toHaveText("Cancelled")
}

async function connect(page: Page) {
  seed.chatgpt({ offerSeen: true })
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await page
    .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
    .getByRole("button", { name: "Got it" })
    .click()
}

async function request(page: Page, text: string): Promise<string> {
  await page.goto("/new")
  await page.getByLabel("What do you want to learn, and why?").fill(text)
  await page.getByRole("button", { name: "Build course" }).click()
  await expect(page).toHaveURL("/")
  const b = seed.builds().find((x) => x.text === text)
  expect(b).toBeDefined()
  return b!.id
}

const build = (id: string) => seed.builds().find((x) => x.id === id)

/** The button's size: 44 px on a phone (B11), 28 px on desktop (D56). */
async function expectButtonSize(page: Page, info: TestInfo) {
  const box = await button(page).boundingBox()
  const want = info.project.name === "phone" ? 44 : 28
  expect(box?.width).toBe(want)
  expect(box?.height).toBe(want)
}

test("Pause all builds, then Resume all builds: the button follows the builds by the rule table, the line counts +N more (B1, B9, B11) @phone", async ({
  page,
}, info) => {
  test.setTimeout(120_000)
  await connect(page)
  // Each build's search for sources waits until the test lets it go.
  await gate(page, { hold: "find sources" })
  const a = await request(page, "How tides work, for sailing a small boat.")
  await expect.poll(() => held(page)).toBe(1)

  // B1: one build running: ⅱ at the end of the line, no count.
  await page.goto(`/builds/${a}`)
  await expect(status(page)).toContainText("Building for")
  await expect(indicator(page)).toHaveText("Course building")
  await expect(pauseAll(page)).toBeVisible()
  await expectButtonSize(page, info)
  await shot(page, info, "B1-pause-all")

  // One Building and one paused by the learner: ⅱ, and +1 more counts the
  // paused one.
  const b = await request(page, "Why volcanoes erupt, for a trip to Iceland.")
  await page.goto(`/builds/${b}`)
  await expect(status(page)).toHaveText(/^Queued · /)
  await choose(page, "Pause build")
  await expect(status(page)).toHaveText("Paused by you · waiting to start")
  await expect(indicator(page)).toHaveText(/^Course building\s*\+1 more$/)
  await expect(pauseAll(page)).toBeVisible()

  // Pause all, with no confirm: the running build waits for its call, and a
  // Pausing… build counts as the learner's, so the button is ▷ at once.
  await pauseAll(page).click()
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(indicator(page)).toHaveText(/^Pausing…\s*\+1 more$/)
  await expect(resumeAll(page)).toBeVisible()
  await expect(pauseAll(page)).toHaveCount(0)
  // The same button, so focus stays on it.
  await expect(button(page)).toBeFocused()
  expect(build(a)?.state).toBe("building")
  expect(build(b)).toMatchObject({ state: "paused", pause_reason: "learner" })

  // The call ends: every build paused by the learner, Course paused +1 more, ▷.
  await gate(page, { release: true })
  await expect(indicator(page)).toHaveText(/^Course paused\s*\+1 more$/)
  await expect(resumeAll(page)).toBeVisible()
  await expectButtonSize(page, info)
  expect(build(a)).toMatchObject({ state: "paused", pause_reason: "learner" })
  await page.goto(`/builds/${a}`)
  await expect(status(page)).toHaveText(
    /^Paused by you · after \d+ min$|^Paused by you · after <1 min$/
  )
  await shot(page, info, info.project.name === "phone" ? "B11" : "B9")
  await page.goto(`/builds/${b}`)
  await expect(status(page)).toHaveText("Paused by you · waiting to start")

  // Today and Library show each one's usual Paused, and nothing says
  // "all paused".
  for (const path of ["/", "/library"]) {
    await page.goto(path)
    const tiles = page.locator("[data-slot=request-tile]")
    await expect(tiles).toHaveCount(2)
    for (const tile of await tiles.all())
      await expect(tile).toContainText("Paused")
    await expect(page.locator("body")).not.toContainText(/all paused/i)
  }

  // After a reload the button still follows the builds.
  await page.reload()
  await expect(resumeAll(page)).toBeVisible()

  // Resume all: both continue in their old order; the first runs, so ⅱ.
  // Its next call is held so the test sees it running.
  await gate(page, { hold: "*" })
  await resumeAll(page).click()
  await expect(pauseAll(page)).toBeVisible()
  await expect(indicator(page)).toHaveText(/^Course building\s*\+1 more$/)
  await expect.poll(() => held(page)).toBe(1)
  expect(build(a)?.state).toBe("building")
  expect(build(b)?.state).toBe("queued")

  await page.goto(`/builds/${b}`)
  await cancelHere(page)
  await page.goto(`/builds/${a}`)
  await cancelHere(page)
  // No active build: no line and no button.
  await expect(page.locator("[data-slot=build-line]")).toHaveCount(0)
  await expect(page.locator("[data-slot=pause-all]")).toHaveCount(0)
})

test("rows are checked top to bottom: one paused by Plato and one by the learner is ⅱ; Pause all makes both the learner's (B9) @phone", async ({
  page,
}) => {
  await page.goto("/")
  // No active build: no line and no button, as today.
  await expect(page.locator("[data-slot=build-line]")).toHaveCount(0)
  await expect(page.locator("[data-slot=pause-all]")).toHaveCount(0)

  // Not connected, so the runner leaves both alone.
  seed
    .holdQueue()
    .request("r-volc", "Why volcanoes erupt, for a trip to Iceland.", 5)
    .build("b-volc", "r-volc", { state: "paused", pauseReason: "learner" })
    .noticesShown()
  await page.reload()
  await expect(indicator(page)).toHaveText(/^Course paused\s*\+1 more$/)
  await expect(pauseAll(page)).toBeVisible()
  await pauseAll(page).click()
  await expect(resumeAll(page)).toBeVisible()
  expect(build("b-hold")).toMatchObject({
    state: "paused",
    pause_reason: "learner",
  })
  expect(build("b-volc")).toMatchObject({
    state: "paused",
    pause_reason: "learner",
  })
})

test("an action that fails says Couldn't reach Plato and changes nothing @phone", async ({
  page,
}) => {
  seed
    .holdQueue()
    .request("r-volc", "Why volcanoes erupt, for a trip to Iceland.", 5)
    .build("b-volc", "r-volc", { state: "queued" })
    .noticesShown()
  await page.goto("/library")
  await expect(pauseAll(page)).toBeVisible()

  // The server can't be reached: the toast, and the builds as they were.
  await page.route("**/library", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue()
  )
  await pauseAll(page).click()
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Couldn't reach Plato. Try again." })
  ).toBeVisible()
  await expect(pauseAll(page)).toBeVisible()
  await expect(indicator(page)).toHaveText(/^Course paused\s*\+1 more$/)
  expect(build("b-hold")).toMatchObject({
    state: "paused",
    pause_reason: "interrupted",
  })
  expect(build("b-volc")?.state).toBe("queued")
})

test("a second press while the action runs sends nothing more @phone", async ({
  page,
}) => {
  seed
    .holdQueue()
    .request("r-volc", "Why volcanoes erupt, for a trip to Iceland.", 5)
    .build("b-volc", "r-volc", { state: "queued" })
    .noticesShown()
  await page.goto("/library")
  await expect(pauseAll(page)).toBeVisible()

  // The action's request waits until released, so the button is pending.
  let posts = 0
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route("**/library", async (route) => {
    if (route.request().method() !== "POST") return route.continue()
    posts++
    await held
    await route.continue()
  })
  await pauseAll(page).click()
  await expect(button(page)).toHaveAttribute("aria-disabled", "true")
  // Playwright treats aria-disabled as not clickable; a learner's press
  // still lands, so force it.
  await button(page).click({ force: true })
  release()
  await expect(resumeAll(page)).toBeVisible()
  await expect(button(page)).not.toHaveAttribute("aria-disabled", "true")
  expect(posts).toBe(1)
})
