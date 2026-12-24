import { randomUUID } from "node:crypto"

import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test"

import { axe } from "./audit"
import { STORAGE_STATE } from "./auth"
import { record, shown } from "./frames"
import { serveV2 } from "./v2-harness"

// v2.3 T002: deleting a subject from its page (FR-001, FR-003, SC-003, SC-005;
// wireframes A to D; decisions D20 to D35). The lessons have UUID ids, as
// Plato makes them.

test.setTimeout(120_000)
const s = serveV2(23)

const ELSEWHERE = "This subject was deleted on another device or tab."
const FAILED = "Couldn’t delete. Try again."
const NOT_FOUND = "Page not found"
const LONG =
  "A very long subject name about service meshes, gateways and certificates in a large company"

const ids = () => ({
  a: randomUUID(),
  a1: randomUUID(),
  a2: randomUUID(),
  b: randomUUID(),
  b1: randomUUID(),
  c: randomUUID(),
  c1: randomUUID(),
})
type Ids = ReturnType<typeof ids>

/** A named subject with a note and an open lesson, one in its first meeting with no name, one other. */
const seedOf = (i: Ids, name = "Istio") => ({
  reset: true,
  seed: {
    subjects: [
      {
        id: i.a,
        name,
        points: [{ id: "p1", text: "Sidecar proxies" }],
        lessons: [
          {
            id: i.a1,
            number: 1,
            ended: true,
            note: JSON.stringify({ explanation: "The mesh note" }),
          },
          { id: i.a2, number: 2, started: true },
        ],
      },
      {
        id: i.b,
        name: null,
        lessons: [{ id: i.b1, number: 1, agreed: false, started: true }],
      },
      {
        id: i.c,
        name: "Sourdough",
        points: [{ id: "q1", text: "Starters" }],
        lessons: [{ id: i.c1, number: 1, started: true }],
      },
    ],
  },
})

async function ready(page: Page, name?: string): Promise<Ids> {
  const i = ids()
  await s.start()
  await s.connect(page)
  // The plan's one-time notice, seen: it would cover the page.
  s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = 1")
  expect((await s.seed(seedOf(i, name))).status).toBe(200)
  return i
}

const more = (page: Page) =>
  page.getByRole("button", { name: "Subject actions" })
const item = (page: Page) =>
  page.getByRole("menuitem", { name: "Delete subject…" })
const dialog = (page: Page) => page.getByRole("alertdialog")
const cancel = (page: Page) =>
  dialog(page).getByRole("button", { name: "Cancel" })
const confirm = (page: Page) =>
  dialog(page).getByRole("button", { name: "Delete subject", exact: true })
const waiting = (page: Page) =>
  dialog(page).getByRole("button", { name: "Deleting…", exact: true })
const today = (page: Page) => page.locator("h1", { hasText: "Today" })
const toasts = (page: Page) => page.locator("[data-sonner-toast]")

/** Opens a subject's page once its stream is open and its first refresh is done. */
async function openSubject(page: Page, id: string) {
  const stream = page.waitForResponse((r) =>
    r.url().endsWith("/api/subjects/events")
  )
  await page.goto(`${s.BASE}/subject/${id}`)
  await stream
  await page.waitForTimeout(500)
}

/** Presses as the layout does: a real tap on the phone. */
async function press(page: Page, target: Locator) {
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0)
  await (touch ? target.tap() : target.click())
}

async function ask(page: Page) {
  await press(page, more(page))
  await press(page, item(page))
  await expect(dialog(page)).toBeVisible()
  await expect(cancel(page)).toBeFocused()
}

/** Counts the delete requests, and answers each with `answer`. */
async function onDelete(page: Page, answer: (r: Route) => Promise<void>) {
  const seen = { count: 0 }
  await page.route("**/api/subjects/*/delete", async (r) => {
    seen.count++
    await answer(r)
  })
  return seen
}

/**
 * Lets each delete reach Plato at once and holds its answer until `release`;
 * or, `onTheWay`, holds the request itself, so nothing is deleted before.
 */
