import { rmSync } from "node:fs"

import { expect, test, type Page } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { ratingsReady } from "./rating"
import { LEAP, Seed } from "./seed"

// US1 · Connect my ChatGPT plan (tasks T005; spec FR-001–FR-005, SC-001),
// against the fake provider (e2e/fake-chatgpt.ts): the first-visit offer,
// cancelled and declined consent, the first-use notice, a cancelled switch
// and disconnect, and that learning uses none of the plan (SC-006, T014).
// A server install is in chatgpt-server.spec.ts.

type Control = {
  reset?: boolean
  consent?: "approve" | "deny" | "no_plan_usage"
  account?: { sub: string; email: string }
}

/** Scripts the learner's next choices on ChatGPT. */
async function onChatGPT(control: Control) {
  const res = await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify(control),
  })
  expect(res.ok).toBe(true)
}

const connections = (page: Page) =>
  page.getByRole("region", { name: "Connections" })
const status = (page: Page) =>
  connections(page).locator("[data-slot=connection-status]")
const message = (page: Page) => connections(page).getByRole("status")

/** How many model requests the provider has had, over the whole run. */
async function modelRequests(): Promise<number> {
  const res = await fetch(fakeChatGPTURL)
  expect(res.ok).toBe(true)
  return ((await res.json()) as { responses: number }).responses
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

/** Opens the ⋯ menu and picks an item. */
async function menu(page: Page, item: string) {
  await page.getByRole("button", { name: "ChatGPT actions" }).click()
  await page.getByRole("menuitem", { name: item }).click()
}

const notice = (page: Page) =>
  page.getByRole("alertdialog", { name: "You're using your ChatGPT plan" })

/**
 * Back from ChatGPT: Settings, with focus on the ChatGPT heading (WF-G), or
 * first the one-time notice when plan usage was just enabled.
 */
async function returned(
  page: Page,
  says: string,
  { firstUse = false }: { firstUse?: boolean } = {}
) {
  await expect(page).toHaveURL("/settings")
  if (firstUse) {
    await expect(notice(page)).toContainText("counts toward your ChatGPT plan")
    await notice(page).getByRole("button", { name: "Got it" }).click()
    await expect(notice(page)).toHaveCount(0)
  } else
    await expect(
      page.getByRole("heading", { name: "ChatGPT", exact: true })
    ).toBeFocused()
  await expect(message(page)).toHaveText(says)
}

async function connect(page: Page) {
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await returned(page, "Connected to ChatGPT.", { firstUse: true })
  await expect(message(page)).toHaveClass(/sr-only/)
}

let seed: Seed
test.beforeEach(async ({ request }) => {
  await request.post("/api/test/clock", { data: { days: 0 } })
  seed = new Seed().reset().chatgpt({ offerSeen: false })
  await onChatGPT({ reset: true })
})
// The server is shared by every spec, so never leave its clock moved.
test.afterEach(async ({ request }) => {
  try {
    await request.post("/api/test/clock", { data: { days: 0 } })
  } finally {
    seed.reset().close()
  }
})

test("first visit: cancelled consent, then connected with the notice once @phone", async ({
  page,
}) => {
  await page.goto("/")
  const offer = page.getByRole("alertdialog", {
    name: "Build courses with your ChatGPT plan",
  })
  await expect(offer).toContainText("can't see your ChatGPT conversations")

  await onChatGPT({ consent: "deny" })
  await offer.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await returned(page, "ChatGPT sign-in was cancelled. Nothing changed.")
  await expect(status(page)).toHaveText("Not connected")

  // The offer was answered; it doesn't come back.
  await page.goto("/")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(offer).toHaveCount(0)

  await onChatGPT({ consent: "approve" })
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await returned(page, "Connected to ChatGPT.", { firstUse: true })
  await expect(status(page)).toHaveText("Connected")
  await expect(connections(page)).toContainText("learner@example.com")
  await expect(
    connections(page).getByRole("link", { name: /Manage usage/ })
  ).toHaveAttribute("href", "https://chatgpt.com/settings/usage")
  await expect(connections(page)).toContainText("Using ChatGPT plan")

  // Shown once (SC-001).
  await page.reload()
  await expect(status(page)).toHaveText("Connected")
  await expect(notice(page)).toHaveCount(0)
})

test("declined plan usage shows Plan usage off, then allows it (US1 scenario 2)", async ({
  page,
}) => {
  await onChatGPT({ consent: "no_plan_usage" })
  await page.goto("/settings")
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /Continue with ChatGPT/ })
    .click()
  await returned(page, "Signed in. Plan usage stays off until you allow it.")
  await expect(status(page)).toHaveText("Plan usage off")
  await expect(connections(page)).not.toContainText("Using ChatGPT plan")

  await onChatGPT({ consent: "approve" })
  await connections(page)
    .getByRole("button", { name: "Allow plan usage" })
    .click()
  await returned(page, "Connected to ChatGPT.", { firstUse: true })
  await expect(status(page)).toHaveText("Connected")
})

