import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { locked } from "./auth"

// v2.1 T002, D27 and D28: the tab title of a page is B13's line in the saved
// language, the not-found pages and the unlock page included. Whether Next 16 takes a title from a not-found file was not
// known, so this is the first thing T002 builds. The titles are B13's.

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}

test.afterEach(() => setStored("en"))

const PAGES = [
  { name: "Today", path: "/", en: "Plato", zh: "Plato" },
  {
    name: "Settings, Preferences",
    path: "/settings/preferences",
    en: "Settings · Plato",
    zh: "设置 · Plato",
  },
  {
    name: "Settings, Connections",
    path: "/settings/connections",
    en: "Settings · Plato",
    zh: "设置 · Plato",
  },
] as const

for (const c of PAGES)
  for (const lang of ["en", "zh"] as const)
    test(`${c.name} has its title in ${lang}`, async ({ page }) => {
      setStored(lang)
      await page.goto(c.path)
      await expect(page).toHaveTitle(c[lang])
    })

test.describe("the unlock page, with no sign-in", () => {
  test.use(locked)
  test("page and both messages are in Chinese when Chinese is saved", async ({
    page,
  }) => {
    setStored("zh")
    await page.goto("/unlock")
    await expect(page.getByLabel("密码")).toBeVisible()
    // An empty passcode never leaves the browser (required); a wrong one does.
    await page.getByLabel("密码").fill("not the passcode")
    await page.getByRole("button", { name: "解锁" }).click()
    await expect(page.locator("#passcode-error")).toHaveText("密码错误")
  })
  for (const lang of ["en", "zh"] as const)
    test(`has its title in ${lang}`, async ({ page }) => {
      setStored(lang)
      await page.goto("/unlock")
      await expect(page).toHaveTitle(
        lang === "en" ? "Unlock · Plato" : "解锁 · Plato"
      )
    })
})

const CASES = [
  {
    name: "an unknown address",
    path: "/no-such-page-v21",
    en: "Page not found · Plato",
    zh: "找不到页面 · Plato",
  },
  {
    name: "an unknown lesson",
    path: "/lesson/no-such-lesson-v21",
    en: "Session not found · Plato",
    zh: "找不到这节课 · Plato",
  },
] as const

for (const c of CASES) {
  for (const lang of ["en", "zh"] as const) {
    test(`${c.name} has its title in ${lang}`, async ({ page }) => {
      setStored(lang)
      const response = await page.goto(c.path)
      expect(response?.status()).toBe(404)
      await expect(page).toHaveTitle(c[lang])
    })
  }
}
