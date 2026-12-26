import { expect, test, type Page } from "@playwright/test"

import { seed, startPlato } from "./v3-subjects-server"

// Wireframes B, "Messages at the bottom".

let plato: Awaited<ReturnType<typeof startPlato>>
test.beforeEach(async () => {
  plato = await startPlato()
  seed(plato.db, "rust", "Rust", Date.now())
  seed(plato.db, "es", "Spanish", Date.now() - 1000)
})
test.afterEach(() => plato.close())

const DELETED = "Deleted “Rust”."
const FAILED = "Couldn’t add a subject. Try again."
// An array retries while the one before still fades; well under the 4 s, so
// that one which only timed out does not pass.
const SOON = { timeout: 2_000 }
const toasts = (page: Page) => page.locator("[data-sonner-toast]")
// One that was taken away stays in the page while it fades.
const up = (page: Page) =>
  page.locator('[data-sonner-toast][data-removed="false"]')
const plus = (page: Page) =>
  page.getByRole("button", { name: "New subject" }).first()
const settings = (page: Page) =>
  page.getByRole("link", { name: "Settings" }).first()
const failAdd = (page: Page) =>
  page.route("**/api/chat", (r) => r.fulfill({ status: 500, body: "no" }))

async function deleteRust(page: Page) {
  await page.goto(`${plato.url}/chat/chat-rust`)
  await page.getByRole("button", { name: "Subject actions" }).click()
  await page.getByRole("menuitem", { name: "Delete subject…" }).click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete subject" })
    .click()
}

/** From the left and the bottom, once it has slid in. */
async function expectPlace(page: Page, width: number) {
  const place = async () => {
    const box = (await up(page).boundingBox())!
    return [box.x, box.width, 800 - box.y - box.height].map(Math.round)
  }
  if (width >= 768)
    return expect.poll(place).toEqual([256 + (width - 256 - 356) / 2, 356, 24])
  const tabs = (await page.locator("[data-slot=phone-tabs]").boundingBox())!
  await expect
    .poll(place)
    .toEqual([16, width - 32, Math.round(800 - tabs.y) + 16])
}

for (const width of [1280, 700, 390, 320]) {
  test(`“Deleted” is at the bottom, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await deleteRust(page)
    await expect(up(page)).toHaveText([DELETED], SOON)
    await expectPlace(page, width)
  })

  test(`“deleted elsewhere” is at the bottom, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${plato.url}/chat/chat-rust`)
    await expect(page.getByRole("textbox")).toBeVisible()
    await page.request.post(`${plato.url}/api/subjects/rust/delete`)
    await expect(up(page)).toHaveText(
      ["This subject was deleted on another device or tab."],
      SOON
    )
    await expectPlace(page, width)
  })
}

test("one at a time, of either kind, and it stays over to Settings", async ({
  page,
}) => {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route("**/api/subjects/rust/delete", async (route) => {
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  await failAdd(page)
  await page.goto(`${plato.url}/`)
  await page.locator('main a[href="/chat/chat-rust"]').click()
  await page.getByRole("button", { name: "Subject actions" }).click()
  await page.getByRole("menuitem", { name: "Delete subject…" }).click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete subject" })
    .click()
  await page.goBack()
  await plus(page).click()
  await expect(up(page)).toHaveText([FAILED], SOON)
  // The delete's answer comes while that one shows, and takes its place.
  release()
  await expect(up(page)).toHaveText([DELETED], SOON)
  await settings(page).click()
  await expect(page).toHaveURL(`${plato.url}/settings`)
  await expect(up(page)).toHaveText([DELETED], SOON)
})

for (const [how, leave] of [
  ["+", (page: Page) => plus(page).click()],
  [
    "opening a subject",
    (page: Page) => page.locator('main a[href="/chat/chat-es"]').click(),
  ],
] as const)
  test(`“Deleted” goes at once on ${how}`, async ({ page }) => {
    // Never answered, so nothing else takes its place.
    await page.route("**/api/chat", () => {})
    await deleteRust(page)
    await expect(up(page)).toHaveText([DELETED], SOON)
    await leave(page)
    await expect(toasts(page)).toHaveCount(0, { timeout: 1_500 })
  })

test("a delete answered while another chat is open says nothing, then or later", async ({
  page,
}) => {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route("**/api/subjects/rust/delete", async (route) => {
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  await page.goto(`${plato.url}/`)
  await page.locator('main a[href="/chat/chat-rust"]').click()
  await page.getByRole("button", { name: "Subject actions" }).click()
  await page.getByRole("menuitem", { name: "Delete subject…" }).click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete subject" })
    .click()
  await page.goBack()
  await page.locator('main a[href="/chat/chat-es"]').click()
  await expect(page).toHaveURL(`${plato.url}/chat/chat-es`)
  const answered = page.waitForResponse("**/api/subjects/rust/delete")
  release()
  await answered
  await page.waitForTimeout(500)
  // Counted once: a retried assertion would pass when a message times out.
  expect(await toasts(page).count()).toBe(0)
  await page.goBack()
  await expect(page).toHaveURL(`${plato.url}/`)
  await page.waitForTimeout(500)
  expect(await toasts(page).count()).toBe(0)
})

test("a failure shows after a subject was opened and left again", async ({
  page,
}) => {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  await page.route("**/api/chat", async (route) => {
    await held
    await route.fulfill({ status: 500, body: "no" })
  })
  await page.goto(`${plato.url}/`)
  await plus(page).click()
  await page.locator('main a[href="/chat/chat-es"]').click()
  await expect(page).toHaveURL(`${plato.url}/chat/chat-es`)
  await page.goBack()
  await expect(page).toHaveURL(`${plato.url}/`)
  release()
  await expect(up(page)).toHaveText([FAILED], SOON)
})
