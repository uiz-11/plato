import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test"

import { LESSONS } from "../test/partial"
import { publishBuiltCourse } from "./built-course"
import { ENC, LEAP, Seed } from "./seed"

// Delete course… and Delete request… (v1.4 T012; wireframes C1–C9; D49–D54).
// The delete itself is T011's; these check what the learner sees and that
// the buttons reach it.

const COURSE = "delete-ui-tides-7q2w"
const REQUEST = "5d1e2f3a-4b5c-4d6e-8f7a-9b0c1d2e3f4a"
const [L1, L2] = LESSONS
const COURSE_LEAD_TEXT =
  "The course and everything you've done in it will be deleted:"

let seed: Seed
test.beforeEach(() => {
  seed = new Seed().reset()
})
test.afterEach(() => {
  seed.reset().close()
})

/** Next's server-action requests only: POST with a `next-action` header (D54). */
const isAction = (r: Request) =>
  r.method() === "POST" && r.headers()["next-action"] !== undefined

const dialog = (page: Page) => page.getByRole("alertdialog")
/**
 * The dialog stays open: still visible, and not closing, after its close
 * animation would have ended (100 ms; D52).
 */
async function stillOpen(page: Page) {
  await page.waitForTimeout(400)
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page)).not.toHaveAttribute("data-closed")
}

const toast = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text })

async function openCourseMenu(page: Page) {
  await page.getByRole("button", { name: "Course actions" }).click()
  await page.getByRole("menuitem", { name: "Delete course…" }).click()
  await expect(dialog(page)).toBeVisible()
}

/**
 * Whether the course is listed in Library and on Today, by its link: a
 * deployed fixture course has the same title. The same check after a delete
 * finds neither.
 */
async function listed(page: Page) {
  const link = page.locator(`a[href^="/courses/${COURSE}"]`)
  await page.goto("/library")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  const inLibrary = await link.count()
  await page.goto("/")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  const onToday = await link.count()
  return { inLibrary: inLibrary > 0, onToday: onToday > 0 }
}

function seedProgress() {
  seed
    .request(REQUEST, "How tides work, for sailing")
    .completeLesson(COURSE, L1.id, -2)
    .attempt("recall", COURSE, { offset: -2 })
    .note(COURSE, "q1", "first")
    .note(COURSE, "q2", "second")
    .schedule(COURSE, ENC.firstLessonConcepts[0], { due: 1, last: -2 })
    .schedule(COURSE, ENC.firstLessonConcepts[1], { due: 1, last: -2 })
    .holdQueue()
    .partBuild("b-l2", REQUEST, COURSE, "lesson", L2.id)
}

