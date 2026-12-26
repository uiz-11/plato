import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

// v2.1 T002: the shell and Subjects in Chinese, with no subject (v2.1 D20, D25).

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}
test.afterEach(() => setStored("en"))

test("Subjects, the navigation and the theme button are in Chinese @phone", async ({
  page,
}) => {
  setStored("zh")
  await page.goto("/")
  await expect(page).toHaveTitle("Plato")
  await expect(
    page.getByRole("heading", { level: 1, name: "课程" })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "新建课程" })).toBeVisible()
  // Both navs exist; the one the screen shows is named, the other is hidden.
  await expect(page.getByRole("navigation", { name: "主导航" })).toBeVisible()
  await expect(page.getByRole("link", { name: /设置/ }).first()).toBeAttached()
  await expect(
    page.getByRole("button", { name: /切换到(深|浅)色/ }).first()
  ).toBeAttached()
})

test("in English they are in English", async ({ page }) => {
  setStored("en")
  await page.goto("/")
  await expect(
    page.getByRole("heading", { level: 1, name: "Subjects" })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "New subject" })).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible()
})
