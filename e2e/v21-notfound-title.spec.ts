import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

// v2.1 T002, D28: the tab title of the two not-found pages comes from the
// saved language. Whether Next 16 takes a title from a not-found file was not
// known, so this is the first thing T002 builds. The titles are B13's.

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}

test.afterEach(() => setStored("en"))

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
