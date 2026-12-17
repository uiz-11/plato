import { expect, test, type Page } from "@playwright/test"

import { withIdSuffix } from "../lib/content/ids"
import { LESSONS } from "../test/partial"
import { axe, isPhone } from "./audit"
import { publishBuiltCourse } from "./built-course"
import { Seed } from "./seed"

// The Syllabus's introduction, 3 lines of it on a phone with Show more, and
// the space in its rows (v1.6).

// The server keeps a course it has read, so each publication has its own id.
const courseId = () => withIdSuffix("syllabus-tides")
const REQUEST = "2b7e1c9a-5d3f-4a68-9c10-7e4f2a6b8d05"
const [L1, L2, L3] = LESSONS

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset().request(REQUEST, "How tides work")
})
test.afterEach(() => {
  seed.reset().close()
})

const intro = (page: Page) => page.locator("[data-slot=out-of-scope]")
const note = (page: Page) => page.locator("[data-slot=policy-note]")
const more = (page: Page) =>
  page.getByRole("button", { name: "Show more", exact: true })
const less = (page: Page) =>
  page.getByRole("button", { name: "Show less", exact: true })

/** The introduction's lines, all of them and those shown. */
const lines = (page: Page) =>
  intro(page)
    .locator("p")
    .evaluate((p) => {
      const tops = new Set<number>()
      const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.parentElement!.closest("a")) continue
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const r of range.getClientRects())
          if (r.width > 1) tops.add(Math.round(r.top))
      }
      const box = p.getBoundingClientRect()
      return {
        all: tops.size,
        shown: [...tops].filter((t) => t < box.bottom - 2).length,
      }
    })

const words = (n: number) =>
  Array.from({ length: n }, (_, i) => (i % 3 ? "harbour" : "tides")).join(" ")
/** A source after every third word, so that some end each line. */
const cited = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    i % 3 ? "harbour" : "tides:cite[src-shannon]"
  ).join(" ")
/**
 * A source after every fourth word: unlike every third, some width puts one
 * at the end of the last line shown, where the "…" takes its place.
 */
const citedSparse = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    i % 4 ? "harbour" : "tides:cite[src-shannon]"
  ).join(" ")
const NOTE =
  "This course is for study and is not advice on sailing: check the tables and the weather for your own harbour:cite[src-rsa] before you go out, every time, and ask the harbour office when they disagree."

const open = async (
  page: Page,
  outOfScope: string,
  policyNote?: string,
  width = 390
) => {
  const course = courseId()
  publishBuiltCourse(course, REQUEST, {
    edit: (c) => Object.assign(c, { outOfScope, policyNote }),
  })
  await page.setViewportSize({ width, height: 844 })
  await page.goto(`/courses/${course}/syllabus`)
  await expect(intro(page)).toBeVisible()
}

test("4 lines show in full; 5 show as 3 with Show more, which opens and closes them @phone", async ({
  page,
}) => {
  await open(page, words(23))
  expect(await lines(page)).toEqual({ all: 4, shown: 4 })
  await expect(more(page)).toBeHidden()

  await open(page, words(31))
  await expect(more(page)).toBeVisible()
  expect(await lines(page)).toEqual({ all: 5, shown: 3 })
  await expect(more(page)).toHaveAttribute("aria-expanded", "false")
  expect(await axe(page)).toEqual([])

  await more(page).click()
  await expect(less(page)).toHaveAttribute("aria-expanded", "true")
  await expect(less(page)).toBeFocused()
  expect(await lines(page)).toEqual({ all: 5, shown: 5 })
  const text = (await intro(page).locator("p").boundingBox())!
  expect((await less(page).boundingBox())!.y).toBeGreaterThan(
    text.y + text.height
  )
  await less(page).click()
  await expect(more(page)).toBeFocused()
  expect(await lines(page)).toEqual({ all: 5, shown: 3 })
})

test("the rule holds at every phone width, and follows a change of width", async ({
  page,
}) => {
  await open(page, words(38), undefined, 320)
  const seen = new Set<number>()
  for (let width = 320; width < 768; width += 16) {
    await page.setViewportSize({ width, height: 844 })
    const at = `at ${width}`
    await expect
      .poll(async () => {
        const { all, shown } = await lines(page)
        seen.add(all)
        const button = await more(page).isVisible()
        return button === all >= 5 && shown === (all >= 5 ? 3 : all)
      }, at)
      .toBe(true)
  }
  // The sweep met both sides of the limit.
  expect([...seen]).toEqual(expect.arrayContaining([4, 5]))

  // A computer shows it all, with no button, and a phone then 3 lines again.
  await page.setViewportSize({ width: 320, height: 844 })
  await expect(more(page)).toBeVisible()
  await page.setViewportSize({ width: 768, height: 844 })
  await expect(more(page)).toBeHidden()
  const { all, shown } = await lines(page)
  expect(shown).toBe(all)
  await page.setViewportSize({ width: 320, height: 844 })
  await expect(more(page)).toBeVisible()
  expect((await lines(page)).shown).toBe(3)
})

