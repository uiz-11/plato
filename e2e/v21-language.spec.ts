import { spawn, type ChildProcess } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import Database from "better-sqlite3"
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE, locked } from "./auth"

// The language and the word list on Settings (v2.1 T001; plan: Language;
// decisions D7 to D13). The choice is reached by address only, and only with
// test hooks on, until T003.

const ROOT = join(import.meta.dirname, "..")
const PREFS = "/settings/preferences"
const HOOKS = "/api/test/language"

function stored(path = process.env.PLATO_E2E_DB_PATH!) {
  const db = new Database(path, { readonly: true })
  const r = db.prepare("SELECT language FROM settings").pluck().get() as string
  db.close()
  return r
}
function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}

async function hooks(request: APIRequestContext, body: object) {
  const r = await request.post(HOOKS, { data: body })
  expect(r.status()).toBe(200)
  return (await r.json()) as {
    fail: boolean
    hold: boolean
    waiting: number
    received: string[]
  }
}

test.beforeEach(async ({ request }) => {
  setStored("en")
  await hooks(request, { reset: true })
})
test.afterEach(async ({ request }) => {
  await hooks(request, { reset: true })
  setStored("en")
})

const select = (page: Page) => page.locator("#preferences-language")
const html = (page: Page) => page.locator("html")
const save = (page: Page) => page.getByRole("button", { name: /^(Save|保存)$/ })