test("a cancelled switch keeps the active account", async ({ page }) => {
  seed.chatgpt({ offerSeen: true })
  await connect(page)

  await onChatGPT({
    consent: "deny",
    account: { sub: "user-work", email: "work@example.com" },
  })
  await menu(page, "Switch account")
  const picker = page.getByRole("dialog", { name: "Switch account" })
  await picker.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await returned(page, "ChatGPT sign-in was cancelled. Nothing changed.")
  await expect(connections(page)).toContainText("learner@example.com")
  await expect(status(page)).toHaveText("Connected")

  // Signing in without plan usage doesn't switch either (FR-004).
  await onChatGPT({ consent: "no_plan_usage" })
  await menu(page, "Switch account")
  await picker.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await returned(
    page,
    "Plan usage wasn't allowed, so your current account stays active."
  )
  await expect(connections(page)).toContainText("learner@example.com")
})

test("disconnect keeps published courses usable (US1 scenario 3) @phone", async ({
  page,
}) => {
  seed.chatgpt({ offerSeen: true })
  await connect(page)

  await menu(page, "Disconnect")
  const confirm = page.getByRole("alertdialog", { name: "Disconnect ChatGPT?" })
  await expect(confirm).toContainText("courses stay")
  await confirm.getByRole("button", { name: "Disconnect" }).click()
  await expect(message(page)).toHaveText(
    "Disconnected. Your courses stay available."
  )
  await expect(status(page)).toHaveText("Not connected")
  // Read out, not shown: the header already says it (#60).
  await expect(message(page)).toHaveClass(/sr-only/)

  await page.goto(`/courses/${LEAP.id}/syllabus`)
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "leap years"
  )
  await page.goto("/")
  await page
    .getByRole("button", { name: /^Start/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/session\//)
})

test("a restore without tokens reconnects the same account", async ({
  page,
}) => {
  seed.chatgpt({ offerSeen: true })
  await connect(page)
  // A restore brings back the database but never the credentials.
  rmSync(`${process.env.PLATO_E2E_DB_PATH}.credentials`, {
    recursive: true,
    force: true,
  })
  await page.reload()
  await expect(status(page)).toHaveText("Not connected")

  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  const picker = page.getByRole("dialog", { name: "Choose a ChatGPT account" })
  await picker.getByRole("button", { name: /learner@example\.com/ }).click()
  await returned(page, "Connected to ChatGPT.")
  expect(seed.chatgptRegistrations()).toBe(1)
})

test("a lesson, its reviews and the checkpoint use none of the plan (SC-006)", async ({
  page,
}) => {
  seed.chatgpt({ offerSeen: true })
  await connect(page)
  const before = await modelRequests()
  const next = () => page.getByRole("button", { name: "Next" }).click()
  const sure = () =>
    page
      .getByRole("group", { name: "How sure are you?" })
      .getByRole("button", { name: "Sure", exact: true })
      .click()

  // The lesson: guesses, brief, recall, its exercises, answers.
  await page.goto(`/courses/${LEAP.id}/syllabus`)
  await page.getByRole("button", { name: "Start Lesson 1" }).click()
  await page.getByText("About 120 years").click()
  await page.getByRole("button", { name: "Lock in guess" }).click()
  await expect(
    page.getByRole("heading", { name: "Guess 2 of 2 · It's fine to be wrong" })
  ).toBeVisible()
  await page.getByText("No", { exact: true }).click()
  await page.getByRole("button", { name: "Lock in guess" }).click()
  await page.getByRole("button", { name: "Done reading" }).click()
  await page
    .getByRole("textbox", { name: "What do you remember?" })
    .fill("a year of seasons is a bit over 365 days")
  await page.getByRole("button", { name: "Check" }).click()
  await page
    .getByRole("checkbox", { name: /^The seasons repeat every/ })
    .click()
  await page
    .getByRole("button", { name: "Practice what you missed (2)" })
    .click()
  await page.getByText("It moves earlier by about 8 days").click()
  await sure()
  await next()
  await page
    .getByRole("textbox", {
      name: "Explain why 2000 was a leap year but 1900 was not.",
    })
    .fill("century years need to divide by 400")
  await page.getByRole("button", { name: "Submit" }).click()
  // Rated once (v1.4 FR-004); the rating moves on.
  await ratingsReady(page, "Your answer was")
  await page.getByRole("button", { name: "Partly right" }).click()
  await expect(
    page.getByRole("heading", { name: "Lesson 1 complete" })
  ).toBeVisible()
  await page
    .getByRole("button", { name: "Exit session, progress saved" })
    .click()
  await expect(page).toHaveURL(`/courses/${LEAP.id}/syllabus`)

  // Two days on, all three concepts are due, then the checkpoint.
  const moved = await page.request.post("/api/test/clock", {
    data: { days: 2 },
  })
  expect(moved.ok()).toBe(true)
  await page.goto("/")
  await page.getByRole("button", { name: "Start session" }).click()
  for (let n = 1; n <= 3; n++) {
    await expect(
      page.getByRole("heading", { name: `Review ${n} of 3 · ${LEAP.title}` })
    ).toBeVisible()
    await page.getByRole("button", { name: "Show answer" }).click()
    await ratingsReady(page)
    await page.getByRole("button", { name: "Remembered" }).click()
  }
  await page
    .getByRole("textbox", { name: "Type the missing word" })
    .fill("2400")
  await sure()
  await next()
  await page.getByRole("radio", { name: "97" }).click()
  await sure()
  await next()
  await page.getByText("It dropped ten days at once").click()
  await sure()
  await next()
  await page
    .getByRole("textbox", {
      name: "In one sentence, why does the calendar need leap years at all?",
    })
    .fill("the seasons take 365.24 days so the calendar drifts")
  await page.getByRole("button", { name: "Submit" }).click()
  await page
    .getByRole("checkbox", {
      name: "The year of seasons is not a whole number of days",
    })
    .click()
  await next()
  await expect(
    page.getByRole("heading", { name: "Module 1 checkpoint" })
  ).toBeVisible()

  expect((await modelRequests()) - before).toBe(0)
  await page.goto("/settings")
  await expect(status(page)).toHaveText("Connected")
})

test("on a phone the ChatGPT ⋯ items are 44 px tall with no space between them (v1.6 B2b) @phone", async ({
  page,
}, info) => {
  test.skip(!info.project.name.includes("phone"), "a phone's menu")
  seed.chatgpt({ offerSeen: true })
  await connect(page)
  await page.getByRole("button", { name: "ChatGPT actions" }).click()
  await expect(page.getByRole("menuitem").first()).toBeVisible()
  const boxes = await itemBoxes(page)
  expect(boxes.length).toBeGreaterThan(5)
  // The only space is a separator's, between groups (B2b).
  const separators = await page.getByRole("separator").count()
  expect(boxes.filter((b) => b.below).length).toBe(separators)
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44)
})