test("Delete course…: ⋯ after the title, the dialog's lines, Cancel and Esc write nothing, then Library with the toast @phone", async ({
  page,
}, info) => {
  const phone = info.project.name === "phone"
  publishBuiltCourse(COURSE, REQUEST)
  seedProgress()
  await page.goto(`/courses/${COURSE}`)
  const title = (await page.locator("h1").first().innerText()).trim()

  // C1, C6: right after the title row's last part (the badge when there is
  // one, else the title), on its line, and apart from the main button.
  const header = page.locator("[data-slot=course-header]")
  const menu = header.getByRole("button", { name: "Course actions" })
  const badge = header.locator("[data-slot=badge]")
  const anchor = (await badge.count()) ? badge.first() : header.locator("h1")
  const last = (await anchor.boundingBox())!
  const trigger = (await menu.boundingBox())!
  expect(trigger.x).toBeGreaterThanOrEqual(last.x + last.width)
  expect(trigger.x - (last.x + last.width)).toBeLessThan(16)
  expect(
    Math.abs(trigger.y + trigger.height / 2 - (last.y + last.height / 2))
  ).toBeLessThan(phone ? 16 : 8)
  const main = header.locator("form button")
  if (await main.count()) {
    const m = (await main.first().boundingBox())!
    expect(Math.abs(m.x - trigger.x)).toBeGreaterThan(40)
  }
  // On every tab.
  for (const tab of ["syllabus", "answers", "sources"]) {
    await page.goto(`/courses/${COURSE}/${tab}`)
    await expect(
      header.getByRole("button", { name: "Course actions" })
    ).toBeVisible()
  }

  await openCourseMenu(page)
  const d = dialog(page)
  await expect(d.getByRole("heading")).toHaveText(`Delete “${title}”?`)
  await expect(d.getByRole("listitem")).toHaveText([
    `Its ${LESSONS.length} lessons and sources`,
    `Your progress: 1 of ${LESSONS.length} lessons completed`,
    "Your answers and 2 notes",
    "Reviews for its 2 concepts",
  ])
  await expect(d).toContainText(
    "The build in progress is cancelled; usage already spent still counts."
  )
  // Focus starts on Cancel (C2 note 3).
  await expect(d.getByRole("button", { name: "Cancel" })).toBeFocused()
  // Left-aligned at every width, the phone's too (C7; design walkthrough).
  for (const el of [d.getByRole("heading"), d.getByText(COURSE_LEAD_TEXT)])
    expect(await el.evaluate((e) => getComputedStyle(e).textAlign)).toMatch(
      /^(left|start)$/
    )
  if (phone) {
    // C7: the action above Cancel.
    const act = await d
      .getByRole("button", { name: "Delete course" })
      .boundingBox()
    const cancel = await d.getByRole("button", { name: "Cancel" }).boundingBox()
    expect(act!.y).toBeLessThan(cancel!.y)
  }
  // C7, WF-I: 44 px buttons below 768, at 767 too where they sit side by side; 32 px from 768.
  await page.waitForTimeout(300) // after the dialog's zoom-in
  const heights = async () =>
    Promise.all(
      ["Cancel", "Delete course"].map(async (name) =>
        Math.round(
          (await d.getByRole("button", { name }).boundingBox())!.height
        )
      )
    )
  if (phone) {
    for (const h of await heights()) expect(h).toBeGreaterThanOrEqual(44)
    const size = page.viewportSize()!
    await page.setViewportSize({ width: 767, height: size.height })
    for (const h of await heights()) expect(h).toBeGreaterThanOrEqual(44)
    await page.setViewportSize(size)
  } else {
    expect(await heights()).toEqual([32, 32])
  }

  // Esc, Cancel and a click outside write nothing.
  const before = JSON.stringify(seed.learnerRows())
  await page.keyboard.press("Escape")
  await expect(d).toBeHidden()
  await openCourseMenu(page)
  await page.mouse.click(5, 5)
  await stillOpen(page)
  await d.getByRole("button", { name: "Cancel" }).click()
  await expect(d).toBeHidden()
  expect(JSON.stringify(seed.learnerRows())).toBe(before)
  expect(await listed(page)).toEqual({ inLibrary: true, onToday: true })

  // This tab's keys for the course, and two that must stay.
  await page.goto(`/courses/${COURSE}`)
  await page.evaluate((c) => {
    localStorage.setItem(`plato:draft:recall:${c}:l1`, "typed")
    localStorage.setItem(`plato:short-check:short:${c}:e1`, "[0]")
    localStorage.setItem(`plato:draft:recall:${c}x:l1`, "keep")
    localStorage.setItem("plato:draft:recall:leap-years:leap-rule", "keep")
  }, COURSE)

  await openCourseMenu(page)
  await dialog(page).getByRole("button", { name: "Delete course" }).click()
  await expect(page).toHaveURL(/\/library$/)
  await expect(toast(page, `Deleted “${title}”.`)).toBeVisible()
  expect(await listed(page)).toEqual({
    inLibrary: false,
    onToday: false,
  })
  const keys = await page.evaluate(() => Object.keys(localStorage).sort())
  expect(
    keys.filter(
      (k) => k.startsWith("plato:draft:") || k.startsWith("plato:short-check:")
    )
  ).toEqual([
    `plato:draft:recall:${COURSE}x:l1`,
    "plato:draft:recall:leap-years:leap-rule",
  ])
})

test("a course with nothing started lists only its lessons, with no build line", async ({
  page,
}) => {
  publishBuiltCourse(COURSE, REQUEST)
  seed.request(REQUEST, "How tides work")
  await page.goto(`/courses/${COURSE}`)
  await openCourseMenu(page)
  await expect(dialog(page).getByRole("listitem")).toHaveText([
    `Its ${LESSONS.length} lessons and sources`,
  ])
  await expect(dialog(page)).not.toContainText("The build in progress")
})

