import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { expect, test, type Page, type TestInfo } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { ENC, Seed } from "./seed"

// Pause build and the pausing and paused states (v1.4 T006; FR-005;
// wireframes B1–B3, B11 and the actions table; decisions D38–D42). Running
// builds use the server's fixture builder, whose model calls the test holds
// or fails through the builder gate (lib/builds/builder-gate.ts).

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
  // Nothing may stay held or failing for the next spec.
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
  // An open menu fades in.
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
const alert = (page: Page) => page.locator("main [data-slot=build-alert]")
const stage = (page: Page, s: string) =>
  page.locator(`[data-slot=build-stages] > li[data-stage=${s}]`)
const indicator = (page: Page) =>
  page.locator("[data-slot=build-indicator]").filter({ visible: true })

/** Opens ⋯ and returns its items' names, top to bottom. */
async function menu(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "Build actions" }).click()
  const items = page.getByRole("menuitem")
  await expect(items.first()).toBeVisible()
  return (await items.allInnerTexts()).map((t) => t.trim())
}

async function closeMenu(page: Page) {
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
}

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

/** Records every text a locator shows from now on, to prove one never showed. */
async function watchTexts(page: Page, selector: string, key: string) {
  await page.evaluate(
    ([sel, k]) => {
      const seen: string[] = []
      ;(window as unknown as Record<string, string[]>)[k] = seen
      const note = () =>
        document
          .querySelectorAll(sel)
          .forEach((el) => seen.push(el.textContent ?? ""))
      note()
      new MutationObserver(note).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      })
    },
    [selector, key]
  )
}

const seenTexts = (page: Page, key: string) =>
  page.evaluate((k) => (window as unknown as Record<string, string[]>)[k], key)

test("Pause build on a running build: Pausing… names the running call, then Paused by you, and the queue goes on; Continue build resumes (B1–B3) @phone", async ({
  page,
}, info) => {
  test.setTimeout(120_000)
  await connect(page)
  // Each build's search for sources waits until the test lets it go.
  await gate(page, { hold: "find sources" })
  const a = await request(page, "How tides work, for sailing a small boat.")
  const b = await request(page, "Why volcanoes erupt, for a trip to Iceland.")
  await expect.poll(() => held(page)).toBe(1)

  // B1: building, in Research's search. ⋯: Pause build, Cancel build.
  await page.goto(`/builds/${a}`)
  await expect(status(page)).toContainText("Building for")
  await expect(stage(page, "research")).toHaveAttribute(
    "data-status",
    "running"
  )
  await expect(indicator(page)).toContainText("Course building")
  expect(await menu(page)).toEqual([
    "Pause build",
    "Cancel build",
    "Delete request…",
  ])
  // Cancel build is a plain item, as Pause build: only Delete request… is red (B1).
  const color = (name: string) =>
    page
      .getByRole("menuitem", { name })
      .evaluate((el) => getComputedStyle(el).color)
  expect(await color("Cancel build")).toBe(await color("Pause build"))
  await shot(page, info, "B1-building-menu")
  await closeMenu(page)

  // B2: the pause waits for the search now running.
  await choose(page, "Pause build")
  await expect(status(page)).toHaveText("Pausing after the search now running")
  await expect(status(page).locator("[data-slot=pausing-ring]")).toBeVisible()
  await expect(stage(page, "research")).toHaveAttribute(
    "data-status",
    "pausing"
  )
  await expect(stage(page, "research")).toContainText(
    "Finishing this search, then pausing"
  )
  await expect(indicator(page)).toContainText("Pausing…")
  await expect(alert(page)).toHaveCount(0)
  expect(seed.builds().find((x) => x.id === a)?.state).toBe("building")
  await shot(page, info, "B2-pausing")
  if (info.project.name === "phone") {
    // B2 at 375 px: the status wraps, and the ring and the stage name stay
    // beside its first line, not centred on the two.
    const size = page.viewportSize()!
    await page.setViewportSize({ width: 375, height: size.height })
    const row = stage(page, "research")
    const ring = (await row.locator("[data-slot=pausing-ring]").boundingBox())!
    const name = (await row
      .getByText("Research", { exact: true })
      .boundingBox())!
    const text = (await row
      .getByText("Finishing this search, then pausing")
      .boundingBox())!
    expect(text.height).toBeGreaterThan(name.height * 1.5) // two lines
    expect(Math.abs(name.y - text.y)).toBeLessThanOrEqual(1)
    expect(ring.y + ring.height / 2).toBeLessThan(text.y + name.height)
    await page.setViewportSize(size)
  }
  expect(await menu(page)).toEqual(["Cancel build", "Delete request…"])
  await closeMenu(page)

  // The call ends: Paused by you, no card, and the next request's build
  // runs, so the sidebar line names it (B3).
  await gate(page, { release: true })
  await expect(status(page)).toHaveText(
    /^Paused by you · after \d+ min$|^Paused by you · after <1 min$/
  )
  await expect(alert(page)).toHaveCount(0)
  await expect(stage(page, "research")).toHaveAttribute("data-status", "paused")
  await expect(stage(page, "research")).toContainText("Paused")
  await expect.poll(() => held(page)).toBe(1) // b, at its own search
  await expect(indicator(page)).toContainText("Course building")
  await expect(indicator(page)).toHaveAttribute("href", `/builds/${b}`)
  expect(await menu(page)).toEqual([
    "Continue build",
    "Edit request…",
    "Rebuild from a step…",
    "Cancel build",
    "Delete request…",
  ])
  await shot(page, info, "B3-paused-by-you-menu")
  await closeMenu(page)
  expect(seed.builds().find((x) => x.id === a)).toMatchObject({
    state: "paused",
    pause_reason: "learner",
  })

  // Continue build: back in the queue behind b, and its stage no longer
  // reads Paused (D40).
  await choose(page, "Continue build")
  await expect(status(page)).toHaveText(/^Queued · /)
  await expect(stage(page, "research")).toHaveAttribute(
    "data-status",
    "waiting"
  )
  await expect(stage(page, "research")).toContainText("Waiting")
  // Its line, not its log, which keeps "Paused by the learner".
  await expect(stage(page, "research").locator("> div").first()).toHaveText(
    "Research, Waiting"
  )
  expect(await menu(page)).toEqual([
    "Pause build",
    "Edit request…",
    "Cancel build",
    "Delete request…",
  ])
  await closeMenu(page)

  // With b gone it runs again, in Research where it paused; its next call
  // is held so the test sees it running.
  await gate(page, { hold: "*" })
  await page.goto(`/builds/${b}`)
  await cancelHere(page)
  await page.goto(`/builds/${a}`)
  await expect(status(page)).toContainText("Building for")
  await expect(stage(page, "research")).toHaveAttribute(
    "data-status",
    "running"
  )
  await expect.poll(() => held(page)).toBe(1)
  await cancelHere(page)
})

