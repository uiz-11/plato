import { expect, test } from "@playwright/test"

import { axe, isPhone } from "./audit"
import { ENC, LEAP, Seed } from "./seed"

// The course page (§9.4, WF-C1 to WF-C3): header, tabs, the Syllabus's
// statuses, and Sources.

let seed: Seed
test.beforeAll(() => {
  seed = new Seed().reset()
})
test.afterAll(() => {
  seed.reset().close()
})

test("header and tabs stay on every tab @phone", async ({ page }) => {
  await page.goto(`/courses/${ENC.id}`)
  await expect(page).toHaveURL(`/courses/${ENC.id}/syllabus`)
  await expect(page).toHaveTitle(/How encryption keeps secrets/)

  const header = page.locator("[data-slot=course-header]")
  await expect(
    header.getByRole("heading", { level: 1, name: ENC.title })
  ).toBeVisible()
  await expect(header).toContainText("4 lessons · ")
  await expect(header).toContainText(" · as of Nov 2026")
  // A Ready course has no badge.
  await expect(header.locator("[data-slot=badge]")).toHaveCount(0)

  const tabs = page.getByRole("navigation", { name: "Course" })
  for (const [name, path] of [
    ["Answers", "answers"],
    ["Sources", "sources"],
    ["Syllabus", "syllabus"],
  ]) {
    await tabs.getByRole("link", { name }).click()
    await expect(page).toHaveURL(`/courses/${ENC.id}/${path}`)
    await expect(tabs.getByRole("link", { name })).toHaveAttribute(
      "aria-current",
      "page"
    )
    await expect(tabs.locator("[aria-current]")).toHaveCount(1)
    await expect(header).toBeVisible()
  }
})

test("Syllabus shows statuses and the out-of-scope line", async ({ page }) => {
  seed.reset().completeLesson(ENC.id, ENC.lessons[0], -1)
  await page.goto(`/courses/${ENC.id}/syllabus`)

  await expect(page.getByText("1 of 4 completed")).toBeVisible()
  await expect(page.locator("[data-slot=out-of-scope]")).toContainText(
    "How specific ciphers such as AES work inside"
  )
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Module 1 · Shared secrets",
    "Module 2 · Public keys",
  ])
  await expect(
    page.locator("[data-slot=course-header] [data-slot=badge]")
  ).toHaveText("in progress")
  await expect(
    page.getByRole("button", { name: "Continue Lesson 2" })
  ).toBeVisible()

  const lesson1 = page
    .locator("[data-slot=lesson-row]")
    .filter({ hasText: "1. Locks with one key" })
  await expect(lesson1.locator("[data-slot=status-dot]")).toHaveText(
    "Completed"
  )
  await expect(
    page.locator("[data-slot=checkpoint-row]").first()
  ).toContainText("Locked · complete Lesson 2")
  await expect(page.locator("[data-slot=checkpoint-row]").nth(1)).toHaveText(
    /Checkpoint 2\s*Locked$/
  )
  // No mastery (v1.5 FR-007): the action column holds the corrections mark,
  // ⋯ or nothing.
  await expect(lesson1.getByRole("button", { name: /Mastery/ })).toHaveCount(0)
  await expect(lesson1.locator("[data-slot=mastery-meter]")).toHaveCount(0)
})

test("the main button starts a session on this course", async ({ page }) => {
  seed.reset()
  await page.goto(`/courses/${ENC.id}/syllabus`)
  await page.getByRole("button", { name: "Start Lesson 1" }).click()
  await expect(page).toHaveURL(/\/session\/[0-9a-f-]+$/)
  // The player opens on the course's first lesson (§7.7).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Lesson 1 · Locks with one key"
  )
  expect(seed.sessionCount()).toBe(1)
})

test("a complete course has a badge and no main button", async ({ page }) => {
  seed.reset().completeCourse(LEAP, -2)
  await page.goto(`/courses/${LEAP.id}/syllabus`)
  const header = page.locator("[data-slot=course-header]")
  await expect(header.locator("[data-slot=badge]")).toHaveText("complete")
  await expect(header.getByRole("button")).toHaveCount(0)
  await expect(page.locator("[data-slot=checkpoint-row]")).toContainText("Done")
})

test("Sources are grouped and numbered as in the briefs", async ({ page }) => {
  await page.goto(`/courses/${ENC.id}/sources#s4`)
  const headings = page.getByRole("heading", { level: 2 })
  await expect(headings.first()).toHaveText("Original papers")
  await expect(headings.nth(1)).toHaveText("Standards")

  const s4 = page.locator("#s4")
  await expect(s4).toContainText("NIST · FIPS 197: Advanced Encryption")
  await expect(s4.locator("time")).toHaveText("2023")
  await expect(s4.locator("time")).toHaveAttribute("datetime", "2023-05-09")
  const link = s4.getByRole("link")
  await expect(link).toHaveAttribute("target", "_blank")
  await expect(link).toHaveAttribute("rel", "noopener noreferrer")
  await expect(link).toHaveAttribute(
    "href",
    "https://csrc.nist.gov/pubs/fips/197/final"
  )
  await expect(page.locator("#s1")).toContainText(
    "Communication Theory of Secrecy Systems"
  )
})

