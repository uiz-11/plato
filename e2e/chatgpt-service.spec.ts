import { spawn, type ChildProcess } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import { expect, test as base, type Page } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE } from "./auth"

// The ChatGPT card on the always-on service (v1.6 T005; FR-006, wireframes B):
// at the private-network address it says where to connect instead, and no
// action goes through ChatGPT's sign-in. At the computer's own address it is
// the card of today. Its own server, with `PLATO_SERVICE=1`.

const BASE = Number(process.env.E2E_PORT ?? 3100)
// One server for each of the two projects, which run side by side.
const PORTS: Record<string, number> = { desktop: BASE + 7, phone: BASE + 8 }
let PORT = 0
const FAKE = `http://127.0.0.1:${BASE + 2}`
const test = base.extend({
  baseURL: async ({}, provide, info) =>
    provide(`http://plato.test:${PORTS[info.project.name]}`),
})
test.describe.configure({ mode: "serial" })
const MAC_LINE =
  "Open the Plato app on your Mac and set up ChatGPT in its Settings."

let folder: string
let child: ChildProcess | null = null
let db: Database.Database

test.beforeAll(async ({}, info) => {
  test.setTimeout(120_000)
  PORT = PORTS[info.project.name]
  folder = mkdtempSync(join(tmpdir(), "plato-t005-"))
  mkdirSync(join(folder, "data"))
  child = spawn("node", [".next/standalone/server.js"], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      PORT: String(PORT),
      HOSTNAME: "127.0.0.1",
      PLATO_SERVICE: "1",
      PLATO_DB_PATH: join(folder, "data/plato.db"),
      PLATO_CONTENT_DIR: join(import.meta.dirname, "fixtures/content"),
      PLATO_BUILT_DIR: join(folder, "built"),
      PLATO_CREDENTIALS_DIR: join(folder, "credentials"),
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TEST_HOOKS: "1",
      PLATO_CHATGPT_FAKE_URL: FAKE,
      PLATO_TIME_ZONE: "UTC",
    },
    stdio: "ignore",
  })
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`http://127.0.0.1:${PORT}/unlock`).then(
      () => true,
      () => false
    )
    if (up) break
    await new Promise((r) => setTimeout(r, 300))
  }
  // The database is made by the first page that reads it.
  await fetch(`http://127.0.0.1:${PORT}/settings`, {
    headers: { authorization: `Bearer ${E2E_PASSCODE}` },
  })
  db = new Database(join(folder, "data/plato.db"), { fileMustExist: true })
  db.pragma("busy_timeout = 5000")
})
test.afterAll(() => {
  db?.close()
  child?.kill("SIGKILL")
  rmSync(folder, { recursive: true, force: true })
})

type Shown =
  | "not_connected"
  | "plan_usage_off"
  | "needs_reconnecting"
  | "not_eligible"
  | "connected"

/** The card's state, as the service's own database and files hold it. */
function seed(state: Shown) {
  db.exec(`
    UPDATE chatgpt_connection SET active_registration_id = NULL, offer_seen_at = ${Date.now()},
      plan_usage_first_enabled_at = ${Date.now()}, plan_notice_dismissed_at = ${Date.now()};
    DELETE FROM chatgpt_registration;
  `)
  rmSync(join(folder, "credentials"), { recursive: true, force: true })
  if (state === "not_connected") return
  const id = "11111111-1111-4111-8111-111111111111"
  const now = Date.now()
  const registration = {
    plan_usage_off: ["ready", 0],
    needs_reconnecting: ["needs_reconnecting", 1],
    not_eligible: ["not_eligible", 1],
    connected: ["ready", 1],
  }[state]
  db.prepare(
    `INSERT INTO chatgpt_registration
       (id, client_id, subject, email, name, state, plan_usage, created_at, updated_at)
     VALUES (?, ?, 'sub-1', 'sam@example.com', 'Sam', ?, ?, ?, ?)`
  ).run(id, "oaiapp_test", registration[0], registration[1], now, now)
  db.prepare("UPDATE chatgpt_connection SET active_registration_id = ?").run(id)
  mkdirSync(join(folder, "credentials"), { recursive: true, mode: 0o700 })
  writeFileSync(
    join(folder, "credentials", `${id}.json`),
    JSON.stringify({
      issuer: "https://auth.openai.com",
      subject: "sub-1",
      email: "sam@example.com",
      client_id: "oaiapp_test",
      ext_agent_host_id: "urn:uuid:00000000-0000-4000-8000-000000000000",
      id_token: null,
      access_token: "a",
      refresh_token: "r",
      token_type: "Bearer",
      expires_in: 3600,
      scopes: [],
      saved_at: new Date().toISOString(),
      earliest_refresh_at: null,
    }),
    { mode: 0o600 }
  )
}

const card = (page: Page) => page.getByRole("region", { name: "Connections" })
const menuItem = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true })

async function openMenu(page: Page) {
  await card(page).getByRole("button", { name: "ChatGPT actions" }).click()
}