test("a computer shows a long introduction in full, with no button", async ({
  page,
}) => {
  await open(page, words(200), NOTE, 768)
  const { all, shown } = await lines(page)
  expect(all).toBeGreaterThan(5)
  expect(shown).toBe(all)
  await expect(more(page)).toBeHidden()
  await expect(note(page)).toBeVisible()
})

test("Show more is there in the first frame, and the list never moves @phone", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { tops: number[] }
    w.tops = []
    const frame = () => {
      const h2 = document.querySelector("#main h2[id^=module]")
      if (h2?.checkVisibility()) w.tops.push(h2.getBoundingClientRect().top)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await open(page, cited(60), NOTE)
  await page.waitForLoadState("networkidle")
  await more(page).click()
  await less(page).click()
  await page.reload({ waitUntil: "networkidle" })
  const tops = await page.evaluate(
    () => (window as unknown as { tops: number[] }).tops
  )
  expect(tops.length).toBeGreaterThan(3)
  expect(new Set(tops).size).toBe(1)

  // Before any of Plato's script files has come it is the same.
  let held = 0
  await page.route(/\/_next\/static\/.*\.js/, (route) => {
    held++
    return route.abort()
  })
  await page.reload()
  expect(held).toBeGreaterThan(0)
  await expect(more(page)).toBeVisible()
  expect((await lines(page)).shown).toBe(3)
  expect(await intro(page).locator("a[inert]").count()).toBeGreaterThan(0)
})

test("the rule holds for a course opened from the Library, without a new page @phone", async ({
  page,
}) => {
  await open(page, cited(60), NOTE)
  await page.goto("/library")
  await page.evaluate(() => void Object.assign(window, { marked: true }))
  await page.locator(`a[href^="/courses/syllabus-tides-"]`).first().click()
  await expect(more(page)).toBeVisible()
  expect((await lines(page)).shown).toBe(3)
  expect(await intro(page).locator("a[inert]").count()).toBeGreaterThan(0)
  expect(await page.evaluate(() => "marked" in window)).toBe(true)
})

test("a source in the hidden lines is reached only once they are shown @phone", async ({
  page,
}) => {
  await open(page, citedSparse(60), NOTE)
  const chips = intro(page).locator("a")
  const total = await chips.count()
  let replaced = 0
  for (let width = 320; width <= 430; width += 2) {
    await page.setViewportSize({ width, height: 844 })
    await page.waitForTimeout(50)
    // One on the last line shown, hidden because the "…" takes its place.
    replaced += await chips.evaluateAll(
      (els) =>
        els.filter(
          (el) =>
            el.hasAttribute("inert") &&
            el.getBoundingClientRect().top <
              el.closest("p")!.getBoundingClientRect().bottom - 2
        ).length
    )
    // What is drawn is what can be reached: the point in a chip's middle finds
    // it only when it is drawn, once `inert` no longer hides it from that.
    const bad = await chips.evaluateAll((els) =>
      els.flatMap((el, i) => {
        const inert = el.hasAttribute("inert")
        const r = el.getBoundingClientRect()
        // On a line shown but inert: the "…" is drawn over it, though the
        // point still finds it. It is counted above, and not reached.
        const p = el.closest("p")!.getBoundingClientRect()
        if (inert && r.top < p.bottom - 2)
          return r.right > p.right - 16 ? [] : [`${i}: inert, not at the end`]
        el.removeAttribute("inert")
        const hit = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2
        )
        el.toggleAttribute("inert", inert)
        return inert === (hit === el) ? [`${i}: inert ${inert}`] : []
      })
    )
    expect(bad, `at ${width}`).toEqual([])
  }
  expect(replaced).toBeGreaterThan(0)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(100)
  const reach = async (last: string) => {
    let n = 0
    await page
      .getByRole("navigation", { name: "Course" })
      .getByRole("link", { name: "Sources" })
      .focus()
    for (;;) {
      await page.keyboard.press("Tab")
      const at = await page.evaluate(() => {
        const el = document.activeElement!
        const r = el.getBoundingClientRect()
        return {
          name: el.getAttribute("aria-label") ?? el.textContent,
          chip: el.matches("[data-slot=out-of-scope] a"),
          drawn:
            document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2
            ) === el,
        }
      })
      if (at.name === last) return n
      expect(at).toMatchObject({ chip: true, drawn: true })
      n++
    }
  }
  const links = intro(page).locator("a:not([inert])")
  const few = await reach("Show more")
  expect(few).toBeGreaterThan(0)
  expect(few).toBeLessThan(total)
  await expect(links).toHaveCount(few)
  await more(page).click()
  // `inert` follows the layout on the next frame: wait for it, then Tab.
  await expect(links).toHaveCount(total)
  expect(await reach("Show less")).toBe(total)
  await less(page).click()
  await expect(links).toHaveCount(few)
})

