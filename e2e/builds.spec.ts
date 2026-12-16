import { expect, test, type Page } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { LEAP, Seed } from "./seed"

// US2 · Request a course and follow it (tasks T008; spec FR-005–FR-009,
// FR-014–FR-016, FR-020): requests saved while disconnected, live progress
// on the build page, notices on return to the shell, and a connected request
// that builds. Seeded builds are ones
// the server's runner leaves alone (`Seed.build`).

let seed: Seed
test.beforeEach(async () => {
  seed = new Seed().reset()
  await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
})
test.afterEach(() => {
  seed.reset().close()
})

const builds = (page: Page) => page.getByRole("region", { name: "Builds" })
const requests = (page: Page) => page.getByRole("region", { name: "Requests" })
const tiles = (region: ReturnType<typeof builds>) =>
  region.locator("[data-slot=request-tile]")

test("a request saved while disconnected can be built later from ⋯", async ({
  page,
}) => {
  seed.request("r-open", "Climate tipping points for a non-scientist", 5)
  await page.goto("/")
  const open = tiles(requests(page)).filter({ hasText: "Climate" })
  await expect(open).toContainText("Not started")

  // Not connected: the same dialog as New request, and nothing builds (FR-007).
  await open.getByRole("button", { name: "Request actions" }).click()
  await page.getByRole("menuitem", { name: "Build course" }).click()
  const dialog = page.getByRole("alertdialog", {
    name: "Fix your ChatGPT connection",
  })
  await expect(dialog).toContainText("Your request is saved")
  await dialog.getByRole("link", { name: "Go to Settings" }).click()
  await expect(page).toHaveURL("/settings")
  await page.goto("/")
  await expect(builds(page)).toHaveCount(0)
  await expect(open).toContainText("Not started")
})

test("Today and Library show builds in queue order, and the shell indicates the front one @phone", async ({
  page,
}) => {
  seed.buildQueue()
  seed.noticesShown()
  for (const path of ["/", "/library"]) {
    await page.goto(path)
    const rows = tiles(builds(page))
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText("How mRNA vaccines work")
    await expect(rows.nth(0)).toContainText("Paused")
    await expect(rows.nth(1)).toContainText("Queued")
  }
  // Every shell page indicates the work (FR-014).
  const indicator = page
    .locator("[data-slot=build-indicator]")
    .filter({ visible: true })
  await expect(indicator).toHaveText(/Course paused.*\+1 more/)
  // The paused light is a filled amber dot, not the building one (#69, WF-F1).
  const dot = indicator.locator("span[aria-hidden]")
  await expect(dot).toHaveAttribute("data-state", "paused")
  await expect(dot).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
  await expect(dot).not.toHaveCSS("background-color", "rgb(47, 111, 222)")
  await expect(dot).toHaveCSS("animation-name", "none")
  await indicator.click()
  await expect(page).toHaveURL("/builds/b-mrna")
})

test("the build page shows the stages, the pause and its recovery", async ({
  page,
}) => {
  seed.buildQueue()
  seed.noticesShown()
  await page.goto("/builds/b-mrna")
  await expect(
    page.getByRole("heading", { level: 1, name: "How mRNA vaccines work" })
  ).toBeVisible()
  await expect(page.locator("[data-slot=build-status]")).toContainText(
    "Paused after"
  )
  // The usage limit: the same message, Manage usage first (FR-012, WF-D2).
  const alert = page.locator("main [data-slot=build-alert]")
  await expect(alert.getByRole("heading")).toHaveText("Usage limit reached")
  await expect(alert).toContainText("Your progress is saved")
  await expect(
    alert.getByRole("link", { name: /Manage usage/ })
  ).toHaveAttribute("href", "https://chatgpt.com/settings/usage")
  await expect(
    alert.getByRole("button", { name: "Continue build" })
  ).toBeVisible()

  // Six stages in order; a passed stage opens its result (FR-015).
  const stages = page.locator("[data-slot=build-stages] > li")
  await expect(stages).toHaveCount(6)
  await expect(stages.nth(0)).toContainText("Key questions")
  await expect(stages.nth(0)).toContainText("3 questions")
  await stages.nth(0).locator("summary").click()
  await expect(stages.nth(0)).toContainText("Q2?")
  await expect(stages.nth(2)).toHaveAttribute("data-status", "paused")
  await expect(stages.nth(2)).toContainText("Found 9 sources")
  await expect(stages.nth(5)).toContainText("Waiting")

  // The queued build: Cancel build confirms, then restores Not started.
  await page.goto("/builds/b-stoic")
  await expect(page.locator("main [data-slot=build-alert]")).toContainText(
    "Queued"
  )
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Cancel build" }).click()
  const confirm = page.getByRole("alertdialog", { name: "Cancel this build?" })
  await expect(confirm).toContainText("Usage so far still counts")
  await confirm.getByRole("button", { name: "Cancel build" }).click()
  await expect(page.locator("main [data-slot=build-alert]")).toContainText(
    "Cancelled"
  )
  // The page stays available after the build ends (FR-016).
  await expect(page.locator("[data-slot=build-stages] > li")).toHaveCount(6)
  await page.goto("/")
  await expect(tiles(builds(page))).toHaveCount(1)
  await expect(
    tiles(requests(page)).filter({ hasText: "Stoic" })
  ).toContainText("Not started")
})