const SAYS: Record<Exclude<Shown, "connected">, string | null> = {
  not_connected: null,
  plan_usage_off: "Plan usage is off. Allow it in ChatGPT to continue.",
  needs_reconnecting:
    "ChatGPT no longer accepts this account's session. Reconnect to continue.",
  not_eligible:
    "ChatGPT refused plan usage for this account or workspace. Check again or switch accounts.",
}
const BUTTON: Record<Exclude<Shown, "connected">, string | null> = {
  not_connected: null,
  plan_usage_off: null,
  needs_reconnecting: null,
  not_eligible: "Check again",
}

// Reached by a name other than loopback; the bearer passcode stands in for the
// cookie, which is HTTPS-only. The computer's own address is written out.
test.use({
  storageState: { cookies: [], origins: [] },
  extraHTTPHeaders: { authorization: `Bearer ${E2E_PASSCODE}` },
  launchOptions: {
    args: ["--host-resolver-rules=MAP plato.test 127.0.0.1"],
  },
})

test.describe("at the private-network address", () => {
  for (const state of [
    "not_connected",
    "plan_usage_off",
    "needs_reconnecting",
    "not_eligible",
  ] as const) {
    test(`${state}: the line, the Mac line and ${BUTTON[state] ?? "no button"}, no address @phone`, async ({
      page,
    }) => {
      seed(state)
      await page.goto("/settings/connections")
      const c = card(page)
      if (state === "not_connected")
        await expect(c).toContainText("Connect to learn with your ChatGPT plan")
      else await expect(c).toContainText("sam@example.com")
      const says = SAYS[state]
      if (says) await expect(c).toContainText(says)
      await expect(c.locator("[data-slot=mac-line]")).toHaveText(MAC_LINE)
      // No address, no command, no connect action.
      await expect(c).not.toContainText("plato.test")
      await expect(c).not.toContainText("npm run chatgpt:connect")
      await expect(c.locator("[data-slot=server-connect]")).toHaveCount(0)
      await expect(
        c.getByRole("button", {
          name: /Continue with ChatGPT|Allow plan usage|Reconnect/,
        })
      ).toHaveCount(0)
      const only = BUTTON[state]
      await expect(
        c.locator("div > button").filter({ hasNotText: /^$/ })
      ).toHaveCount(only ? 1 : 0)
      if (only)
        await expect(c.getByRole("button", { name: only })).toBeVisible()

      // ⋯: the same items; the four that go through ChatGPT's sign-in are
      // greyed in every state.
      await openMenu(page)
      for (const name of [
        "Switch account",
        "Continue with ChatGPT",
        "Allow plan usage",
        "Reconnect",
      ])
        await expect(menuItem(page, name)).toHaveAttribute(
          "aria-disabled",
          "true"
        )
    })
  }

  test("Not eligible: Check again and Check eligibility still work @phone", async ({
    page,
  }) => {
    seed("not_eligible")
    await page.goto("/settings/connections")
    const asked = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().includes("/settings")
    )
    await card(page).getByRole("button", { name: "Check again" }).click()
    await asked
    await openMenu(page)
    await expect(menuItem(page, "Check eligibility")).not.toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  test("connected: as today, and the four items are greyed @phone", async ({
    page,
  }) => {
    seed("connected")
    await page.goto("/settings/connections")
    await expect(card(page)).toContainText("Connected")
    await expect(card(page).locator("[data-slot=mac-line]")).toHaveCount(0)
    await openMenu(page)
    for (const name of ["Switch account", "Continue with ChatGPT"])
      await expect(menuItem(page, name)).toHaveAttribute(
        "aria-disabled",
        "true"
      )
    await expect(menuItem(page, "Disconnect")).not.toHaveAttribute(
      "aria-disabled",
      "true"
    )
  })

  test("the first-visit offer's Continue with ChatGPT opens Settings @phone", async ({
    page,
  }) => {
    seed("not_connected")
    db.exec("UPDATE chatgpt_connection SET offer_seen_at = NULL")
    await page.goto("/")
    await page
      .getByRole("alertdialog", {
        name: "Learn with your ChatGPT plan",
      })
      .getByRole("button", { name: /Continue with ChatGPT/ })
      .click()
    await expect(page).toHaveURL("/settings/connections")
    await expect(card(page).locator("[data-slot=mac-line]")).toHaveText(
      MAC_LINE
    )
  })
})

test.describe("at the computer's own address", () => {
  test("the card is as today and Continue with ChatGPT goes to the provider @phone", async ({
    page,
  }) => {
    seed("not_connected")
    await page.goto(`http://127.0.0.1:${PORT}/settings/connections`)
    const c = card(page)
    await expect(c.locator("[data-slot=mac-line]")).toHaveCount(0)
    await expect(c).toContainText("Plato gets your basic account details")
    const go = c.getByRole("button", { name: /Continue with ChatGPT/ })
    await expect(go).toBeEnabled()
    await go.click()
    // The fake provider approves and sends the learner back: connected.
    await expect(c.locator("[data-slot=connection-status]")).toHaveText(
      "Connected"
    )
  })
})
