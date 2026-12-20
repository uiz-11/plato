import { expect, test } from "@playwright/test"

import { E2E_PASSCODE } from "./auth"
import { Seed } from "./seed"

// US1 on a server install (tasks T005; spec FR-005): ChatGPT can't return to
// a server, so connecting explains how to connect from the learner's computer.

// The browser reaches Plato by a name other than loopback, as on a server.
// The bearer passcode stands in for the cookie, which is HTTPS-only here.
test.use({
  baseURL: `http://plato.test:${Number(process.env.E2E_PORT ?? 3100)}`,
  storageState: { cookies: [], origins: [] },
  extraHTTPHeaders: { authorization: `Bearer ${E2E_PASSCODE}` },
  launchOptions: {
    args: ["--host-resolver-rules=MAP plato.test 127.0.0.1"],
  },
})

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset().chatgpt({ offerSeen: false })
})
test.afterEach(() => {
  seed.reset().close()
})

test("the offer leads to connecting from the learner's computer @phone", async ({
  page,
}) => {
  await page.goto("/")
  await page
    .getByRole("alertdialog", {
      name: "Learn with your ChatGPT plan",
    })
    .getByRole("button", { name: /Continue with ChatGPT/ })
    .click()
  await expect(page).toHaveURL("/settings/connections")
  const panel = page.locator("[data-slot=server-connect]")
  await expect(panel).toContainText("Connect from your computer")
  await expect(panel).toContainText("npm run chatgpt:connect -- plato.test")
  await expect(panel).toContainText("can't show usage or revoke access")
  await expect(page.locator("[data-slot=connection-status]")).toHaveText(
    "Not connected"
  )
})
