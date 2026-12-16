import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { expect, test, type Page, type TestInfo } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { Seed } from "./seed"

// Rebuild from a step… and its dialog (v1.4 T008; FR-006, FR-007;
// wireframes B4, B5, B8; decisions D60–D64). A running build uses the
// server's fixture builder, whose model calls the test holds through the
// builder gate (lib/builds/builder-gate.ts).

const GATE = "/api/test/builder-gate"
/** Screenshots for the design walk-through, outside the repo. */
const SHOTS = process.env.PLATO_E2E_SHOTS
const STALE = "This build changed. Check it and try again."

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
  await gate(page, { hold: null, fail: false, release: true })
  seed.reset().close()
})

async function gate(
  page: Page,
  body: { hold?: string | null; fail?: boolean; release?: true }
) {
  const res = await page.request.post(GATE, { data: body })
  expect(res.ok()).toBe(true)
}

const held = async (page: Page) =>
  ((await (await page.request.get(GATE)).json()) as { held: number }).held

async function shot(page: Page, info: TestInfo, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS.replace(/^~/, homedir()), { recursive: true })
  await page.waitForTimeout(400)
  await page.screenshot({
    path: join(
      SHOTS.replace(/^~/, homedir()),
      `${name}-${info.project.name}.png`
    ),
  })
}

const status = (page: Page) =>
  page.locator("[data-slot=build-status] > span").first()
const alert = (page: Page) => page.locator("main [data-slot=build-alert]")
const stage = (page: Page, s: string) =>
  page.locator(`[data-slot=build-stages] > li[data-stage=${s}]`)
const dialog = (page: Page) =>
  page.getByRole("alertdialog", { name: "Rebuild from which step?" })
const toast = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text })

async function menu(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "Build actions" }).click()
  const items = page.getByRole("menuitem")
  await expect(items.first()).toBeVisible()
  return (await items.allInnerTexts()).map((t) => t.trim())
}

/** The menu's items: each one's height and the space to the next (layout px, not the opening animation's). */
async function itemBoxes(page: Page) {
  return page.getByRole("menuitem").evaluateAll((els) => {
    const r = els.map((e) => ({
      top: (e as HTMLElement).offsetTop,
      height: (e as HTMLElement).offsetHeight,
    }))
    return r.map((b, i) => ({
      height: b.height,
      below: i + 1 < r.length ? r[i + 1].top - (b.top + b.height) : null,
    }))
  })
}

async function openRebuild(page: Page) {
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Rebuild from a step…" }).click()
  await expect(dialog(page)).toBeVisible()
  // Focus lands on the chosen radio once the dialog has opened.
  await expect(dialog(page).getByRole("radio", { checked: true })).toBeFocused()
}

/** The dialog's radios: name, checked, and the words beside them. */
async function radios(page: Page) {
  const rows = dialog(page).locator("label")
  const out: string[] = []
  for (let i = 0; i < (await rows.count()); i++)
    out.push(
      (await rows.nth(i).innerText()).replace(/\s+/g, " ").trim() +
        ((await rows.nth(i).getByRole("radio").isChecked()) ? " (chosen)" : "")
    )
  return out
}

const snapshot = () => seed.buildRows()