test("with no call running, such as while waiting to retry, Pause build pauses at once with no Pausing… (FR-005) @phone", async ({
  page,
}) => {
  test.setTimeout(60_000)
  await connect(page)
  await gate(page, { fail: true })
  const a = await request(page, "How tides work, for sailing a small boat.")
  await page.goto(`/builds/${a}`)
  await expect(
    page.getByText("Retrying after a temporary problem").first()
  ).toBeVisible()
  await watchTexts(page, "[data-slot=build-status] > span", "seenStatus")
  await watchTexts(page, "[data-slot=build-indicator]", "seenIndicator")
  await choose(page, "Pause build")
  await expect(status(page)).toHaveText(/^Paused by you · after/)
  await expect(indicator(page)).toContainText("Course paused")
  expect((await seenTexts(page, "seenStatus")).join("|")).not.toContain(
    "Pausing"
  )
  expect((await seenTexts(page, "seenIndicator")).join("|")).not.toContain(
    "Pausing"
  )
  expect(await menu(page)).toEqual([
    "Continue build",
    "Edit request…",
    "Rebuild from a step…",
    "Cancel build",
    "Delete request…",
  ])
  await closeMenu(page)
  await gate(page, { fail: false })
  await cancelHere(page)
})

test("a queued build pauses at once and waits to start, for outline, lesson and checkpoint builds; Plato's pause keeps its card (B11) @phone", async ({
  page,
}, info) => {
  seed
    .holdQueue()
    .request("r-volc", "Why volcanoes erupt, for a trip to Iceland.", 5)
    .build("b-volc", "r-volc", { state: "queued" })
    .request("r-enc", "How encryption works", 4)
    .partBuild("b-lesson", "r-enc", ENC.id, "lesson", ENC.lessons[1])
    .partBuild("b-check", "r-enc", ENC.id, "checkpoint", "shared-secrets")
    .noticesShown()

  // Paused by Plato: today's card with its Continue; ⋯ has no Pause or
  // Continue.
  await page.goto("/builds/b-hold")
  await expect(alert(page)).toContainText("Paused until you continue")
  expect(await menu(page)).toEqual([
    "Edit request…",
    "Cancel build",
    "Delete request…",
  ])
  await closeMenu(page)

  await page.goto("/builds/b-volc")
  await expect(status(page)).toHaveText(/^Queued · /)
  expect(await menu(page)).toEqual([
    "Pause build",
    "Edit request…",
    "Cancel build",
    "Delete request…",
  ])
  await closeMenu(page)
  await choose(page, "Pause build")
  await expect(status(page)).toHaveText("Paused by you · waiting to start")
  await expect(alert(page)).toHaveCount(0)
  // No rebuild: no step has started (B11).
  expect(await menu(page)).toEqual([
    "Continue build",
    "Edit request…",
    "Cancel build",
    "Delete request…",
  ])
  await shot(page, info, "B11-paused-waiting-to-start-menu")
  await closeMenu(page)
  await shot(page, info, "B11-paused-waiting-to-start")
  await choose(page, "Continue build")
  await expect(status(page)).toHaveText(/^Queued · /)

  for (const id of ["b-lesson", "b-check"]) {
    await page.goto(`/builds/${id}`)
    await expect(status(page)).toHaveText(/^Queued · /)
    expect(await menu(page)).toEqual(["Pause build", "Cancel build"])
    await closeMenu(page)
    await choose(page, "Pause build")
    await expect(status(page)).toHaveText("Paused by you · waiting to start")
    await expect(alert(page)).toHaveCount(0)
    expect(await menu(page)).toEqual(["Continue build", "Cancel build"])
    await closeMenu(page)
    expect(seed.builds().find((x) => x.id === id)).toMatchObject({
      state: "paused",
      pause_reason: "learner",
    })
  }
})