test("no ⋯ on a deployed course, nor on a built course whose request the operator holds", async ({
  page,
}) => {
  await page.goto(`/courses/${LEAP.id}`)
  await expect(page.locator("h1").first()).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Course actions" })
  ).toHaveCount(0)

  publishBuiltCourse(COURSE, REQUEST)
  seed.request(REQUEST, "How tides work").reserve(REQUEST)
  await page.goto(`/courses/${COURSE}`)
  await expect(page.locator("h1").first()).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Course actions" })
  ).toHaveCount(0)
})

test("while deleting both buttons are disabled and neither Esc nor a click outside closes it @phone", async ({
  page,
}) => {
  publishBuiltCourse(COURSE, REQUEST)
  seed.request(REQUEST, "How tides work")
  await page.goto(`/courses/${COURSE}`)
  await openCourseMenu(page)

  let release!: () => void
  const released = new Promise<void>((r) => (release = r))
  let caught = 0
  await page.route("**/*", async (route: Route) => {
    if (!isAction(route.request())) return route.fallback()
    caught++
    await released
    await route.continue()
  })
  const d = dialog(page)
  await d.getByRole("button", { name: "Delete course" }).click()
  await expect.poll(() => caught).toBe(1)
  await expect(d.getByRole("button", { name: "Deleting…" })).toBeDisabled()
  await expect(d.getByRole("button", { name: "Cancel" })).toBeDisabled()
  await page.keyboard.press("Escape")
  await stillOpen(page)
  await page.mouse.click(5, 5)
  await stillOpen(page)
  release()
  await expect(page).toHaveURL(/\/library$/)
})

test("a failed delete keeps the dialog open with the error, and Try again succeeds @phone", async ({
  page,
}) => {
  publishBuiltCourse(COURSE, REQUEST)
  seed.request(REQUEST, "How tides work")
  await page.goto(`/courses/${COURSE}`)
  await openCourseMenu(page)

  let aborted = 0
  await page.route("**/*", async (route: Route) => {
    if (!isAction(route.request())) return route.fallback()
    if (aborted === 0) {
      aborted++
      return route.abort()
    }
    return route.continue()
  })
  const d = dialog(page)
  await d.getByRole("button", { name: "Delete course" }).click()
  await expect(d.getByRole("alert")).toHaveText(
    "Couldn't delete the course. Check your connection to Plato and try again."
  )
  expect(aborted).toBe(1)
  // The course is still on the page behind it (C4 note 1).
  await expect(page.locator("h1").first()).toBeAttached()
  await d.getByRole("button", { name: "Try again" }).click()
  await expect(page).toHaveURL(/\/library$/)
})

test("a course another tab deleted meanwhile ends as a success", async ({
  page,
  request,
}) => {
  publishBuiltCourse(COURSE, REQUEST)
  seed.request(REQUEST, "How tides work")
  await page.goto(`/courses/${COURSE}`)
  const title = (await page.locator("h1").first().innerText()).trim()
  await openCourseMenu(page)
  const other = await request.post("/api/test/delete", {
    data: { courseId: COURSE },
  })
  expect(await other.json()).toEqual({ ok: true })
  await dialog(page).getByRole("button", { name: "Delete course" }).click()
  await expect(page).toHaveURL(/\/library$/)
  await expect(toast(page, `Deleted “${title}”.`)).toBeVisible()
})