test("the policy note is whole below Show more, and the button is 44 px to tap over nothing else @phone", async ({
  page,
}) => {
  for (const width of [390, 320]) {
    await open(page, cited(60), NOTE, width)
    await expect(more(page)).toBeVisible()
    const p = await note(page).evaluate((el) => ({
      top: el.getBoundingClientRect().top,
      whole: el.scrollHeight <= el.clientHeight + 1,
      text: el.textContent,
      color: getComputedStyle(el).color,
      body: getComputedStyle(document.body).color,
    }))
    expect(p.text).toContain("This course is for study")
    expect(p.text).toContain("ask the harbour office when they disagree.")
    expect(p.whole).toBe(true)
    expect(p.color).toBe(p.body)
    await expect(intro(page)).not.toContainText("This course is for study")

    const box = (await more(page).boundingBox())!
    expect(box.height).toBe(32)
    expect(p.top).toBeGreaterThanOrEqual(box.y + 44)
    // From 6 px above it to 56 below its top, the button has 44 in one run.
    const runs = await more(page).evaluate((el) => {
      const r = el.getBoundingClientRect()
      const out: { hit: boolean; px: number }[] = []
      for (let y = -6; y < 56; y += 0.5) {
        const at = document.elementFromPoint(r.left + 10, r.top + y)
        const last = out.at(-1)
        if (last?.hit === (at === el)) last.px += 0.5
        else out.push({ hit: at === el, px: 0.5 })
      }
      return out
    })
    expect(runs.map((r) => r.hit)).toEqual([false, true, false])
    expect(Math.abs(runs[1].px - 44)).toBeLessThanOrEqual(1)
    expect(Math.abs(runs[0].px - 6)).toBeLessThanOrEqual(1)
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement
        return scrollWidth - clientWidth
      })
    ).toBe(0)
  }

  // Without one there is no empty paragraph.
  await open(page, words(31))
  await expect(note(page)).toHaveCount(0)
})

// --- Rows -------------------------------------------------------------------

/**
 * Lesson 1 completed with a correction, lesson 2 not built, lesson 3 with a
 * build that waits; titles of one line and of two.
 */
function publishRows(course: string, long: boolean) {
  publishBuiltCourse(course, REQUEST, {
    edit: (c) =>
      c.lessonOutlines.forEach((l, i) => {
        l.title = long
          ? `How the sun, the moon and the turning earth raise the water in harbour ${i + 1}, twice on most days, and why one of the two is higher`
          : `Harbour ${i + 1}`
      }),
    corrections: `corrections:
  - lesson: ${L1.id}
    passage: there are only 25 useful shifts
    right: There are 25 useful shifts, and a computer tries them in no time.
    source: src-shannon
    exercises: []
    by: lesson-symmetric-ciphers
    at: "2026-12-10T10:00:00Z"
`,
  })
}

async function openRows(page: Page, course: string, width: number) {
  await page.setViewportSize({ width, height: 1400 })
  await page.goto(`/courses/${course}/syllabus`)
  await expect(
    page.getByRole("button", { name: "1 correction to Lesson 1" })
  ).toBeVisible()
  await expect(
    page
      .locator("[data-slot=lesson-row]")
      .getByRole("button", { name: "Try again to build Lesson 2" })
  ).toBeVisible()
}

