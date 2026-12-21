import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

// v2.1 SC-001's one exception: a page that is not found, drawn with scripts
// off, answers 404 and shows no English at all (the maintainer's pick: it may
// be blank until scripts run). Next's own "404: This page could not be found"
// would fail this.

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}
test.afterEach(() => setStored("en"))
test.use({ javaScriptEnabled: false })

for (const path of ["/nowhere", "/lesson/zzz", "/subject/zzz"])
  test(`${path} with scripts off answers 404 and shows no English`, async ({
    page,
  }) => {
    setStored("zh")
    const r = await page.goto(path)
    expect(r?.status()).toBe(404)
    // The brand name is the only Latin word the page may hold.
    const seen = (await page.locator("html").innerText()).replace(/Plato/g, "")
    expect(seen).not.toMatch(/[A-Za-z]/)
    expect((await page.title()).replace(/Plato/g, "")).not.toMatch(/[A-Za-z]/)
  })
