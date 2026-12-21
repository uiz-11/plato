import { expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { Seed } from "./seed"

// v2.1 T002: Settings → Connections in Chinese (v2.1 D29, B8), not connected.

function setStored(language: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare("UPDATE settings SET language = ?").run(language)
  db.close()
}
// Not connected, whatever an earlier spec left.
test.beforeEach(() => new Seed().reset().close())
test.afterEach(() => setStored("en"))

test("the card, its menu and the disconnect dialog are in Chinese @phone", async ({
  page,
}) => {
  setStored("zh")
  await page.goto("/settings/connections")
  await expect(page).toHaveTitle("设置 · Plato")
  await expect(page.getByText("未连接").first()).toBeVisible()
  await expect(
    page.getByText(
      "Plato 会获取你的账号基本信息（如邮箱和头像），并可申请使用你的套餐，但看不到你的 ChatGPT 对话。"
    )
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "使用 ChatGPT 登录" }).first()
  ).toBeVisible()
  await page.getByRole("button", { name: "ChatGPT 操作" }).click()
  for (const item of ["管理用量", "切换账号", "检测是否可用", "断开连接"])
    await expect(page.getByRole("menuitem", { name: item })).toBeVisible()
  // Nothing in the menu is left in English.
  await expect(page.getByRole("menu")).not.toContainText(
    /Manage usage|Switch account|Disconnect|Reconnect/
  )
})

test("in English it reads as before", async ({ page }) => {
  setStored("en")
  await page.goto("/settings/connections")
  await page.getByRole("button", { name: "ChatGPT actions" }).click()
  await expect(
    page.getByRole("menuitem", { name: "Switch account" })
  ).toBeVisible()
})

// B8's line for an account with neither an address nor a name, and B14's name
// of the toast region (the library adds its shortcut after it).
for (const [lang, account, region] of [
  ["zh", "ChatGPT 账号", "通知 alt+T"],
  ["en", "ChatGPT account", "Notifications alt+T"],
] as const)
  test(`an account with no address or name is "${account}", and the toast region is "${region}"`, async ({
    page,
  }) => {
    new Seed().connected().close()
    const db = new Database(process.env.PLATO_E2E_DB_PATH!)
    db.pragma("busy_timeout = 5000")
    db.prepare(
      "UPDATE chatgpt_registration SET email = NULL, name = NULL"
    ).run()
    db.close()
    setStored(lang)
    await page.goto("/settings/connections")
    await expect(page.getByText(account, { exact: true }).first()).toBeVisible()
    await expect(page.locator(`section[aria-label="${region}"]`)).toHaveCount(1)
  })