test("ended builds: Ready opens the course; a failed course build offers no start-over (v1.4 D60, D63)", async ({
  page,
}) => {
  seed
    .request("r-done", "Why do we have leap years", 40)
    .request("r-fail", "History of Rome in an afternoon", 30)
    .request("r-no", "Fix my Wi-Fi", 20)
    .build("b-done", "r-done", {
      state: "done",
      stage: "publish",
      courseId: LEAP.id,
    })
    .build("b-fail", "r-fail", {
      state: "not_built",
      stage: "check",
      stageStatus: "failed",
      attempts: 3,
      notBuiltReason: "Some claims still didn't match their sources",
    })
    .build("b-no", "r-no", {
      state: "not_built",
      stage: "key_questions",
      stageStatus: "failed",
      notBuiltReason: "A support request, not a topic to learn.",
    })
    .noticesShown()

  await page.goto("/builds/b-done")
  const alert = page.locator("main [data-slot=build-alert]")
  await expect(alert.getByRole("heading")).toHaveText(`${LEAP.title} is ready`)
  await alert.getByRole("link", { name: "Open course" }).click()
  await expect(page).toHaveURL(new RegExp(`/courses/${LEAP.id}`))

  // A Not built row opens its build page (WF-C1).
  await page.goto("/")
  await tiles(requests(page)).filter({ hasText: "Rome" }).click()
  await expect(page).toHaveURL("/builds/b-fail")
  // A pre-v1.2 course build: Start over is gone and it gets no rebuild
  // (B4; D60): only the rephrase hint (Known gaps).
  await expect(alert.getByRole("heading")).toHaveText("Not built")
  await expect(alert).toContainText("Some claims still didn't match")
  await expect(alert).toContainText("Try rephrasing it as a")
  await expect(alert.getByRole("button")).toHaveCount(0)
  // Its request has no course, so ⋯ holds Delete request… (T012, D51),
  // and Edit request…, which rebuilds any Not built build (v1.5 table B).
  await page.getByRole("button", { name: "Build actions" }).click()
  await expect(page.getByRole("menuitem")).toHaveText([
    "Edit request…",
    "Delete request…",
  ])
  await page.keyboard.press("Escape")

  // A declined request offers no start-over (Edge Cases).
  await page.goto("/builds/b-no")
  await expect(alert.getByRole("heading")).toHaveText("Not built")
  await expect(alert.getByRole("button", { name: "Start over" })).toHaveCount(0)
})

test("the build page previews a long request and shows a short one in full (#61) @phone", async ({
  page,
}) => {
  const url = `https://example.com/${"a".repeat(300)}`
  const long = [
    "How the Roman Republic became an empire.",
    `I read ${url} and got lost.`,
    ...Array.from({ length: 10 }, (_, i) => `- Point ${i + 1}`),
  ].join("\n")
  seed
    .request("r-long", long, 30)
    .request("r-short", "History of Rome in an afternoon", 20)
    .build("b-long", "r-long", {
      state: "not_built",
      stage: "check",
      stageStatus: "failed",
      notBuiltReason: "Some claims still didn't match their sources",
    })
    .build("b-short", "r-short", {
      state: "not_built",
      stage: "check",
      stageStatus: "failed",
      notBuiltReason: "Some claims still didn't match their sources",
    })
    .noticesShown()

  await page.goto("/builds/b-long")
  await page.getByText("Your request", { exact: true }).click()
  const more = page.getByRole("button", { name: "Show full request" })
  await expect(more).toHaveAttribute("aria-expanded", "false")
  // A long unbroken string wraps instead of widening the page.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true)
  await more.click()
  await expect(page.getByText("- Point 10")).toBeVisible()
  await page.getByRole("button", { name: "Show less" }).click()

  await page.goto("/builds/b-short")
  await page.getByText("Your request", { exact: true }).click()
  await expect(
    page.getByText("History of Rome in an afternoon").last()
  ).toBeVisible()
  await expect(more).toHaveCount(0)
})

