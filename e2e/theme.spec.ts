import { expect, test, type Page } from "@playwright/test"

import { axe, isPhone, tapTargets } from "./audit"
import { STORAGE_STATE } from "./auth"
import { Seed } from "./seed"

// The light and dark button next to Settings (v1.6 FR-011, SC-006).

type Look = "light" | "dark"
const other = (look: Look): Look => (look === "light" ? "dark" : "light")

let seed: Seed
test.beforeEach(async ({ page }) => {
  seed = new Seed().reset()
  // Every frame's look, from the first one that has a body.
  await page.addInitScript(() => {
    const ctx = new OffscreenCanvas(1, 1).getContext("2d")!
    const w = window as unknown as { look: () => string; looks: string[] }
    w.look = () => {
      ctx.fillStyle = getComputedStyle(document.body).backgroundColor
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      if (Math.min(r, g, b) > 200) return "light"
      return Math.max(r, g, b) < 50 ? "dark" : `${r},${g},${b}`
    }
    w.looks = []
    const frame = () => {
      if (document.body) w.looks.push(w.look())
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
})
test.afterEach(() => {
  seed.reset().close()
})

/** Light or dark, read from the colour the page is drawn on. */
const look = (page: Page) =>
  page.evaluate(() => (window as unknown as { look: () => string }).look())
const button = (page: Page, to: Look) =>
  page.getByRole("button", { name: `Switch to ${to}`, exact: true })
const settings = (page: Page) =>
  page.getByRole("link", { name: "Settings", exact: true })

/** The page has this look, and its button offers the other one. */
async function expectLook(page: Page, is: Look) {
  await expect.poll(() => look(page)).toBe(is)
  await expect(button(page, other(is))).toBeVisible()
  await expect(button(page, is)).toHaveCount(0)
}

/** Reloads, and checks that no frame had the other look. */
async function reloadAs(page: Page, is: Look) {
  // Before any of Plato's script files has come, the look is right already.
  let held = 0
  await page.route(/\/_next\/static\/.*\.js/, (route) => {
    held++
    return route.abort()
  })
  await page.reload()
  expect(held).toBeGreaterThan(0)
  expect(await look(page)).toBe(is)
  await page.unrouteAll()

  await page.reload({ waitUntil: "networkidle" })
  await expectLook(page, is)
  const looks = await page.evaluate(
    () => (window as unknown as { looks: string[] }).looks
  )
  expect(looks.length).toBeGreaterThan(3)
  expect([...new Set(looks)]).toEqual([is])
}

/** Marks the page, so that a reload shows: it takes the mark away. */
const mark = (page: Page) =>
  page.evaluate(() => void Object.assign(window, { marked: true }))
const marked = (page: Page) => page.evaluate(() => "marked" in window)

for (const device of ["light", "dark"] as const) {
  const chosen = other(device)

  test.describe(`on a ${device} device`, () => {
    test.use({ colorScheme: device })

    test(`Plato follows a ${device} device until the button is pressed @phone`, async ({
      page,
    }) => {
      await page.goto("/")
      await expectLook(page, device)
      await reloadAs(page, device)
      await mark(page)
      await page.emulateMedia({ colorScheme: chosen })
      await expectLook(page, chosen)
      await page.emulateMedia({ colorScheme: device })
      await expectLook(page, device)
      expect(await marked(page)).toBe(true)
    })

    test(`a press on a ${device} device stays, and a second one follows the device again @phone`, async ({
      page,
    }) => {
      await page.goto("/")
      await button(page, chosen).click()
      await expectLook(page, chosen)
      await reloadAs(page, chosen)

      // The device changes to the chosen look and back.
      await mark(page)
      for (const scheme of [chosen, device]) {
        await page.emulateMedia({ colorScheme: scheme })
        await page.waitForFunction(
          (dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark,
          scheme === "dark"
        )
        await page.waitForTimeout(200)
        await expectLook(page, chosen)
      }

      await button(page, device).click()
      await expectLook(page, device)
      await page.emulateMedia({ colorScheme: chosen })
      await expectLook(page, chosen)
      await page.emulateMedia({ colorScheme: device })
      await expectLook(page, device)
      expect(await marked(page)).toBe(true)
    })

    test(`a look chosen on a ${device} device holds in a lesson, which has no button @phone`, async ({
      page,
      request,
    }) => {
      const seeded = await request.post("/api/test/tutor", {
        data: {
          reset: true,
          seed: {
            subjects: [
              {
                id: "s1",
                name: "Istio",
                points: [{ id: "p1", text: "Proxies" }],
                lessons: [{ id: "l1", number: 1, started: true }],
              },
            ],
          },
        },
      })
      expect(seeded.status()).toBe(200)
      await page.goto("/")
      await button(page, chosen).click()
      await expectLook(page, chosen)
      await page.goto("/lesson/l1")
      await expect(page.getByRole("heading").first()).toBeVisible()
      expect(await look(page)).toBe(chosen)
      await page.reload()
      await expect(page.getByRole("heading").first()).toBeVisible()
      expect(await look(page)).toBe(chosen)
      await expect(
        page.getByRole("button", { name: /^Switch to/ })
      ).toHaveCount(0)
    })
  })
}

test("a choice in one browser changes nothing in another @phone", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/")
  const tab = await page.context().newPage()
  await tab.goto("/")
  const apart = await browser.newContext({
    baseURL,
    storageState: STORAGE_STATE,
    colorScheme: "light",
    viewport: page.viewportSize(),
  })
  try {
    const there = await apart.newPage()
    await there.goto("/")
    await button(page, "dark").click()
    // Another tab of the same browser changes with it.
    await expect(button(tab, "light")).toBeVisible()
    await expect(button(there, "dark")).toBeVisible()
    await there.reload()
    await expect(button(there, "dark")).toBeVisible()
  } finally {
    await apart.close()
  }
})

test("the button works by keyboard, and the D key changes nothing @phone", async ({
  page,
}) => {
  await page.goto("/")
  // Beside Settings in the sidebar, after it; beside the + in the phone's
  // header, before it.
  await (
    isPhone(test.info().project.name)
      ? page.getByRole("button", { name: "New subject" })
      : settings(page)
  ).focus()
  await page.keyboard.press(
    isPhone(test.info().project.name) ? "Shift+Tab" : "Tab"
  )
  await expect(button(page, "dark")).toBeFocused()
  await page.keyboard.press("Enter")
  await expectLook(page, "dark")
  await page.keyboard.press("Space")
  await expectLook(page, "light")

  await page.evaluate(() => {
    const keys: string[] = []
    Object.assign(window, { keys })
    ;(document.activeElement as HTMLElement).blur()
    window.addEventListener("keydown", (e) =>
      keys.push(`${e.key} on ${(e.target as Element).tagName}`)
    )
  })
  // Looked at after each press: two would switch there and back.
  for (const key of ["d", "Shift+D"]) {
    await page.keyboard.press(key)
    await page.waitForTimeout(200)
    expect(await look(page)).toBe("light")
  }
  expect(
    await page.evaluate(() => (window as unknown as { keys: string[] }).keys)
  ).toEqual(["d on BODY", "Shift on BODY", "D on BODY"])
})

test("the button stands next to Settings on a computer and next to the + on a phone, as large to touch, in both looks @phone", async ({
  page,
}) => {
  const phone = isPhone(test.info().project.name)
  for (const width of phone ? [390, 320] : [1280, 768]) {
    await page.setViewportSize({ width, height: 800 })
    for (const path of ["/", "/settings/connections"]) {
      await page.goto(path)
      for (const is of ["light", "dark"] as const) {
        await expectLook(page, is)
        expect(await axe(page)).toEqual([])
        const toggle = (await button(page, other(is)).boundingBox())!
        // On a phone the header has the button and the "+"; Settings is a tab.
        const add = page.getByRole("button", { name: "New subject" })
        const link = (await (phone ? add : settings(page)).boundingBox())!
        expect(toggle.height).toBe(link.height)
        expect(toggle.y).toBe(link.y)
        if (phone) {
          expect(await tapTargets(page)).toEqual([])
          expect([toggle.width, toggle.height]).toEqual([44, 44])
          expect(toggle.x + toggle.width).toBe(link.x)
          // Nothing in the header is squeezed or pushed out.
          const mark = (await page
            .locator("[data-slot=phone-header] [data-slot=wordmark]")
            .boundingBox())!
          expect(mark.x + mark.width).toBeLessThanOrEqual(toggle.x)
          expect([link.width, link.height]).toEqual([44, 44])
          expect(link.x + link.width).toBeLessThanOrEqual(width)
        } else {
          expect(toggle.x - (link.x + link.width)).toBe(4)
        }
        const root = await page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement
          return scrollWidth - clientWidth
        })
        expect(root).toBe(0)
        await button(page, other(is)).click()
      }
    }
  }
})