test("Delete request… on an outline build page while the request has no course, and not on a Done one or a lesson build @phone", async ({
  page,
}) => {
  const text = "How tides work. I sail a small boat on weekends."
  const states = [
    ["b-queued", "queued", {}],
    ["b-paused", "paused", { pauseReason: "learner" }],
    ["b-notbuilt", "not_built", { notBuiltReason: "research_failed" }],
  ] as const
  seed.holdQueue()
  for (const [id, state, extra] of states)
    seed.request(`r-${id}`, text).build(id, `r-${id}`, { state, ...extra })
  seed
    .request("r-building", text)
    .build("b-building", "r-building", { state: "queued" })
  seed.setBuildState("b-building", "building")
  seed
    .request("r-cancelled", text)
    .build("b-cancelled", "r-cancelled", { state: "queued" })
  seed.cancelBuild("b-cancelled")
  seed
    .request("r-done", text)
    .build("b-done", "r-done", { state: "done", courseId: "done-course-1x" })
  publishBuiltCourse(COURSE, REQUEST)
  seed
    .request(REQUEST, "x")
    .partBuild("b-lesson", REQUEST, COURSE, "lesson", L2.id)

  const offered = async (id: string) => {
    await page.goto(`/builds/${id}`)
    await expect(page.locator("h1").first()).toBeVisible()
    const menu = page.getByRole("button", { name: "Build actions" })
    if ((await menu.count()) === 0) return false
    await menu.click()
    await expect(page.getByRole("menu")).toBeVisible()
    const has =
      (await page.getByRole("menuitem", { name: "Delete request…" }).count()) >
      0
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
    return has
  }
  for (const id of [
    "b-queued",
    "b-building",
    "b-paused",
    "b-notbuilt",
    "b-cancelled",
  ])
    expect(await offered(id), id).toBe(true)
  expect(await offered("b-done")).toBe(false)
  expect(await offered("b-lesson")).toBe(false)

  // The dialog quotes the request, with the build line while it is active.
  await page.goto("/builds/b-paused")
  await page.getByRole("button", { name: "Build actions" }).click()
  // B1: a divider right before Delete request….
  await expect(
    page.getByRole("menuitem", { name: "Delete request…" })
  ).toBeVisible()
  const order = await page
    .locator(
      "[data-slot=dropdown-menu-item], [data-slot=dropdown-menu-separator]"
    )
    .evaluateAll((els) =>
      els.map((e) =>
        e.dataset.slot === "dropdown-menu-separator"
          ? "—"
          : (e.textContent ?? "").trim()
      )
    )
  expect(order.slice(-2)).toEqual(["—", "Delete request…"])
  await page.getByRole("menuitem", { name: "Delete request…" }).click()
  const d = dialog(page)
  await expect(d.getByRole("heading")).toHaveText("Delete this request?")
  await expect(d).toContainText(`“${text}”`)
  await expect(d).toContainText(
    "The request and its build will be deleted. This can't be undone."
  )
  await expect(d).toContainText(
    "The build is cancelled; usage already spent still counts."
  )
  await d.getByRole("button", { name: "Cancel" }).click()

  await page.goto("/builds/b-notbuilt")
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Delete request…" }).click()
  await expect(d).not.toContainText("The build is cancelled")
  await d.getByRole("button", { name: "Delete request" }).click()
  await expect(page).toHaveURL(/\/library$/)
  await expect(toast(page, "Deleted the request.")).toBeVisible()
  expect(seed.builds().some((b) => b.id === "b-notbuilt")).toBe(false)
})

test("a Not started tile's ⋯ has Build course and Delete request…; other tiles have none @phone", async ({
  page,
}) => {
  const text = "Why volcanoes erupt, for a trip to Iceland."
  seed
    .request("r-new", text)
    .request("r-held", "Held by the operator")
    .reserve("r-held")
    .holdQueue()
    .request("r-queued", "Queued one")
    .build("b-q", "r-queued", { state: "queued" })
  await page.goto("/library")
  const tile = (t: string) =>
    page.locator("[data-slot=request-tile]").filter({ hasText: t })
  await expect(
    tile("Queued one").getByRole("button", { name: "Request actions" })
  ).toHaveCount(0)

  await tile("Held by the operator")
    .getByRole("button", { name: "Request actions" })
    .click()
  await expect(
    page.getByRole("menuitem", { name: "Build course" })
  ).toBeDisabled()
  await expect(
    page.getByRole("menuitem", { name: "Delete request…" })
  ).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)

  await tile(text).getByRole("button", { name: "Request actions" }).click()
  await expect(page.getByRole("menuitem")).toHaveText([
    "Build course",
    "Delete request…",
  ])
  // C9: Delete request… after a divider.
  const order = await page
    .locator(
      "[data-slot=dropdown-menu-item], [data-slot=dropdown-menu-separator]"
    )
    .evaluateAll((els) =>
      els.map((e) =>
        e.dataset.slot === "dropdown-menu-separator"
          ? "—"
          : (e.textContent ?? "").trim()
      )
    )
  expect(order).toEqual(["Build course", "—", "Delete request…"])
  await page.getByRole("menuitem", { name: "Delete request…" }).click()
  const d = dialog(page)
  await expect(d).toContainText(`“${text}”`)
  await expect(d).toContainText(
    "The request will be deleted. This can't be undone."
  )
  await expect(d).not.toContainText("The build is cancelled")
  await d.getByRole("button", { name: "Delete request" }).click()
  await expect(toast(page, "Deleted the request.")).toBeVisible()
  await expect(tile(text)).toHaveCount(0)
})
