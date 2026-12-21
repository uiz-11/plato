import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

// v2.1 SC-001's one exception: a page that is not found, asked for with no
// script run, answers 404 and carries its words in the saved language in what
// the server sends. Next streams the page into a node the browser hides until
// scripts draw it, so the words are read in the response body, not from a page
// with scripts off (whose text is empty whatever it holds). Each language is
// looked for and the other is not, so a page in the wrong language fails and
// the check is shown to see words at all.

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}
test.afterEach(() => setStored("en"))

// The shell's page (B12, the page's title line and tab title) and the
// player's (an unknown session); which route is which is Next's.
const PAGES = [
  { path: "/nowhere", en: "Page not found", zh: "找不到页面" },
  { path: "/lesson/zzz", en: "Session not found", zh: "找不到这节课" },
  { path: "/subject/zzz", en: "Page not found", zh: "找不到页面" },
] as const

for (const c of PAGES)
  for (const [saved, other] of [
    ["zh", "en"],
    ["en", "zh"],
  ] as const)
    test(`${c.path} with ${saved} saved: 404, its words in ${saved} and none in ${other}`, async ({
      request,
    }) => {
      setStored(saved)
      const r = await request.get(c.path)
      expect(r.status()).toBe(404)
      const body = await r.text()
      expect(body).toContain(c[saved])
      expect(body).not.toContain(c[other])
      // What is in the page itself, before any script, is the brand only.
      const plain = body
        .replace(/<script[\s\S]*?<\/script>/g, "")
        .replace(/<style[\s\S]*?<\/style>/g, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
      expect(plain.replace(/Plato/g, "")).not.toMatch(/[A-Za-z]/)
    })