test("Sources dividers are straight, with none after a group's last entry (#68)", async ({
  page,
}) => {
  await page.goto(`/courses/${ENC.id}/sources#s4`)
  const groups = page.locator("ul:has(> [data-slot=source-row])")
  await expect(groups).toHaveCount(
    await page.getByRole("heading", { level: 2 }).count()
  )
  let dividers = 0
  for (const group of await groups.all()) {
    const rows = await group
      .locator("> [data-slot=source-row]")
      .evaluateAll((lis) =>
        lis.map((li) => {
          const css = getComputedStyle(li)
          return { radius: css.borderRadius, bottom: css.borderBottomWidth }
        })
      )
    dividers += rows.length - 1
    // A rounded row bends its own bottom border, the divider, at both ends.
    for (const row of rows) expect(row.radius).toBe("0px")
    expect(rows.slice(0, -1).map((r) => r.bottom)).toEqual(
      rows.slice(0, -1).map(() => "1px")
    )
    expect(rows.at(-1)?.bottom).toBe("0px")
  }
  expect(dividers).toBeGreaterThan(0)
  // The citation target keeps its rounded highlight, inside the row.
  const highlight = await page.locator("#s4 > div").evaluate((el) => {
    const css = getComputedStyle(el)
    return { radius: css.borderRadius, background: css.backgroundColor }
  })
  expect(highlight.radius).not.toBe("0px")
  expect(highlight.background).not.toBe("rgba(0, 0, 0, 0)")
})

for (const colorScheme of ["light", "dark"] as const)
  test.describe(`the source a citation opens, ${colorScheme}`, () => {
    test.use({ colorScheme })

    test("is marked evenly, off the dividers, and readable @phone", async ({
      page,
    }) => {
      await page.goto(`/courses/${ENC.id}/sources#s6`)
      const row = page.locator("#s6")
      await expect(row).toBeInViewport()
      const at = await row.evaluate((li) => {
        const mark = li.querySelector(":scope > div")!
        const box = mark.getBoundingClientRect()
        const outer = li.getBoundingClientRect()
        const number = document.createRange()
        number.selectNodeContents(mark.firstElementChild!.lastChild!)
        // The colours as painted, in sRGB.
        const painted = (color: string) => {
          const c = document.createElement("canvas").getContext("2d")!
          for (const fill of [
            getComputedStyle(document.body).backgroundColor,
            color,
          ]) {
            c.fillStyle = fill
            c.fillRect(0, 0, 1, 1)
          }
          return c.getImageData(0, 0, 1, 1).data[0]
        }
        return {
          left: number.getBoundingClientRect().left - box.left,
          right:
            box.right - li.querySelector("time")!.getBoundingClientRect().right,
          above: box.top - outer.top,
          below: outer.bottom - box.bottom,
          step: Math.abs(
            painted(getComputedStyle(mark).backgroundColor) -
              painted("transparent")
          ),
        }
      })
      expect(at.left).toBeCloseTo(8, 0)
      expect(at.right).toBeCloseTo(8, 0)
      expect(at.above).toBeGreaterThanOrEqual(4)
      expect(at.below).toBeGreaterThanOrEqual(4)
      // The mark was 6 levels off white before, too faint to see.
      expect(at.step).toBeGreaterThanOrEqual(18)
      // The muted text passes on the mark too.
      expect(await axe(page)).toEqual([])
    })
  })

test("Sources rows have the same space above and below their text @phone", async ({
  page,
}, testInfo) => {
  await page.goto(`/courses/${ENC.id}/sources`)
  const rows = page.locator("[data-slot=source-row]")
  await expect(rows).toHaveCount(9)
  const spaces = await rows.evaluateAll((lis) =>
    lis.map((li) => {
      const link = li.querySelector("a")!
      const text = document.createRange()
      text.selectNodeContents(link)
      const t = text.getBoundingClientRect()
      const box = li.getBoundingClientRect()
      const divider = parseFloat(getComputedStyle(li).borderBottomWidth)
      return {
        above: t.top - box.top,
        below: box.bottom - divider - t.bottom,
        lines: Math.round(t.height / 20),
        link: link.getBoundingClientRect().height,
      }
    })
  )
  // A one-line title is the case that had the space below it.
  expect(spaces.some((s) => s.lines === 1)).toBe(true)
  for (const s of spaces) {
    expect(Math.abs(s.above - s.below)).toBeLessThanOrEqual(3)
    if (isPhone(testInfo.project.name))
      expect(s.link).toBeGreaterThanOrEqual(44)
  }
})

test("an unknown course is not found", async ({ page }) => {
  const res = await page.goto("/courses/no-such-course/syllabus")
  expect(res?.status()).toBe(404)
  await expect(
    page.getByRole("heading", { name: "Page not found" })
  ).toBeVisible()
})

test("an unknown session is not found", async ({ page }) => {
  const res = await page.goto("/session/not-a-session")
  expect(res?.status()).toBe(404)
  await expect(
    page.getByRole("heading", { name: "Session not found" })
  ).toBeVisible()
  await page.getByRole("link", { name: "Back to Today" }).click()
  await expect(page).toHaveURL("/")
})