/** A Not built outline build of "How tides work", failed at `at`. */
function failedTides(
  at: "research" | "publish" = "research",
  workspace = true
) {
  seed
    .request("r-tides", "How tides work, for sailing a small boat.", 30)
    .build("b-tides", "r-tides", {
      state: "not_built",
      targetKind: "outline",
      workspace,
      stage: at,
      attempts: 3,
      notBuiltReason: "3 claims didn't match their sources",
      results: {
        key_questions: {
          questions: ["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"],
          policies: [],
        },
        scope: { lessons: ["L1", "L2", "L3", "L4"] },
        research: { sources: [] },
      },
    })
    .noticesShown()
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

test("a failed outline build has no card and no Try again; ⋯ opens the dialog with the failed step chosen and focused (B4, B5, B8) @phone", async ({
  page,
}, info) => {
  failedTides()
  await page.goto("/builds/b-tides")

  // B4: the status line and the failed step say it; no card, no button.
  await expect(status(page)).toHaveText(
    "Not built · stopped at Research after 3 tries"
  )
  await expect(stage(page, "research")).toContainText("Failed · try 3 of 3")
  await expect(stage(page, "research")).toContainText(
    "The sources for this course didn't pass Plato's checks; you can edit your request or rebuild it from a step."
  )
  // The technical reason is not on the page (FR-010).
  await expect(page.getByText("3 claims didn't match")).toHaveCount(0)
  await expect(alert(page)).toHaveCount(0)
  for (const name of ["Start over", "Try again"])
    await expect(page.getByRole("button", { name })).toHaveCount(0)
  await shot(page, info, "B4-failed-at-research")
  expect(await menu(page)).toEqual([
    "Edit request…",
    "Rebuild from a step…",
    "Delete request…",
  ])
  await page.getByRole("menuitem", { name: "Rebuild from a step…" }).click()

  // B5: only started steps, with their results, and the plan line.
  await expect(dialog(page)).toBeVisible()
  expect(await radios(page)).toEqual([
    "Key questions passed · 5 questions",
    "Scope passed · 4 lessons",
    "Research failed (chosen)",
  ])
  await expect(dialog(page)).toContainText("This uses your ChatGPT plan again.")
  await expect(dialog(page)).not.toContainText(/Keeps|Replaces/)
  const research = dialog(page).getByRole("radio", { name: /Research/ })
  await expect(research).toBeFocused()
  await expect(
    dialog(page).getByRole("button", { name: "Rebuild from Research" })
  ).toBeVisible()

  // Arrow keys move the choice; the button names it.
  await page.keyboard.press("ArrowUp")
  const scope = dialog(page).getByRole("radio", { name: /Scope/ })
  await expect(scope).toBeChecked()
  await expect(scope).toBeFocused()
  const action = dialog(page).getByRole("button", {
    name: "Rebuild from Scope",
  })
  await expect(action).toBeVisible()
  await shot(page, info, "B5-B8-rebuild-dialog")

  if (info.project.name === "phone") {
    // B8: 44 px rows; the buttons stack full width, the action on top.
    // After the dialog's zoom-in.
    await page.waitForTimeout(300)
    for (const box of await Promise.all(
      (await dialog(page).locator("label").all()).map((l) => l.boundingBox())
    ))
      expect(box!.height).toBeGreaterThanOrEqual(44)
    const top = await action.boundingBox()
    const not = await dialog(page)
      .getByRole("button", { name: "Not now" })
      .boundingBox()
    expect(top!.y).toBeLessThan(not!.y)
    expect(Math.round(top!.width)).toBe(Math.round(not!.width))
  }
})

test("after a failed Publish, Research is chosen and Publish is not listed", async ({
  page,
}) => {
  failedTides("publish")
  await page.goto("/builds/b-tides")
  await openRebuild(page)
  expect(await radios(page)).toEqual([
    "Key questions passed · 5 questions",
    "Scope passed · 4 lessons",
    "Research passed · 0 sources (chosen)",
  ])
  await expect(
    dialog(page).getByRole("radio", { name: /Publish/ })
  ).toHaveCount(0)
})

test("with the build's files gone, only Key questions is offered and chosen (D61)", async ({
  page,
}) => {
  failedTides("research", false)
  await page.goto("/builds/b-tides")
  await openRebuild(page)
  await expect(
    dialog(page).getByRole("radio", { name: /Key questions/ })
  ).toBeChecked()
  expect(await radios(page)).toEqual([
    "Key questions passed · 5 questions (chosen)",
  ])
  await expect(
    dialog(page).getByRole("button", { name: "Rebuild from Key questions" })
  ).toBeVisible()
})

test("Not now and Esc close the dialog and write nothing @phone", async ({
  page,
}) => {
  failedTides()
  await page.goto("/builds/b-tides")
  const before = snapshot()

  await openRebuild(page)
  await page.keyboard.press("ArrowUp")
  await dialog(page).getByRole("button", { name: "Not now" }).click()
  await expect(dialog(page)).toHaveCount(0)

  // Opened again, it starts from the failed step, not the last choice.
  await openRebuild(page)
  await expect(
    dialog(page).getByRole("radio", { name: /Research/ })
  ).toBeChecked()
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toHaveCount(0)

  expect(snapshot()).toBe(before)
  expect(seed.builds()).toHaveLength(1)
})

test("a paused build is rebuilt from Scope only on confirm, which opens the new build; cancelling it says the request stays saved (D62, D64) @phone", async ({
  page,
}) => {
  test.setTimeout(120_000)
  await connect(page)
  await gate(page, { hold: "find sources" })
  await page.goto("/new")
  const text = "How tides work, for sailing a small boat."
  await page.getByLabel("What do you want to learn, and why?").fill(text)
  await page.getByRole("button", { name: "Build course" }).click()
  await expect(page).toHaveURL("/")
  const old = seed.builds()[0].id
  await expect.poll(() => held(page)).toBe(1)

  // Paused by the learner in Research.
  await page.goto(`/builds/${old}`)
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Pause build" }).click()
  await gate(page, { release: true })
  await expect(status(page)).toHaveText(/^Paused by you · /)
  expect(await menu(page)).toEqual([
    "Continue build",
    "Edit request…",
    "Rebuild from a step…",
    "Cancel build",
    "Delete request…",
  ])
  await page.getByRole("menuitem", { name: "Rebuild from a step…" }).click()

  // The step it paused in is chosen.
  await expect(dialog(page)).toBeVisible()
  expect(await radios(page)).toEqual([
    expect.stringMatching(/^Key questions passed · \d+ questions?$/),
    expect.stringMatching(/^Scope passed · \d+ lessons?$/),
    "Research paused (chosen)",
  ])
  await page.keyboard.press("ArrowUp")
  // Nothing is queued while the dialog is open.
  const before = snapshot()
  await page.waitForTimeout(500)
  expect(snapshot()).toBe(before)
  expect(seed.builds()).toHaveLength(1)

  await dialog(page).getByRole("button", { name: "Rebuild from Scope" }).click()
  await expect(page).not.toHaveURL(`/builds/${old}`)
  const fresh = seed.builds().find((b) => b.id !== old)!
  await expect(page).toHaveURL(`/builds/${fresh.id}`)
  await expect(toast(page, "Your course is building.")).toBeVisible()
  await expect(stage(page, "key_questions")).toHaveAttribute(
    "data-status",
    "passed"
  )
  expect(seed.builds().find((b) => b.id === old)?.state).toBe("cancelled")

  // The paused build points to its rebuild (D64).
  await page.goto(`/builds/${old}`)
  await expect(alert(page)).toContainText("This request was built again.")
  await expect(
    alert(page).getByRole("link", { name: "built again" })
  ).toHaveAttribute("href", `/builds/${fresh.id}`)

  // Cancelling the rebuild: no Not built result to go back to (D64).
  await page.goto(`/builds/${fresh.id}`)
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Cancel build" }).click()
  const confirm = page.getByRole("alertdialog", { name: "Cancel this build?" })
  await expect(confirm).toContainText(
    "Your request stays saved to build later."
  )
  await confirm.getByRole("button", { name: "Cancel build" }).click()
  await expect(status(page)).toHaveText("Cancelled")
  await expect(alert(page)).toContainText(
    "Your request is saved to build later."
  )
  await expect(alert(page)).not.toContainText("Not built")
})

test("refusals: no connection opens its dialog; a build rebuilt meanwhile says it changed; an unreachable server keeps the dialog (D62) @phone", async ({
  page,
}) => {
  failedTides()
  seed.holdQueue()
  await page.route("**/api/builds/events**", (route) => route.abort())
  await page.goto("/builds/b-tides")

  // Not connected: the connection dialog, and nothing queued.
  await openRebuild(page)
  await dialog(page)
    .getByRole("button", { name: "Rebuild from Research" })
    .click()
  await expect(
    page.getByRole("alertdialog", { name: "Fix your ChatGPT connection" })
  ).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  expect(seed.builds().map((b) => b.id)).toEqual(["b-tides", "b-hold"])

  // The server can't be reached: the dialog stays with its choice.
  await page.route("**/builds/b-tides", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue()
  )
  await openRebuild(page)
  await page.keyboard.press("ArrowUp")
  await dialog(page).getByRole("button", { name: "Rebuild from Scope" }).click()
  await expect(toast(page, "Couldn't reach Plato. Try again.")).toBeVisible()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByRole("radio", { name: /Scope/ })).toBeChecked()
  await page.keyboard.press("Escape")
  await page.unroute("**/builds/b-tides")

  // Rebuilt from another tab: the page didn't know; confirming says so.
  seed.build("b-again", "r-tides", { state: "queued", targetKind: "outline" })
  await openRebuild(page)
  await dialog(page)
    .getByRole("button", { name: "Rebuild from Research" })
    .click()
  await expect(toast(page, STALE)).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  await expect(
    alert(page).getByRole("link", { name: "built again" })
  ).toHaveAttribute("href", "/builds/b-again")
  expect(seed.builds()).toHaveLength(3)
})

