import { expect, test, type Page } from "@playwright/test"

import { LANGUAGE_SAMPLES, RUST } from "../test/code-samples"
import { axe, tapTargets } from "./audit"

// v3 T005: code colours and Copy (FR-004; SC-003's lines on code), on the
// test page: the chat itself comes with T004.

const copy = (page: Page, id = "wide") =>
  page.locator(`#${id} .plato-code-bar button`)

/** The distinct text colours of a block's code, the text's own left out. */
function colours(page: Page, id: string): Promise<string[]> {
  return page.locator(`#${id} .plato-code pre`).evaluate((pre) => {
    const own = getComputedStyle(pre).color
    const found = [...pre.querySelectorAll("span")].map(
      (s) => getComputedStyle(s).color
    )
    return [...new Set(found)].filter((c) => c !== own)
  })
}

/** The contrast of each colour of a block against the block's own ground. */
function contrasts(page: Page, list: string[]): Promise<number[]> {
  return page.locator("#wide .plato-code").evaluate((frame, inks) => {
    const canvas = document.createElement("canvas").getContext("2d")!
    const lum = (colour: string) => {
      canvas.fillStyle = colour
      canvas.fillRect(0, 0, 1, 1)
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) => {
        const c = v / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ground = lum(getComputedStyle(frame).backgroundColor)
    return inks.map((ink) => {
      const l = lum(ink)
      return (Math.max(l, ground) + 0.05) / (Math.min(l, ground) + 0.05)
    })
  }, list)
}

test("each language is coloured; none and an unknown name are not", async ({
  page,
}) => {
  await page.goto("/test/code")
  for (const name of Object.keys(LANGUAGE_SAMPLES))
    expect((await colours(page, `lang-${name}`)).length, name).toBeGreaterThan(
      0
    )
  for (const id of ["plain", "unknown"]) {
    await expect(page.locator(`#${id} pre`)).toBeVisible()
    expect(await colours(page, id), id).toEqual([])
    await expect(page.locator(`#${id} .plato-code-bar > span`)).toHaveText("")
    await expect(copy(page, id)).toHaveText("Copy")
  }
  await expect(page.locator("#lang-shell .plato-code-bar > span")).toHaveText(
    "Terminal"
  )
})

test("a variable in a string keeps the text's colour; a class's name is a type", async ({
  page,
}) => {
  await page.goto("/test/code")
  const ink = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => getComputedStyle(el).color)
  const text = await ink("#parts pre")
  expect(await ink("#parts .hljs-string")).not.toBe(text)
  expect(await ink("#parts .hljs-subst")).toBe(text)
  expect(await ink("#parts .hljs-title.class_")).toBe(
    await ink("#wide .hljs-type")
  )
})

