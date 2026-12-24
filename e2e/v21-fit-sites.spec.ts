import { expect, test, type Page } from "@playwright/test"

import { serveV2 } from "./v2-harness"

// v2.1 T003, SC-005, D44 and D45: the real pages call `keepEnd` and
// `splitDots` where they draw a title, an outline point or a day line. The
// sweeps of v21-fit.spec.ts draw on a page of their own, so each place is
// checked here on its own page: a Chinese text that, drawn bare, ends a line
// on one character alone at this width ends on two or more with the helper.

test.setTimeout(120_000)
const s = serveV2(16)

const ALONE = /^[\p{Ps}\p{Pi}]*\p{Script=Han}[\p{P}\p{S}]*$/u

/** The text of the last drawn line of each element matching `selector`. */
function lastLines(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const lines: { top: number; text: string }[] = []
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n as Text
        for (let i = 0; i < t.length; i++) {
          const r = document.createRange()
          r.setStart(t, i)
          r.setEnd(t, i + 1)
          const b = r.getBoundingClientRect()
          if (b.width === 0 && b.height === 0) continue
          const last = lines.at(-1)
          if (last && Math.abs(last.top - b.top) < 4) last.text += t.data[i]
          else lines.push({ top: b.top, text: t.data[i] })
        }
      }
      return lines.at(-1)?.text.trim() ?? ""
    })
  )
}

/** Texts of 6 to 45 Han characters: at any width one of them ends on a lone character. */
const texts = Array.from({ length: 40 }, (_, i) => "字".repeat(6 + i))

async function mustNotEndAlone(page: Page, selector: string, min = 30) {
  const last = await lastLines(page, selector)
  expect(last.length, selector).toBeGreaterThanOrEqual(min)
  expect(
    last.filter((l) => ALONE.test(l)),
    `${selector}: lines ending on one character`
  ).toEqual([])
}

test("the subject page's outline points and note titles do not end on one character", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const lessons = texts.map((title, i) => ({
    id: `n${i}`,
    number: i + 1,
    started: true,
    ended: true,
    title,
    note: "x",
  }))
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "s1",
              name: "服务网格",
              points: texts.map((text, i) => ({ id: `p${i}`, text })),
              lessons,
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  s.write("UPDATE settings SET language = ?", "zh")
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(`${s.BASE}/subject/s1`)
  await expect(page.locator("ol li").first()).toBeVisible()
  await mustNotEndAlone(page, "ol li > span:last-child")
  await mustNotEndAlone(
    page,
    '[data-slot="notes"] li a span.flex-col > span:first-child'
  )
})

test("a lesson page's and a note page's title do not end on one character, and their day line keeps 第 N 课 whole", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  s.write("UPDATE settings SET language = ?", "zh")
  await page.setViewportSize({ width: 320, height: 800 })
  const bare: Record<string, string[]> = { page: [], note: [] }
  for (const text of texts) {
    expect(
      (
        await s.seed({
          reset: true,
          seed: {
            subjects: [
              {
                id: "s1",
                name: "服务网格",
                lessons: [
                  {
                    id: "l1",
                    number: 1,
                    started: true,
                    ended: true,
                    title: text,
                    note: "x",
                  },
                ],
              },
            ],
          },
        })
      ).status
    ).toBe(200)
    s.write("UPDATE settings SET language = ?", "zh")
    for (const kind of ["page", "note"]) {
      await page.goto(`${s.BASE}/subject/s1/${kind}/l1`)
      const h1 = page.locator("h1").first()
      await expect(h1).toBeVisible()
      bare[kind].push(...(await lastLines(page, "h1")))
    }
  }
  for (const kind of ["page", "note"])
    expect(
      bare[kind].filter((l) => ALONE.test(l)),
      `the ${kind} page's title`
    ).toEqual([])
  // The day line: each part is its own no-wrap element (D45).
  await page.goto(`${s.BASE}/subject/s1/page/l1`)
  const parts = await page
    .locator("header p")
    .first()
    .evaluate((p) =>
      [...p.querySelectorAll("span span")].map((x) => ({
        text: x.textContent,
        ws: getComputedStyle(x).whiteSpace,
      }))
    )
  expect(parts.length).toBeGreaterThanOrEqual(2)
  expect(parts.every((x) => x.ws === "nowrap")).toBe(true)
  expect(parts[0].text).toBe("第 1 课")
})

test("the tutor's outline list items do not end on one character", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect(
    (
      await s.seed({
        reset: true,
        seed: {
          subjects: [
            {
              id: "s1",
              name: "服务网格",
              lessons: [
                {
                  id: "l1",
                  number: 1,
                  started: true,
                  entries: [
                    {
                      who: "tutor",
                      kind: "outline",
                      text: "",
                      body: { points: texts },
                    },
                  ],
                },
              ],
            },
          ],
        },
      })
    ).status
  ).toBe(200)
  s.write("UPDATE settings SET language = ?", "zh")
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(`${s.BASE}/lesson/l1`)
  await expect(page.locator('[data-entry="outline"] li').first()).toBeVisible()
  await mustNotEndAlone(page, '[data-entry="outline"] li', texts.length)
})

test("the note's 你的原话 has no space in the middle, and its arrow keeps its 4 px", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  // The plan's one-time notice, seen: it would cover the page.
  s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = 1")
  expect(
    (
      await s.seed(
        s.lessonSeed({
          ended: true,
          note: "{}",
          entries: [{ who: "learner", text: "好的" }],
        })
      )
    ).status
  ).toBe(200)
  const said = s.rows().entry.map((e) => e.id)
  expect(said).toHaveLength(1)
  s.write("UPDATE lesson SET note = ?", JSON.stringify({ said }))
  s.write("UPDATE settings SET language = 'zh'")
  await page.goto(`${s.BASE}/subject/s1/note/l1`)
  const button = page.locator("[data-slot=note] button[aria-controls]")
  await expect(button).toBeVisible()
  const gaps = await button.evaluate((el) => {
    const boxes: DOMRect[] = []
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const r = document.createRange()
      r.selectNodeContents(n)
      boxes.push(r.getBoundingClientRect())
    }
    const arrow = el.querySelector("svg")!.getBoundingClientRect()
    return {
      parts: boxes.length,
      middle: boxes[1].left - boxes[0].right,
      arrow: arrow.left - boxes[1].right,
    }
  })
  expect(gaps.parts).toBe(2)
  expect(Math.abs(gaps.middle)).toBeLessThan(0.5)
  expect(Math.abs(gaps.arrow - 4)).toBeLessThan(0.5)
  await expect(button).toHaveAccessibleName("你的原话")
})