test("cancelling a rebuild of a build that rebuilt a Not built one goes back to that Not built result (D64)", async ({
  page,
}) => {
  failedTides()
  seed
    .holdQueue()
    .build("b-paused", "r-tides", {
      state: "paused",
      pauseReason: "learner",
      targetKind: "outline",
      stage: "scope",
      startOverOf: "b-tides",
    })
    .cancelBuild("b-paused")
    .build("b-rebuild", "r-tides", {
      state: "queued",
      targetKind: "outline",
      startOverOf: "b-paused",
    })
  await page.goto("/builds/b-rebuild")
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Cancel build" }).click()
  const confirm = page.getByRole("alertdialog", { name: "Cancel this build?" })
  await expect(confirm).toContainText(
    "Your request goes back to its earlier Not built result."
  )
  await confirm.getByRole("button", { name: "Cancel build" }).click()
  await expect(status(page)).toHaveText("Cancelled")
  await expect(
    alert(page).getByRole("link", { name: "earlier Not built result" })
  ).toHaveAttribute("href", "/builds/b-tides")
})

test("on a phone the build page's ⋯ items are 44 px tall with no space between them (v1.6 B2b) @phone", async ({
  page,
}, info) => {
  test.skip(!info.project.name.includes("phone"), "a phone's menu")
  failedTides()
  await page.goto("/builds/b-tides")
  await page.getByRole("button", { name: "Build actions" }).click()
  await expect(page.getByRole("menuitem").first()).toBeVisible()
  const boxes = await itemBoxes(page)
  expect(boxes.length).toBeGreaterThan(2)
  // The only space is a separator's, between groups (B2b).
  const separators = await page.getByRole("separator").count()
  expect(boxes.filter((b) => b.below).length).toBe(separators)
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44)
})