test("an action that fails says Couldn't reach Plato and changes nothing; one on a build that changed says so @phone", async ({
  page,
}) => {
  seed
    .holdQueue()
    .request("r-volc", "Why volcanoes erupt, for a trip to Iceland.", 5)
    .build("b-volc", "r-volc", { state: "queued" })
    .noticesShown()
  await page.goto("/builds/b-volc")
  await expect(status(page)).toHaveText(/^Queued · /)

  // The server can't be reached: the toast, and the build as it was.
  await page.route("**/builds/b-volc", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue()
  )
  await choose(page, "Pause build")
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Couldn't reach Plato. Try again." })
  ).toBeVisible()
  await expect(status(page)).toHaveText(/^Queued · /)
  expect(seed.builds().find((x) => x.id === "b-volc")?.state).toBe("queued")
  expect(await menu(page)).toEqual([
    "Pause build",
    "Edit request…",
    "Cancel build",
    "Delete request…",
  ])
  await closeMenu(page)
  await page.unrouteAll()

  // Paused, then cancelled in another tab while this page still offers
  // Continue: the stream is cut so the page cannot know.
  await choose(page, "Pause build")
  await expect(status(page)).toHaveText("Paused by you · waiting to start")
  await page.route("**/api/builds/events**", (route) => route.abort())
  await page.reload()
  await expect(status(page)).toHaveText("Paused by you · waiting to start")
  seed.cancelBuild("b-volc")
  await choose(page, "Continue build")
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "This build changed. Check it and try again." })
  ).toBeVisible()
  await expect(status(page)).toHaveText("Cancelled")
  expect(seed.builds().find((x) => x.id === "b-volc")?.state).toBe("cancelled")
})

test("Pause build on a build that changed meanwhile says This build changed @phone", async ({
  page,
}) => {
  seed
    .holdQueue()
    .request("r-volc", "Why volcanoes erupt, for a trip to Iceland.", 5)
    .build("b-volc", "r-volc", { state: "queued" })
    .noticesShown()
  await page.route("**/api/builds/events**", (route) => route.abort())
  await page.goto("/builds/b-volc")
  await expect(status(page)).toHaveText(/^Queued · /)
  seed.cancelBuild("b-volc")
  await choose(page, "Pause build")
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "This build changed. Check it and try again." })
  ).toBeVisible()
  await expect(status(page)).toHaveText("Cancelled")
})