test("a long request that fits has no toggle; at a width where it doesn't, it has", async ({
  page,
}) => {
  // Over 480 characters in 6 lines or fewer on a computer, more on a phone.
  seed
    .request("r-wide", "How tides work, in plain words. ".repeat(16).trim())
    .build("b-wide", "r-wide", {
      state: "not_built",
      stage: "check",
      stageStatus: "failed",
      notBuiltReason: "Some claims still didn't match their sources",
    })
    .noticesShown()
  await page.goto("/builds/b-wide")
  await page.getByText("Your request", { exact: true }).click()
  const text = page.locator("p", { hasText: "How tides work, in plain" }).last()
  const more = page.getByRole("button", { name: "Show full request" })
  const lines = () =>
    text.evaluate((p) =>
      Math.round(p.clientHeight / parseFloat(getComputedStyle(p).lineHeight))
    )
  await expect(text).toBeVisible()
  expect(await lines()).toBeLessThanOrEqual(6)
  await expect(more).toBeHidden()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(more).toBeVisible()
  expect(await lines()).toBe(6)
  await more.click()
  expect(await lines()).toBeGreaterThan(6)
})

test("notices show once on the next shell visit, across tabs (FR-014, SC-004)", async ({
  page,
  context,
}) => {
  seed.buildQueue()
  seed
    .request("r-leap", "Why do we have leap years", 40)
    .build("b-done", "r-leap", { state: "done", courseId: LEAP.id })
  await page.goto("/library")
  const toast = page.locator("[data-sonner-toast]")
  await expect(
    toast.filter({ hasText: "How mRNA vaccines work is paused" })
  ).toBeVisible()
  await expect(toast.filter({ hasText: "is ready" })).toBeVisible()
  await toast
    .filter({ hasText: "is ready" })
    .getByRole("button", { name: "Open course" })
    .click()
  await expect(page).toHaveURL(new RegExp(`/courses/${LEAP.id}`))

  // Acknowledged: a second tab and a reload never show them again.
  const other = await context.newPage()
  await other.goto("/")
  await expect(tiles(builds(other))).toHaveCount(2)
  await other.waitForTimeout(2000)
  await expect(other.locator("[data-sonner-toast]")).toHaveCount(0)
  await other.close()
})

test("a connected request builds to Ready: its outline publishes, then Lesson 1 builds by itself (T009, FR-020; v1.2 FR-002, D38, D39)", async ({
  page,
}) => {
  // The server builds every request from the leap-years fixture with the
  // scripted model (PLATO_BUILDER_FIXTURE), through the real stages, the
  // display check in headless Chromium, and in-app publication.
  test.setTimeout(150_000)
  seed.chatgpt({ offerSeen: true })
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await page
    .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
    .getByRole("button", { name: "Got it" })
    .click()

  await page.goto("/new")
  // Connected: the entry point says whose plan it uses (FR-005).
  // Within main: a page still streaming holds a hidden copy outside it.
  await expect(
    page.locator("#main [data-slot=plan-usage]").getByText("Using ChatGPT plan")
  ).toBeVisible()
  await page
    .getByLabel("What do you want to learn, and why?")
    .fill("Why we have leap years, for a curious adult. About an hour.")
  await page.getByRole("button", { name: "Build course" }).click()
  await expect(page).toHaveURL("/")

  // The outline publishes first, and the course is Ready (v1.2 FR-002).
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "leap years" })
      .filter({ hasText: "is ready" })
  ).toBeVisible({ timeout: 90_000 })

  // Lesson 1 builds by itself (D39), on its own stages through the display
  // check, and its notice names it (D45).
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Lesson 1:" })
      .filter({ hasText: "is ready" })
  ).toBeVisible({ timeout: 90_000 })

  // The published course is Ready, and its first lesson starts.
  await page.goto("/")
  await expect(page.getByText(`${LEAP.title} is ready`)).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Start Lesson 1" })
  ).toBeVisible()
})