/** Every control in the rows: its name and box. */
const controls = (page: Page) =>
  page
    .locator("[data-slot=lesson-row], [data-slot=checkpoint-row]")
    .evaluateAll((rows) =>
      rows.flatMap((row) =>
        [...row.querySelectorAll("a, button")]
          .filter((el) => el.checkVisibility())
          .map((el) => {
            const { left, right, top, bottom } = el.getBoundingClientRect()
            const name = el.getAttribute("aria-label") ?? el.textContent ?? ""
            return {
              name,
              left,
              right,
              top,
              bottom,
              mark: el.matches("[data-slot=corrections-mark]"),
              reread: name.startsWith("Reread Lesson"),
            }
          })
      )
    )

for (const long of [false, true])
  test(`rows with ${long ? "two-line" : "one-line"} titles have room, and no two controls overlap @phone`, async ({
    page,
  }) => {
    const course = courseId()
    publishRows(course, long)
    seed
      .completeLesson(course, L1.id, -1)
      .holdQueue()
      .partBuild("b-l2", REQUEST, course, "lesson", L2.id, "Some claims")
      .partBuild(
        "b-c1",
        REQUEST,
        course,
        "checkpoint",
        "shared-secrets",
        "Some claims"
      )
      .partBuild("b-l3", REQUEST, course, "lesson", L3.id)
      .noticesShown()
      .chatgpt({ offerSeen: true })
    await page.goto("/settings")
    await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
    await page.getByRole("button", { name: "Got it" }).click()

    const phone = isPhone(test.info().project.name)
    for (const width of phone ? [320, 390, 767] : [768, 1280]) {
      await openRows(page, course, width)
      const all = await controls(page)
      expect(all.length).toBeGreaterThanOrEqual(5)
      for (const [i, a] of all.entries()) {
        if (phone)
          expect(
            a.bottom - a.top,
            `${a.name} at ${width}`
          ).toBeGreaterThanOrEqual(44)
        for (const b of all.slice(i + 1)) {
          // The one pair that overlaps, on purpose: the mark stands over the
          // title's link, which keeps 44 px on either side of it (below).
          if (phone && a.reread !== b.reread && a.mark !== b.mark) continue
          const apart =
            Math.max(a.left - b.right, b.left - a.right) >= 0 ||
            Math.max(a.top - b.bottom, b.top - a.bottom) >= 0
          expect(apart, `${a.name} and ${b.name} at ${width}`).toBe(true)
        }
      }
      expect(
        await page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement
          return scrollWidth - clientWidth
        })
      ).toBe(0)

      // From each row's line to its title, to its status, to the next line.
      const gaps = await page
        .locator("[data-slot=lesson-row], [data-slot=checkpoint-row]")
        .evaluateAll((rows) =>
          rows.map((row) => {
            const text = (el: Element) => {
              const range = document.createRange()
              range.selectNodeContents(el)
              return range.getBoundingClientRect()
            }
            const r = row.getBoundingClientRect()
            const title = text(row.firstElementChild!)
            // The words: a control beside them makes the status's box taller.
            const status = text(
              row.querySelector(
                "[data-slot=status-dot], [data-slot=build-status]"
              )!
            )
            return {
              above: title.top - r.top,
              between: status.top - title.bottom,
              below: r.bottom - status.bottom,
              under: r.bottom - title.bottom,
              height: r.height,
              twoLines: title.height > 30,
              mark: !!row.querySelector("[data-slot=corrections-mark]"),
              name: row.firstElementChild!.textContent!.slice(0, 20),
            }
          })
        )
      for (const g of gaps) {
        const at = `${g.name} at ${width}: ${JSON.stringify(g)}`
        if (phone) {
          expect(g.above, at).toBeGreaterThanOrEqual(12)
          expect(g.between, at).toBeGreaterThanOrEqual(6)
          // As close under a title that opens something as under any other.
          expect(g.between, at).toBeLessThanOrEqual(10)
          expect(g.below, at).toBeGreaterThanOrEqual(12)
          expect(g.below, at).toBeLessThanOrEqual(16)
        } else if (g.twoLines) {
          expect(g.above).toBeGreaterThanOrEqual(8)
          expect(g.under).toBeGreaterThanOrEqual(8)
        } else expect(Math.floor(g.height)).toBeLessThanOrEqual(45)
      }
      if (long && width === (phone ? 390 : 768))
        expect(gaps.some((g) => g.twoLines)).toBe(true)
    }
  })

const LONG_NOTE =
  "This course is for study and is not advice on sailing, and it is not advice on anything else a harbour could ask of you either: check the tables, the weather and the state of your own boat before you go out, every time, ask the harbour office when they disagree, and keep a paper chart on board for the day the screen goes dark. " +
  "If anything here seems to disagree with what you see at the quay, believe the quay."

