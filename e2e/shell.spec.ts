import { expect, test } from "@playwright/test"

// The app shell: a sidebar on desktop; on phone, bottom tabs for Subjects and
// Settings and a "+" in the header (v3 wireframes B).
test("shows the shell navigation for the viewport @phone", async ({
  page,
  isMobile,
}) => {
  await page.goto("/")
  await expect(page).toHaveURL("/")
  const nav = page.getByRole("navigation", { name: "Main" })
  await expect(nav).toHaveCount(1)
  await expect(nav.getByRole("link", { name: "Subjects" })).toHaveAttribute(
    "aria-current",
    "page"
  )
  // Settings is under the sidebar on a computer, a tab on a phone.
  await expect(
    page.getByRole("link", { name: "Settings", exact: true })
  ).toBeVisible()
  await expect(page.getByText("Library")).toHaveCount(0)

  const newRequest = page.getByRole("button", { name: "New subject" })
  await expect(newRequest).toBeVisible()
  // A new subject is an action, not a nav destination: the header "+" on
  // phone, a button under the nav on desktop.
  await expect(nav.getByRole("button", { name: "New subject" })).toHaveCount(0)
  const box = await newRequest.boundingBox()
  if (isMobile) {
    expect(box?.width).toBeGreaterThanOrEqual(44)
    expect(box?.height).toBeGreaterThanOrEqual(44)
  }
  // No horizontal scroll at either width.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  )
  expect(overflow).toBe(false)
})

test("unknown URLs 404 inside the shell @phone", async ({ page }) => {
  const res = await page.goto("/no-such-page")
  expect(res?.status()).toBe(404)
  await expect(
    page.getByRole("heading", { level: 1, name: "Page not found" })
  ).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
  await page.getByRole("link", { name: "Back to Subjects" }).click()
  await expect(page).toHaveURL("/")
})
