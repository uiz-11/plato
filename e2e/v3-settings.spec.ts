import { expect, test } from "@playwright/test"

import { startPlato } from "./v3-subjects-server"

// v3 T008: the chat's Settings (wireframes G; D105, D110).

let plato: Awaited<ReturnType<typeof startPlato>>

test.beforeEach(async () => {
  plato = await startPlato()
})
test.afterEach(() => plato.close())

for (const width of [1280, 390, 320])
  test(`Settings holds the language only, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${plato.url}/chat/settings`)
    const main = page.locator("main")
    await expect(main.getByRole("heading")).toHaveText(["Settings"])
    await expect(main.getByRole("combobox", { name: "Language" })).toBeVisible()
    await expect(main.locator("select, input, textarea, button")).toHaveCount(1)
    await expect(main.getByRole("link")).toHaveCount(0)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
    ).toBeLessThanOrEqual(0)
  })

test("a language is saved at once, and one that cannot be shows its line", async ({
  page,
}) => {
  await page.goto(`${plato.url}/chat/settings`)
  const select = page.getByRole("combobox")
  await select.selectOption("zh")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("设置")
  await page.reload()
  await expect(select).toHaveValue("zh")

  await page.route("**/chat/settings", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue()
  )
  await select.selectOption("en")
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "保存失败，请重试"
  )
  await expect(select).toHaveValue("zh")
})