test.describe("the Language select", () => {
  test("shows English, and picking 中文 changes the page at once and stays @phone", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await expect(select(page)).toHaveValue("en")
    await expect(page.getByLabel("Language")).toBeVisible()
    await expect(html(page)).toHaveAttribute("lang", "en")
    await expect(html(page)).toHaveAttribute("data-language", "en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()

    await select(page).selectOption("zh")
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()
    await expect(page.getByRole("link", { name: "偏好" })).toBeVisible()
    await expect(page.getByRole("link", { name: "连接" })).toBeVisible()
    await expect(page.getByLabel("老师对你的了解")).toBeVisible()
    await expect(page.getByLabel("教学方式")).toBeVisible()
    await expect(page.getByLabel("语言")).toHaveValue("zh")
    await expect(html(page)).toHaveAttribute("lang", "zh-Hans")
    await expect(html(page)).toHaveAttribute("data-language", "zh")
    // Both items are written in their own language, in either page language.
    await expect(select(page).locator("option")).toHaveText(["English", "中文"])
    expect(stored()).toBe("zh")

    await page.reload()
    await expect(select(page)).toHaveValue("zh")
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()

    // And the way back to English.
    await select(page).selectOption("en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    await expect(html(page)).toHaveAttribute("lang", "en")
    expect(stored()).toBe("en")
  })

  test("a second browser reads the saved language, with no sign-in for the unlock and not-found pages", async ({
    page,
    browser,
  }) => {
    await page.goto(PREFS)
    await select(page).selectOption("zh")
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()

    const other = await browser.newContext({
      baseURL: page.url().replace(/\/settings.*/, ""),
      ...locked,
    })
    const second = await other.newPage()
    await second.goto("/unlock")
    await expect(html(second)).toHaveAttribute("lang", "zh-Hans")
    await expect(html(second)).toHaveAttribute("data-language", "zh")
    await other.close()

    // A built page does not fix the language: not-found follows the saved one.
    await page.goto("/there-is-nothing-here")
    await expect(html(page)).toHaveAttribute("lang", "zh-Hans")
    await expect(html(page)).toHaveAttribute("data-language", "zh")
    setStored("en")
    await page.goto("/there-is-nothing-here")
    await expect(html(page)).toHaveAttribute("lang", "en")
    await expect(html(page)).toHaveAttribute("data-language", "en")
  })

  test("the build prerenders no page in one language", () => {
    const app = join(ROOT, ".next/standalone/.next/server/app")
    for (const f of ["_not-found.html", "unlock.html", "index.html"])
      expect(existsSync(join(app, f)), f).toBe(false)
  })

  test("the boxes keep unsaved text, and Save keeps its state", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await page.getByLabel("What your tutor knows about you").fill("not saved")
    await expect(save(page)).toBeEnabled()
    await select(page).selectOption("zh")
    await expect(page.getByLabel("老师对你的了解")).toHaveValue("not saved")
    await expect(save(page)).toBeEnabled()
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText("已保存")
    await expect(save(page)).toBeDisabled()
    // A pick after a save leaves "Saved" and the off button as they are.
    await select(page).selectOption("en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    await expect(page.getByRole("status")).toHaveText("Saved")
    await expect(save(page)).toBeDisabled()
    await expect(
      page.getByLabel("What your tutor knows about you")
    ).toHaveValue("not saved")
  })

  test("a failed save puts the select back and says so in the page's language", async ({
    page,
    request,
  }) => {
    await page.goto(PREFS)
    await hooks(request, { fail: true })
    await select(page).selectOption("zh")
    await expect(page.locator("#preferences-language-failed")).toHaveText(
      "Couldn’t save. Try again."
    )
    await expect(select(page)).toHaveValue("en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    expect(stored()).toBe("en")

    // From Chinese, the message is Chinese, and the select goes back to 中文.
    await hooks(request, { fail: false })
    await select(page).selectOption("zh")
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()
    await hooks(request, { fail: true })
    await select(page).selectOption("en")
    await expect(page.locator("#preferences-language-failed")).toHaveText(
      "保存失败，请重试"
    )
    await expect(select(page)).toHaveValue("zh")
    expect(stored()).toBe("zh")
    // A pick that works clears the message.
    await hooks(request, { fail: false })
    await select(page).selectOption("en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    await expect(page.locator("#preferences-language-failed")).toHaveCount(0)
  })

  test("two quick picks end on the last, and only the last is sent after the first answer", async ({
    page,
    request,
  }) => {
    await page.goto(PREFS)
    await hooks(request, { hold: true })
    await select(page).selectOption("zh")
    await expect.poll(async () => (await hooks(request, {})).waiting).toBe(1)
    // The select shows the pick at once; the page has not changed, nor the table.
    await expect(select(page)).toHaveValue("zh")
    await select(page).selectOption("en")
    await select(page).selectOption("zh")
    await select(page).selectOption("en")
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    expect(stored()).toBe("en")
    expect((await hooks(request, {})).received).toEqual(["zh"])

    await hooks(request, { release: true })
    // The first answer is ok; only then is the last pick sent, and held again.
    await expect
      .poll(async () => (await hooks(request, {})).received)
      .toEqual(["zh", "en"])
    await hooks(request, { hold: false })
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()
    await expect(select(page)).toHaveValue("en")
    await expect.poll(() => stored()).toBe("en")
    expect((await hooks(request, {})).received).toEqual(["zh", "en"])
    // The last pick is what a reload shows.
    await page.reload()
    await expect(select(page)).toHaveValue("en")
    await expect(html(page)).toHaveAttribute("lang", "en")
  })

  test("two quick picks that end on zh also end on zh", async ({
    page,
    request,
  }) => {
    await page.goto(PREFS)
    await hooks(request, { hold: true })
    await select(page).selectOption("zh")
    await expect.poll(async () => (await hooks(request, {})).waiting).toBe(1)
    await select(page).selectOption("en")
    await select(page).selectOption("zh")
    await hooks(request, { hold: false })
    await expect(page.getByRole("heading", { name: "设置" })).toBeVisible()
    await expect(select(page)).toHaveValue("zh")
    expect(stored()).toBe("zh")
    expect((await hooks(request, {})).received).toEqual(["zh"])
    await page.reload()
    await expect(select(page)).toHaveValue("zh")
    await expect(html(page)).toHaveAttribute("lang", "zh-Hans")
  })
})

// Without test hooks (D11, D13): no select, the action refuses, the address is
// not found and no table changes. A server of its own with the hooks off.
const PORT = Number(process.env.E2E_PORT ?? 3100) + 20
const BASE = `http://127.0.0.1:${PORT}`

/** The id Next gave the action, from the built server's manifest. */
function actionId(): string {
  const m = JSON.parse(
    readFileSync(
      join(
        ROOT,
        ".next/standalone/.next/server/server-reference-manifest.json"
      ),
      "utf8"
    )
  ) as { node: Record<string, { exportedName: string; filename: string }> }
  const id = Object.entries(m.node).find(
    ([, v]) => v.exportedName === "saveLanguage"
  )?.[0]
  if (!id) throw new Error("saveLanguage is not in the manifest")
  return id
}

for (const value of [undefined, "0"]) {
  test.describe(`with PLATO_TEST_HOOKS ${value ?? "unset"}`, () => {
    let child: ChildProcess | null = null
    let folder = ""
    let out = ""

    test.beforeEach(async () => {
      folder = mkdtempSync(join(tmpdir(), "plato-v21-lang-"))
      out = ""
      child = spawn("node", [".next/standalone/server.js"], {
        cwd: ROOT,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          PORT: String(PORT),
          HOSTNAME: "127.0.0.1",
          PLATO_DB_PATH: join(folder, "plato.db"),
          PLATO_BUILT_DIR: join(folder, "plato.db.built"),
          PLATO_PASSCODE: E2E_PASSCODE,
          PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
          PLATO_TIME_ZONE: "UTC",
          PLATO_CREDENTIALS_DIR: join(folder, "credentials"),
          ...(value === undefined ? {} : { PLATO_TEST_HOOKS: value }),
        },
        stdio: ["ignore", "pipe", "pipe"],
      })
      child.stdout!.on("data", (d) => (out += d))
      child.stderr!.on("data", (d) => (out += d))
      const deadline = Date.now() + 60_000
      for (;;) {
        if (Date.now() > deadline) throw new Error(`no start:\n${out}`)
        const up = await fetch(`${BASE}/unlock`).then(
          () => true,
          () => false
        )
        if (up) break
        await new Promise((r) => setTimeout(r, 300))
      }
    })
    test.afterEach(() => {
      child?.kill("SIGKILL")
      child = null
      rmSync(folder, { recursive: true, force: true })
    })

    test("Preferences has no Language select, the action changes nothing, the hooks are not found", async ({
      page,
    }) => {
      const db = join(folder, "plato.db")
      await page.goto(`${BASE}${PREFS}`)
      // A new database offers the ChatGPT plan first; send it away.
      await page.getByRole("button", { name: "Not now" }).click()
      await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible(
        { timeout: 20_000 }
      )
      await expect(page.locator("select")).toHaveCount(0)
      await expect(page.getByLabel("Language")).toHaveCount(0)
      const tables = () => {
        const d = new Database(db, { readonly: true })
        const r = JSON.stringify(d.prepare("SELECT * FROM settings").all())
        d.close()
        return r
      }
      const before = tables()
      const call = await page.request.post(`${BASE}${PREFS}`, {
        headers: {
          "Next-Action": actionId(),
          "Content-Type": "text/plain;charset=UTF-8",
        },
        data: '["zh"]',
      })
      expect(call.status()).not.toBe(200)
      expect(stored(db)).toBe("en")
      expect(tables()).toBe(before)
      for (const method of ["GET", "POST"] as const) {
        const r = await page.request.fetch(`${BASE}${HOOKS}`, {
          method,
          data: method === "POST" ? { fail: true } : undefined,
        })
        expect(r.status(), method).toBe(404)
      }
      expect(tables()).toBe(before)
      await page.goto(`${BASE}${PREFS}`)
      await expect(html(page)).toHaveAttribute("lang", "en")
    })
  })
}