for (const scheme of ["light", "dark"] as const)
  test(`five colours, each at least 4.5 to 1, in ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto("/test/code")
    await expect(page.locator("html")).toHaveClass(new RegExp(scheme))
    const inks = await colours(page, "wide")
    expect(inks).toHaveLength(5)
    for (const c of await contrasts(page, inks))
      expect(c).toBeGreaterThanOrEqual(4.5)
  })

test("a wide line scrolls inside its block, fading while there is more", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto("/test/code")
  const frame = page.locator("#wide .plato-code")
  const pre = frame.locator("pre")
  await expect(frame).toHaveAttribute("data-more", "true")
  expect(
    await pre.evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeGreaterThan(0)
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(320)
  await expect(pre).toHaveAttribute("tabindex", "0")
  const fade = () =>
    frame.evaluate((el) => getComputedStyle(el, "::after").backgroundImage)
  expect(await fade()).toContain("linear-gradient")
  expect(await axe(page)).toEqual([])
  await pre.evaluate((el) => el.scrollTo({ left: el.scrollWidth }))
  await expect(frame).not.toHaveAttribute("data-more")
  expect(await fade()).toBe("none")
  // At the end, a narrower window brings more to the right: it fades again.
  await page.setViewportSize({ width: 300, height: 700 })
  await expect(frame).toHaveAttribute("data-more", "true")
  // Room enough, with no scroll or new code: the fade goes.
  await pre.evaluate((el) => el.scrollTo({ left: 0 }))
  await expect(frame).toHaveAttribute("data-more", "true")
  await page.setViewportSize({ width: 1200, height: 700 })
  await page.locator("main").evaluate((el) => (el.style.maxWidth = "1100px"))
  await expect(frame).not.toHaveAttribute("data-more")
  await expect(pre).not.toHaveAttribute("tabindex")
  // A block that fits neither fades nor takes a tab stop.
  const short = page.locator("#lang-rust .plato-code")
  await expect(short).not.toHaveAttribute("data-more")
  await expect(short.locator("pre")).not.toHaveAttribute("tabindex")
})

test("code that widens inside its box begins to fade", async ({ page }) => {
  await page.goto("/test/code")
  const frame = page.locator("#lang-rust .plato-code")
  await expect(frame).toBeVisible()
  await expect(frame).not.toHaveAttribute("data-more")
  // As a late font does: the box keeps its width.
  await page.addStyleTag({ content: "#lang-rust code { min-width: 900px }" })
  await expect(frame).toHaveAttribute("data-more", "true")
  await expect(frame.locator("pre")).toHaveAttribute("tabindex", "0")
})

test("Copy by keyboard takes the whole block and says so for 2 s", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto("/test/code")
  await expect(copy(page)).toHaveText("Copy")
  await page.keyboard.press("Tab")
  await expect(copy(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(copy(page)).toHaveText("Copied")
  // A second press starts the 2 s again.
  await page.waitForTimeout(1200)
  await page.keyboard.press("Enter")
  const at = Date.now()
  await page.waitForTimeout(1200)
  expect(await copy(page).textContent()).toBe("Copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RUST)
  await expect(copy(page)).toHaveText("Copy", { timeout: 4000 })
  expect(Date.now() - at).toBeGreaterThan(1500)
})

test("@phone the page passes the audit, and Copy is 44 by 44", async ({
  page,
}) => {
  await page.goto("/test/code")
  await expect(copy(page)).toBeVisible()
  expect(await axe(page)).toEqual([])
  expect(await tapTargets(page)).toEqual([])
  // The bar stays as low as the wireframes draw it.
  const bar = await page.locator("#wide .plato-code-bar").boundingBox()
  expect(bar!.height).toBeLessThanOrEqual(32)
})

for (const [how, breakIt] of [
  [
    "the browser refuses it",
    () => {
      navigator.clipboard.writeText = () => {
        document.body.dataset.asked = "yes"
        return Promise.reject(new DOMException("no", "NotAllowedError"))
      }
    },
  ],
  [
    "the page has no clipboard",
    () => {
      Object.defineProperty(navigator, "clipboard", {
        get: () => {
          document.body.dataset.asked = "yes"
          return undefined
        },
      })
    },
  ],
] as const)
  test(`never says Copied when ${how}`, async ({ page }) => {
    await page.goto("/test/code")
    await page.evaluate(breakIt)
    await copy(page).click()
    // The press got as far as the clipboard.
    await expect(page.locator("body")).toHaveAttribute("data-asked", "yes")
    await page.waitForTimeout(500)
    expect(await copy(page).textContent()).toBe("Copy")
  })

test("drawing again keeps a block's scroll, focus and Copied", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto("/test/code")
  const pre = page.locator("#wide pre")
  await copy(page).focus()
  await page.keyboard.press("Enter")
  await expect(copy(page)).toHaveText("Copied")
  await pre.evaluate((el) => (el.scrollLeft = 60))
  // A click from the page's script does not take the focus.
  await page.locator("#redraw").evaluate((el: HTMLButtonElement) => el.click())
  await expect(page.locator("#wide .drawn-1")).toBeVisible()
  expect(await copy(page).textContent()).toBe("Copied")
  await expect(copy(page)).toBeFocused()
  expect(await pre.evaluate((el) => el.scrollLeft)).toBe(60)
})