test("a policy note of five lines or more is still shown whole, and not by Show more @phone", async ({
  page,
}) => {
  test.skip(!isPhone(test.info().project.name))
  await open(page, citedSparse(60), LONG_NOTE)
  await expect(more(page)).toBeVisible()
  const p = await note(page).evaluate((el) => ({
    lines: Math.round(
      el.getBoundingClientRect().height /
        parseFloat(getComputedStyle(el).lineHeight)
    ),
    whole: el.scrollHeight <= el.clientHeight + 1,
    text: el.textContent,
  }))
  expect(p.lines).toBeGreaterThanOrEqual(5)
  expect(p.whole).toBe(true)
  expect(p.text).toContain("believe the quay.")
  await expect(more(page)).toBeVisible() // its own lines did not make a button
  await more(page).click()
  await expect(note(page)).toContainText("believe the quay.")
})

test("collapsed, a screen reader reads all of the introduction, and a source in view opens @phone", async ({
  page,
}) => {
  test.skip(!isPhone(test.info().project.name))
  await open(page, citedSparse(60), NOTE)
  await expect(more(page)).toBeVisible()
  expect((await lines(page)).shown).toBe(3)
  // Every word, those on the hidden lines too: only the clamp hides them.
  const spoken = await intro(page).ariaSnapshot()
  expect(spoken.match(/harbour/g)).toHaveLength(45)
  expect(
    await intro(page)
      .locator("p")
      .evaluate((el) => el.scrollHeight > el.clientHeight + 1)
  ).toBe(true)

  // The first source is on the first line, in view and not inert.
  const first = intro(page).locator("a").first()
  await expect(first).not.toHaveAttribute("inert", "")
  const box = (await first.boundingBox())!
  expect(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest("a") !== null,
      [box.x + box.width / 2, box.y + box.height / 2]
    )
  ).toBe(true)
  await first.click()
  await expect(page).toHaveURL(/\/sources/)
})

test("the corrections mark stands over the title's link, which keeps 44 px on either side of it @phone", async ({
  page,
}) => {
  test.skip(!isPhone(test.info().project.name))
  for (const long of [false, true]) {
    const course = courseId()
    publishRows(course, long)
    seed.completeLesson(course, L1.id, -1)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 1400 })
      await page.goto(`/courses/${course}/syllabus`)
      const mark = page.getByRole("button", {
        name: "1 correction to Lesson 1",
      })
      await expect(mark).toBeVisible()
      const m = (await mark.boundingBox())!
      expect(m.height).toBeGreaterThanOrEqual(44)
      const link = page.getByRole("button", { name: /^Reread Lesson 1,/ })
      const l = (await link.boundingBox())!
      // The whole mark is the mark's.
      const hits = await page.evaluate(
        ([x0, x1, y0, y1]) => {
          const out: boolean[] = []
          for (const x of [x0 + 2, (x0 + x1) / 2, x1 - 2])
            for (const y of [y0 + 2, (y0 + y1) / 2, y1 - 2])
              out.push(
                !!document
                  .elementFromPoint(x, y)
                  ?.closest("[data-slot=corrections-mark]")
              )
          return out
        },
        [m.x, m.x + m.width, m.y, m.y + m.height]
      )
      expect(hits, `${width}`).toEqual(hits.map(() => true))
      // Beside it, the title's link has its 44 in one run.
      let beside = 0
      for (const x of [m.x - 4, m.x + m.width + 4]) {
        if (x < l.x || x > l.x + l.width) continue
        beside++
        const px = await page.evaluate(
          ([x, top, h]) => {
            let n = 0
            for (let y = top - 20; y < top + h + 20; y += 0.5)
              if (
                document
                  .elementFromPoint(x, y)
                  ?.closest("[data-slot=reread-title], button, a")
                  ?.getAttribute("aria-label")
                  ?.startsWith("Reread Lesson 1")
              )
                n += 0.5
            return n
          },
          [x, l.y, l.height]
        )
        // Beside the mark the link keeps all of its own height: 44 for a
        // one-line title, more for a longer one.
        expect(l.height).toBeGreaterThanOrEqual(44)
        expect(Math.abs(px - l.height), `${width} at ${x}`).toBeLessThanOrEqual(1)
      }
      if (long) expect(beside).toBeGreaterThan(0)
    }
  }
})
