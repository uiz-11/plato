import { mkdirSync } from "node:fs"
import { dirname } from "node:path"

import { chromium, type FullConfig } from "@playwright/test"

import { E2E_PASSCODE, STORAGE_STATE } from "./auth"
import { Seed } from "./seed"

// Unlocks once and stores the cookie, so every spec starts unlocked (§10.1).
// Specs that test the gate itself opt out with `test.use(locked)`. The
// ChatGPT offer starts answered on both servers, so it covers no page; the
// connection spec asks for it again.
export default async function globalSetup(config: FullConfig) {
  for (const path of [
    process.env.PLATO_E2E_DB_PATH,
    process.env.PLATO_E2E_EMPTY_DB_PATH,
  ]) {
    const seed = new Seed(path)
    seed.chatgpt({ offerSeen: true }).close()
  }
  const { baseURL } = config.projects[0].use
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ baseURL })
    await page.goto("/unlock")
    await page.getByLabel("Passcode").fill(E2E_PASSCODE)
    await page.getByRole("button", { name: "Unlock" }).click()
    await page.waitForURL("/")
    mkdirSync(dirname(STORAGE_STATE), { recursive: true })
    await page.context().storageState({ path: STORAGE_STATE })
  } finally {
    await browser.close()
  }
}