async function holdAnswer(page: Page, onTheWay = false) {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  let arrived!: () => void
  const deleted = new Promise<void>((r) => (arrived = r))
  const seen = await onDelete(page, async (route) => {
    if (onTheWay) {
      arrived()
      await held
    }
    const response = await route.fetch()
    arrived()
    await held
    await route.fulfill({ response }).catch(() => {})
  })
  return { seen, deleted, release }
}

async function onTodayWith(page: Page, name: string) {
  await expect(page).toHaveURL(`${s.BASE}/`)
  await expect(toasts(page)).toHaveText([`Deleted “${name}”.`])
}

/** Every key of the tab's storages that names the lesson. */
const keysOf = (page: Page, lessonId: string) =>
  page.evaluate(
    (id) =>
      [localStorage, sessionStorage].flatMap((st) =>
        Object.keys(st).filter((k) => k.includes(id))
      ),
    lessonId
  )

/**
 * axe's findings, less the focus guards that base-ui puts around every menu and
 * dialog of Plato: hidden from screen readers and focusable on purpose.
 */
const findings = async (page: Page) =>
  (await axe(page)).filter(
    (v) =>
      v.id !== "aria-hidden-focus" ||
      v.nodes.some((n) => !String(n).includes("data-base-ui-focus-guard"))
  )

const names = () => s.rows().subject.map((r) => r.name)

test("the ⋯ is on every subject's page, in the wireframes' place and size @phone", async ({
  page,
}) => {
  const i = await ready(page, LONG)
  for (const [w, h, x, y, size, title, outline] of [
    [1280, 800, 1048, 48, 32, 50, 102],
    [390, 844, 330, 90, 44, 98, 150],
    [320, 700, 260, 90, 44, 98, 150],
  ]) {
    await page.setViewportSize({ width: w, height: h })
    await openSubject(page, i.a)
    expect(await more(page).boundingBox(), `${w}`).toEqual({
      x,
      y,
      width: size,
      height: size,
    })
    const h1 = page.locator("h1")
    expect(await h1.boundingBox()).toMatchObject({ y: title, height: 28 })
    // Cut, and clear of the button by the row's 12 px.
    expect(
      await h1.evaluate((e) => e.scrollWidth - e.clientWidth)
    ).toBeGreaterThan(0)
    const box = (await h1.boundingBox())!
    expect(x - (box.x + box.width)).toBe(12)
    expect(
      (await page.getByRole("heading", { name: "Outline" }).boundingBox())!.y
    ).toBe(outline)
    await more(page).click()
    const menu = page.getByRole("menu")
    await expect(menu).toBeVisible()
    await expect
      .poll(async () => {
        const m = (await menu.boundingBox())!
        return [m.x + m.width, m.y, m.width]
      })
      .toEqual([x + size, y + size + 4, 224])
    expect(await page.getByRole("menuitem").allInnerTexts()).toEqual([
      "Delete subject…",
    ])
    if (w < 768) expect((await item(page).boundingBox())!.height).toBe(44)
    await page.keyboard.press("Escape")
    await expect(menu).toBeHidden()
  }
  // In its first meeting, with no name yet: named as the page names it.
  await openSubject(page, i.b)
  await ask(page)
  await expect(dialog(page)).toHaveAccessibleName("Delete “New subject”?")
})

test("the question names the subject whole, and Cancel and Esc change nothing @phone", async ({
  page,
}) => {
  const i = await ready(page, LONG)
  await openSubject(page, i.a)
  const seen = await onDelete(page, (r) => r.continue())
  const before = JSON.stringify(s.rows())
  for (const close of [
    () => press(page, cancel(page)),
    () => page.keyboard.press("Escape"),
  ]) {
    await ask(page)
    await expect(dialog(page)).toHaveAccessibleName(`Delete “${LONG}”?`)
    const title = dialog(page).getByRole("heading")
    expect(await title.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true
    )
    await expect(dialog(page)).toContainText(
      "Its outline, lessons, notes and sources will be deleted. This can’t be undone."
    )
    await close()
    await expect(dialog(page)).toHaveCount(0)
    await expect(more(page)).toBeFocused()
  }
  expect(seen.count).toBe(0)
  expect(JSON.stringify(s.rows())).toBe(before)
  await expect(page.locator("h1")).toHaveText(LONG)
})

