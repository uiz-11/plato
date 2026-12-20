import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { defineConfig, devices } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE, STORAGE_STATE } from "./e2e/auth"

const root = import.meta.dirname
// Workers re-evaluate this file, so fix the DB path once per run and hand it
// down through the environment.
// Each database has a folder of its own: the upgrade looks beside the database
// for the folders of v1.6's courses, so a shared temporary folder is not safe.
process.env.PLATO_E2E_DB_PATH ??= join(
  mkdtempSync(join(tmpdir(), "plato-e2e-")),
  "plato.db"
)
process.env.PLATO_E2E_EMPTY_DB_PATH ??= join(
  mkdtempSync(join(tmpdir(), "plato-e2e-empty-")),
  "plato.db"
)

const port = Number(process.env.E2E_PORT ?? 3100)
const baseURL = `http://127.0.0.1:${port}`
// A second server with no published course, for Today's first run (WF-A2):
// `emptyBaseURL` in e2e/auth.ts. Cookies ignore the port, so the stored cookie
// unlocks it too.
const emptyPort = port + 1
// The fake ChatGPT provider (e2e/fake-chatgpt.ts).
const fakePort = port + 2

// e2e runs against the standalone server, as in production (§10.1).
// Build first: `npm run build`.
export default defineConfig({
  testDir: join(root, "e2e"),
  globalSetup: join(root, "e2e/global-setup.ts"),
  globalTeardown: join(root, "e2e/global-teardown.ts"),
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  // Every spec starts unlocked (global setup); `test.use(locked)` opts out.
  use: { baseURL, storageState: STORAGE_STATE, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      // Journeys 2, 4 and 7 and the axe spec also run on a phone. Tag them @phone.
      name: "phone",
      grep: /@phone/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: "npx tsx e2e/fake-chatgpt.ts",
      cwd: root,
      url: `http://127.0.0.1:${fakePort}/__test`,
      reuseExistingServer: false,
      env: { FAKE_CHATGPT_PORT: String(fakePort) },
    },
    // Builds every request from the leap-years fixture (T009).
    server(port, process.env.PLATO_E2E_DB_PATH, "e2e/fixtures/content", {
      PLATO_BUILDER_FIXTURE: "leap-years",
    }),
    server(
      emptyPort,
      process.env.PLATO_E2E_EMPTY_DB_PATH,
      "e2e/fixtures/empty-content"
    ),
  ],
})

function server(
  port: number,
  dbPath: string | undefined,
  content: string,
  extra: Record<string, string> = {}
) {
  if (!dbPath) throw new Error("No e2e database path")
  return {
    command: "node .next/standalone/server.js",
    cwd: root,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      PLATO_DB_PATH: dbPath,
      PLATO_CONTENT_DIR: join(root, content),
      // Its own empty built catalog, not one shared in the temp folder.
      PLATO_BUILT_DIR: `${dbPath}.built`,
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TEST_HOOKS: "1",
      PLATO_CREDENTIALS_DIR: `${dbPath}.credentials`,
      PLATO_CHATGPT_FAKE_URL: `http://127.0.0.1:${fakePort}`,
      // e2e/seed.ts computes learning days in UTC; never inherit the shell's.
      PLATO_TIME_ZONE: "UTC",
      ...extra,
    },
  }
}
