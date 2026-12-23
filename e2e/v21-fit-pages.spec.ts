import { expect, test, type Page } from "@playwright/test"

import { serveV2 } from "./v2-harness"

// v2.1 T003, SC-005 and D46: a 60-character subject title ends with "…" and
// 第 N 课 stays whole, in the lesson's header and on Today, in both languages
// of Plato and at the widths of a phone. The real pages, through the built
// server (the sweeps of v21-fit.spec.ts draw on a page of their own).

test.setTimeout(120_000)
const s = serveV2(15)

const ZH = "服务网格入门".repeat(10)
const EN = "Service mesh basics ".repeat(3).slice(0, 60)

const whole = (page: Page, sel: string) =>
  page.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { right: r.right, width: r.width, natural: el.scrollWidth }
  })

for (const [language, name, lesson] of [
  ["zh", ZH, "第 1 课"],
  ["en", EN, "Lesson 1"],
] as const)
  for (const width of [300, 360, 430])
    test(`a 60-character title is cut with … and ${lesson} stays whole at ${width} px in ${language}`, async ({
      page,
    }) => {
      await s.start()
      await s.connect(page)
      expect((await s.seed(s.lessonSeed({}, { name }))).status).toBe(200)
      s.write("UPDATE settings SET language = ?", language)
      await page.setViewportSize({ width, height: 800 })

      // The lesson's header.
      await page.goto(`${s.BASE}/lesson/l1`)
      const h1 = page.locator("header h1")
      await expect(h1).toContainText(lesson)
      const cut = h1.locator("span").first()
      const number = h1.locator("span").nth(1)
      expect(
        await cut.evaluate((el) => el.scrollWidth > el.clientWidth),
        "the name is cut"
      ).toBe(true)
      expect(
        await cut.evaluate((el) => getComputedStyle(el).textOverflow)
      ).toBe("ellipsis")
      expect(await number.textContent()).toContain(lesson)
      // The number is whole: nothing of it is cut and it is inside the header.
      const box = await h1.evaluate((el) => el.getBoundingClientRect().right)
      const n = await whole(page, "header h1 span:nth-child(2)")
      expect(n.right).toBeLessThanOrEqual(box + 0.5)
      expect(n.natural).toBeLessThanOrEqual(Math.ceil(n.width))
      // A long name never squeezes the leave button below its 44 px target,
      // and the title starts after it (WF-I).
      const leave = await page
        .locator("header button")
        .first()
        .evaluate((el) => el.getBoundingClientRect().width)
      expect(leave).toBeGreaterThanOrEqual(44)
      // The dot does not touch the "…" (D46): a space at the start of the
      // number's element would be dropped and leave 0 px.
      const dot = await h1.evaluate((el) => {
        const [name, num] = el.querySelectorAll("span")
        const r = document.createRange()
        r.setStart(num.firstChild!, 0)
        r.setEnd(num.firstChild!, 1)
        return {
          char: r.toString(),
          gap:
            r.getBoundingClientRect().left - name.getBoundingClientRect().right,
        }
      })
      expect(dot.char).toBe("·")
      expect(dot.gap).toBeGreaterThanOrEqual(3)
      // One h1 holds both, and its name is the whole title.
      await expect(page.locator("h1")).toHaveCount(1)
      await expect(h1).toHaveAccessibleName(`${name} · ${lesson}`)
      expect(await cut.getAttribute("lang")).toBe(
        language === "zh" ? "zh-Hans" : "en"
      )

      // Today.
      await page.goto(`${s.BASE}/`)
      const title = page.locator('[data-slot="subject-block"] h2')
      await expect(title).toBeVisible()
      expect(
        await title.evaluate((el) => el.scrollWidth > el.clientWidth),
        "the subject's name is cut on Today"
      ).toBe(true)
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width)
      expect(await title.getAttribute("lang")).toBe(
        language === "zh" ? "zh-Hans" : "en"
      )
    })