test("the keyboard: Enter and Space open the menu, Esc closes it, Tab stays in the question, a press outside it does nothing @phone", async ({
  page,
}) => {
  const i = await ready(page)
  await openSubject(page, i.a)
  for (const key of ["Enter", "Space"]) {
    await more(page).focus()
    await page.keyboard.press(key)
    await expect(item(page)).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(item(page)).toHaveCount(0)
    await expect(more(page)).toBeFocused()
  }
  await page.keyboard.press("Enter")
  await expect(item(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(cancel(page)).toBeFocused()
  for (const next of [confirm, cancel, confirm]) {
    await page.keyboard.press("Tab")
    await expect(next(page)).toBeFocused()
  }
  await page.mouse.click(5, 5)
  await page.waitForTimeout(300)
  await expect(dialog(page)).toBeVisible()
})

test("axe finds nothing with the menu, the question and the failure line open @phone", async ({
  page,
}) => {
  const i = await ready(page)
  await openSubject(page, i.a)
  await more(page).click()
  await expect(item(page)).toBeVisible()
  await page.waitForTimeout(300)
  expect(await findings(page)).toEqual([])
  await item(page).click()
  await expect(cancel(page)).toBeFocused()
  await page.waitForTimeout(300)
  expect(await findings(page)).toEqual([])
  await onDelete(page, (r) => r.abort())
  await confirm(page).click()
  await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
  await page.waitForTimeout(300)
  expect(await findings(page)).toEqual([])
})

test("while deleting nothing closes the question or sends a second request, and the not-found page never shows @phone", async ({
  page,
}) => {
  const i = await ready(page)
  const rec = await record(page)
  // The page's own `open`, answered only once the subject is deleted.
  let opened!: () => void
  const late = new Promise<void>((r) => (opened = r))
  await page.route("**/api/subjects/*/open", async (r) => {
    await late
    await r.fulfill({ json: { started: true } }).catch(() => {})
  })
  await openSubject(page, i.a)
  await ask(page)
  // Once the question has grown to its size.
  await page.waitForTimeout(300)
  const width = (await confirm(page).boundingBox())!.width
  const hold = await holdAnswer(page)
  await confirm(page).click()
  await expect(waiting(page)).toBeDisabled()
  await expect(cancel(page)).toBeDisabled()
  expect((await waiting(page).boundingBox())!.width).toBe(width)
  await hold.deleted
  opened()
  await page.keyboard.press("Escape")
  await waiting(page).click({ force: true })
  await waiting(page).click({ force: true })
  // The delete is done on the server; time for the page's own refresh to come.
  await page.waitForTimeout(1_000)
  await expect(waiting(page)).toBeVisible()
  expect(names()).not.toContain("Istio")
  hold.release()
  await onTodayWith(page, "Istio")
  expect(hold.seen.count).toBe(1)
  expect(shown(rec, "Deleting…").length).toBeGreaterThan(0)
  expect(shown(rec, "Deleted “Istio”.").length).toBeGreaterThan(0)
  expect(shown(rec, NOT_FOUND)).toEqual([])
})

test("two presses in one tick send one request", async ({ page }) => {
  const i = await ready(page)
  await openSubject(page, i.a)
  await ask(page)
  const hold = await holdAnswer(page)
  await confirm(page).evaluate((b) => {
    ;(b as HTMLButtonElement).click()
    ;(b as HTMLButtonElement).click()
  })
  await hold.deleted
  await page.waitForTimeout(300)
  hold.release()
  await onTodayWith(page, "Istio")
  expect(hold.seen.count).toBe(1)
})

test("Today names the subject once, without it and with the others in order; after two deletions, the second @phone", async ({
  page,
}) => {
  const i = await ready(page)
  const headings = () => page.getByRole("heading", { level: 2 }).allInnerTexts()
  await page.goto(`${s.BASE}/`)
  await expect(today(page)).toBeVisible()
  const before = await headings()
  expect(before).toEqual(expect.arrayContaining(["Istio", "Sourdough"]))
  await openSubject(page, i.a)
  await ask(page)
  await confirm(page).click()
  await onTodayWith(page, "Istio")
  await expect.poll(headings).toEqual(before.filter((n) => n !== "Istio"))

  // A change made elsewhere still shows by itself: Today refreshes again (D26).
  await page.waitForTimeout(1_000)
  expect((await s.post(`/api/subjects/${i.b}/delete`)).status).toBe(200)
  await expect.poll(headings, { timeout: 5_000 }).toEqual(["Sourdough"])

  await page.reload()
  await expect(today(page)).toBeVisible()
  await page.waitForTimeout(500)
  await expect(toasts(page)).toHaveCount(0)

  // The last subject, while the first message would still show.
  expect((await s.seed(seedOf(i))).status).toBe(200)
  for (const [id, name] of [
    [i.a, "Istio"],
    [i.b, "New subject"],
  ]) {
    await openSubject(page, id)
    await ask(page)
    await confirm(page).click()
    await onTodayWith(page, name)
  }
  // Another page, then Back to Today: no message.
  await page.locator(`a[href="/settings"]:visible`).first().click()
  await expect(page).toHaveURL(`${s.BASE}/settings/preferences`)
  await page.waitForLoadState("networkidle")
  await page.reload()
  await page.waitForLoadState("networkidle")
  await page.goBack()
  await expect(today(page)).toBeVisible()
  await page.waitForTimeout(500)
  await expect(toasts(page)).toHaveCount(0)
})

test("a deleted-elsewhere message just before: Today shows one, the deletion's", async ({
  page,
}) => {
  const i = await ready(page)
  // In the client, so the message of the lesson is still showing at the next.
  await page.goto(`${s.BASE}/lesson/${i.c1}`)
  await expect(
    page.getByRole("textbox", { name: "Your message" })
  ).toBeVisible()
  expect((await s.post(`/api/subjects/${i.c}/delete`)).status).toBe(200)
  await expect(toasts(page)).toHaveText([ELSEWHERE])
  await page.locator(`a[href="/subject/${i.a}"]`).first().click()
  await expect(page).toHaveURL(`${s.BASE}/subject/${i.a}`)
  await ask(page)
  await page.evaluate(
    (m) => sessionStorage.setItem("plato.v2.today-message", m),
    ELSEWHERE
  )
  await confirm(page).click()
  await onTodayWith(page, "Istio")
})

test("the only subject deleted: Today's first state, with the message @phone", async ({
  page,
}) => {
  const i = await ready(page)
  for (const id of [i.b, i.c])
    expect((await s.post(`/api/subjects/${id}/delete`)).status).toBe(200)
  await openSubject(page, i.a)
  await ask(page)
  await confirm(page).click()
  await onTodayWith(page, "Istio")
  await expect(
    page.getByRole("heading", { name: "What do you want to learn?" })
  ).toBeVisible()
})

test("a delete that fails keeps the subject and the question, and the next press deletes @phone", async ({
  page,
}) => {
  const i = await ready(page)
  await openSubject(page, i.a)
  expect((await s.post("/api/test/delete", { failOnce: true })).status).toBe(
    200
  )
  const before = JSON.stringify(s.rows())
  await ask(page)
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
  await expect(confirm(page)).toBeFocused()
  await expect(cancel(page)).toBeEnabled()
  expect(JSON.stringify(s.rows())).toBe(before)

  // Closed and opened again: no line.
  await cancel(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await ask(page)
  await expect(dialog(page).getByRole("alert")).toHaveCount(0)

  expect((await s.post("/api/test/delete", { failOnce: true })).status).toBe(
    200
  )
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toBeVisible()
  const hold = await holdAnswer(page)
  await confirm(page).click()
  // The line goes at the press.
  await expect(waiting(page)).toBeVisible()
  await expect(dialog(page).getByRole("alert")).toHaveCount(0)
  hold.release()
  await onTodayWith(page, "Istio")
})

for (const [how, answer] of [
  ["a request cut before it reaches Plato", (r) => r.abort()],
  ["a 500", (r) => r.fulfill({ status: 500, body: "" })],
  [
    "a 401",
    (r) => r.fulfill({ status: 401, json: { error: "Unlock Plato first" } }),
  ],
  ["a bare 404", (r) => r.fulfill({ status: 404, body: "Not Found" })],
] as [string, (r: Route) => Promise<void>][])
  test(`${how} shows the failure line, and the subject is whole`, async ({
    page,
  }) => {
    const i = await ready(page)
    await openSubject(page, i.a)
    const before = JSON.stringify(s.rows())
    await ask(page)
    const seen = await onDelete(page, answer)
    await confirm(page).click()
    await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
    expect(seen.count).toBe(1)
    await expect(page).toHaveURL(`${s.BASE}/subject/${i.a}`)
    expect(JSON.stringify(s.rows())).toBe(before)
  })

test("an answer lost after the delete: the question stays, and the next press goes to Today @phone", async ({
  page,
}) => {
  const i = await ready(page)
  await openSubject(page, i.a)
  await ask(page)
  let first = true
  await onDelete(page, async (r) => {
    if (!first) return r.continue()
    first = false
    await r.fetch()
    await r.abort()
  })
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
  expect(names()).not.toContain("Istio")
  await page.waitForTimeout(1_000)
  await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
  await confirm(page).click()
  await onTodayWith(page, "Istio")
})

test("after a failure, closing the question refreshes the page for what it skipped, and later changes show", async ({
  page,
}) => {
  const i = await ready(page)
  // What was skipped: the subject went although the answer was lost.
  await openSubject(page, i.a)
  await ask(page)
  await onDelete(page, async (r) => {
    await r.fetch()
    await r.abort()
  })
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toBeVisible()
  await page.waitForTimeout(1_000)
  await cancel(page).click()
  await expect(page.getByRole("heading", { name: NOT_FOUND })).toBeVisible({
    timeout: 5_000,
  })
  await page.unroute("**/api/subjects/*/delete")

  // Later changes: nothing happened while it was open; then a delete elsewhere.
  await openSubject(page, i.c)
  await ask(page)
  await onDelete(page, (r) => r.abort())
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toBeVisible()
  await cancel(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator("h1")).toHaveText("Sourdough")
  expect((await s.post(`/api/subjects/${i.c}/delete`)).status).toBe(200)
  await expect(page.getByRole("heading", { name: NOT_FOUND })).toBeVisible({
    timeout: 5_000,
  })
})

test("a subject already gone while the question is open goes to Today with the message", async ({
  page,
}) => {
  const i = await ready(page)
  await openSubject(page, i.a)
  await ask(page)
  s.deleteSubjectRow(i.a)
  await confirm(page).click()
  await onTodayWith(page, "Istio")
})

test("Back after the delete: the lesson is not found, with no message and nothing left; another tab says elsewhere", async ({
  page,
  browser,
}) => {
  const i = await ready(page)
  const other = await (
    await browser.newContext({ storageState: STORAGE_STATE })
  ).newPage()
  await other.goto(`${s.BASE}/lesson/${i.a2}`)
  const box = (p: Page) => p.getByRole("textbox", { name: "Your message" })
  await expect(box(other)).toBeVisible()

  await page.goto(`${s.BASE}/lesson/${i.a2}`)
  await box(page).fill("not sent")
  await expect
    .poll(async () => (await keysOf(page, i.a2)).sort())
    .toEqual([`plato.v2.draft.${i.a2}`, `plato.v2.open.${i.a2}`])
  await openSubject(page, i.a)
  await ask(page)
  await confirm(page).click()
  await onTodayWith(page, "Istio")
  expect(await keysOf(page, i.a2)).toEqual([])
  await page.goBack()
  await expect(page).toHaveURL(`${s.BASE}/lesson/${i.a2}`)
  await expect(
    page.getByRole("heading", { name: "Session not found" })
  ).toBeVisible()
  await expect(page.getByText(ELSEWHERE)).toHaveCount(0)

  await expect(other.getByText(ELSEWHERE)).toBeVisible()
  await other.context().close()
})

for (const [when, refreshes] of [
  ["before Today has refreshed itself", false],
  ["once Today has refreshed", true],
] as const)
  test(`the pages Back reaches from the router's cache keep nothing of the subject, ${when} @phone`, async ({
    page,
  }) => {
    const i = await ready(page)
    await page.goto(`${s.BASE}/`)
    await page.locator(`a[href="/subject/${i.a}"]`).first().click()
    await expect(page).toHaveURL(`${s.BASE}/subject/${i.a}`)
    await page.locator(`a[href="/subject/${i.a}/note/${i.a1}"]`).click()
    await expect(page.getByText("The mesh note")).toBeVisible()
    await page.locator(`a[href="/subject/${i.a}"]`).click()
    await expect(more(page)).toBeVisible()
    await ask(page)
    // Without its stream Today asks for no refresh, which would drop the cache.
    if (!refreshes) await page.route("**/api/subjects/events", (r) => r.abort())
    await confirm(page).click()
    await expect(today(page)).toBeVisible()
    if (refreshes) await page.waitForTimeout(1_500)
    for (const path of [
      `/subject/${i.a}/note/${i.a1}`,
      `/subject/${i.a}`,
      "/",
    ]) {
      await page.goBack()
      await expect(page).toHaveURL(`${s.BASE}${path}`)
      if (path === "/")
        await expect(
          page.getByRole("heading", { name: "Sourdough" })
        ).toBeVisible()
      else
        await expect(
          page.getByRole("heading", { name: NOT_FOUND })
        ).toBeVisible({ timeout: 5_000 })
      // The message may still name it; the page may not.
      for (const words of ["Istio", "Sidecar proxies", "The mesh note"])
        await expect(
          page.locator("main").getByText(words),
          `${path}: ${words}`
        ).toHaveCount(0, { timeout: 5_000 })
    }
  })

test("the learner left before the answer: Today shows the message at once, another page does not @phone", async ({
  page,
}) => {
  await ready(page)
  const settings = page.locator(`a[href="/settings"]:visible`).first()
  for (const to of ["Today", "Settings"]) {
    const i = ids()
    expect((await s.seed(seedOf(i))).status).toBe(200)
    await page.goto(`${s.BASE}/lesson/${i.a2}`)
    await page.getByRole("textbox", { name: "Your message" }).fill("not sent")
    await expect.poll(() => keysOf(page, i.a2)).toHaveLength(2)
    // Through the app from here, so the page that asked stays the same one.
    await page.goto(`${s.BASE}/`)
    await page.locator(`a[href="/subject/${i.a}"]`).first().click()
    await expect(page).toHaveURL(`${s.BASE}/subject/${i.a}`)
    await ask(page)
    // For Settings the request is still on its way, so Today is drawn, and
    // kept in the router's cache, with the subject.
    const hold = await holdAnswer(page, to === "Settings")
    await confirm(page).click()
    await hold.deleted
    await page.goBack()
    await expect(today(page)).toBeVisible()
    if (to === "Settings") {
      await expect(page.getByRole("heading", { name: "Istio" })).toBeVisible()
      await page.waitForTimeout(500)
      await settings.click()
      await expect(page).toHaveURL(`${s.BASE}/settings/preferences`)
      // No refresh of Today's own from here.
      await page.route("**/api/subjects/events", (r) => r.abort())
    }
    hold.release()
    await expect.poll(() => keysOf(page, i.a2)).toEqual([])
    if (to === "Today") await onTodayWith(page, "Istio")
    else {
      await page.waitForTimeout(1_000)
      await expect(page).toHaveURL(`${s.BASE}/settings/preferences`)
      await expect(toasts(page)).toHaveCount(0)
      // Back to Today, not from the cache: the subject is not there.
      await page.goBack()
      await expect(
        page.getByRole("heading", { name: "Sourdough" })
      ).toBeVisible()
      await expect(page.locator("main").getByText("Istio")).toHaveCount(0)
      await page.unroute("**/api/subjects/events")
    }
    await page.unroute("**/api/subjects/*/delete")
    if (to === "Today") {
      // Today refreshes by itself again (D26): a change made elsewhere shows.
      const other = page.getByRole("heading", { name: "Sourdough" })
      await expect(other).toBeVisible()
      await page.waitForTimeout(1_000)
      expect((await s.post(`/api/subjects/${i.c}/delete`)).status).toBe(200)
      await expect(other).toHaveCount(0, { timeout: 5_000 })
    }
    // Later, Today says nothing more.
    await page.goto(`${s.BASE}/settings`)
    await page.locator(`a[href="/"]:visible`).first().click()
    await expect(today(page)).toBeVisible()
    await page.waitForTimeout(500)
    await expect(toasts(page)).toHaveCount(0)
  }
})
