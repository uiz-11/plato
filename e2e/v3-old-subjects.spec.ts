import { join } from "node:path"

import { expect, test, type Page, type Route } from "@playwright/test"
import Database from "better-sqlite3"

import { axe } from "./audit"
import { locked } from "./auth"
import { notShown } from "./not-shown"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// What the old Today, delete and language tests covered, on v3's Subjects,
// chat menu and Settings (v3 T008). The switch-over removes the old specs.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const SUBJECT = "old-subject-1"
const LONG =
  "A very long subject name about service meshes, gateways and certificates in a large company"
const FAILED = "Couldn’t delete. Try again."
const ELSEWHERE = "This subject was deleted on another device or tab."
const DAY = 24 * 60 * 60_000

const toasts = (page: Page) => page.locator("[data-sonner-toast]")
const rows = (page: Page) => page.locator("main li")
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

function sql<T>(run: (db: Database.Database) => T): T {
  const db = new Database(join(server.world.dataDir, "plato.db"))
  try {
    return run(db)
  } finally {
    db.close()
  }
}
const name = (id: string, to: string) =>
  sql((db) => db.prepare("update subject set name = ? where id = ?").run(to, id))
const subjects = () =>
  sql(
    (db) => db.prepare("select id from subject order by id").pluck().all()
  ) as string[]

/** One subject's chat, on the server; `called` gives it a name. */
async function chat(env?: Record<string, string>, called?: string) {
  const { url } = await server.start({ env })
  const chatId = await newChat(url, SUBJECT)
  if (called) name(SUBJECT, called)
  return { url, chatId, path: `${url}/chat/${chatId}` }
}

/** Subjects, then the chat from its row, then the question. */
async function ask(page: Page, url: string, chatId: string) {
  await page.goto(`${url}/chat`)
  await page.locator(`main a[href="/chat/${chatId}"]`).click()
  await more(page).click()
  await item(page).click()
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

/** Holds each delete's answer, or with `onTheWay` the request, until `release`. */
async function hold(page: Page, onTheWay = false) {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  let arrived!: () => void
  const asked = new Promise<void>((r) => (arrived = r))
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
  return { seen, asked, release }
}

async function onSubjectsWith(page: Page, url: string, message: string) {
  await expect(page).toHaveURL(`${url}/chat`)
  await expect(toasts(page)).toHaveText([message])
}

test("an open list follows a new message and name, and Today becomes Yesterday, without a reload", async ({
  page,
}) => {
  const { url, chatId } = await chat({ PLATO_SUBJECTS_TICK_MS: "400" })
  const stream = page.waitForResponse((r) =>
    r.url().endsWith("/api/subjects/events")
  )
  await page.goto(`${url}/chat`)
  await stream
  await page.evaluate(() => ((window as { kept?: number }).kept = 1))
  await post(`${url}/api/chat/${chatId}/say`, {
    id: "old-message-1",
    text: "Where is Vec?",
  })
  await expect(rows(page)).toContainText("Vec")
  name(SUBJECT, "Rust")
  await expect(rows(page)).toContainText("Rust")
  await expect(rows(page)).toContainText(/\d\d:\d\d/)
  // Two days, so it is another day whatever the hour is now.
  await post(`${url}/api/test/clock`, { freeze: Date.now() + DAY })
  await expect(rows(page)).toContainText("Yesterday")
  expect(await page.evaluate(() => (window as { kept?: number }).kept)).toBe(1)
})

test("the chat's addresses need the passcode, and without it change nothing", async () => {
  const { url, chatId } = await chat()
  const calls: [string, string][] = [
    ["GET", "/api/subjects/events"],
    ["POST", "/api/chat"],
    ["POST", `/api/chat/${chatId}/say`],
    ["POST", `/api/subjects/${SUBJECT}/delete`],
  ]
  for (const [method, path] of calls) {
    const r = await fetch(`${url}${path}`, {
      method,
      body:
        method === "POST"
          ? JSON.stringify({ id: "old-subject-2", text: "no" })
          : undefined,
    })
    expect(r.status, path).toBe(401)
  }
  for (const path of ["/chat", "/chat/settings", `/chat/${chatId}`]) {
    const r = await fetch(`${url}${path}`, { redirect: "manual" })
    expect(r.headers.get("location"), path).toContain("/unlock")
  }
  expect(subjects()).toEqual([SUBJECT])
  expect(
    sql((db) => db.prepare("select count(*) from entry").pluck().get())
  ).toBe(0)
})

test("the navigation: Subjects is current, + is not a destination, and the phone's controls are 44 @phone", async ({
  page,
  isMobile,
}) => {
  const { url } = await chat()
  await page.goto(`${url}/chat`)
  const nav = page.getByRole("navigation", { name: "Main" })
  await expect(nav).toHaveCount(1)
  await expect(nav.getByRole("link", { name: "Subjects" })).toHaveAttribute(
    "aria-current",
    "page"
  )
  const add = page.getByRole("button", { name: "New subject" })
  await expect(add).toBeVisible()
  await expect(nav.getByRole("button", { name: "New subject" })).toHaveCount(0)
  if (isMobile) {
    const box = (await add.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  }
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await expect(page).toHaveURL(`${url}/chat/settings`)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
  ).toBeLessThanOrEqual(0)
})

test("two quick language picks end on the last, and only the last is sent after the first answer", async ({
  page,
}) => {
  const { url } = await chat()
  const hooks = async (body: object) =>
    (await post(`${url}/api/test/language`, body)).body as {
      waiting: number
      received: string[]
    }
  await page.goto(`${url}/chat/settings`)
  const select = page.getByRole("combobox")
  await hooks({ hold: true })
  await select.selectOption("zh")
  await expect.poll(async () => (await hooks({})).waiting).toBe(1)
  await select.selectOption("en")
  await select.selectOption("zh")
  await select.selectOption("en")
  expect((await hooks({})).received).toEqual(["zh"])
  await hooks({ release: true })
  await expect
    .poll(async () => (await hooks({})).received)
    .toEqual(["zh", "en"])
  await hooks({ hold: false })
  await page.reload()
  await expect(select).toHaveValue("en")
})

test("the menu and the question by keyboard: Esc closes, Tab stays in, a press outside does nothing @phone", async ({
  page,
}) => {
  const { path } = await chat()
  await page.goto(path)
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
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toHaveCount(0)
  await expect(more(page)).toBeFocused()
  expect(subjects()).toEqual([SUBJECT])
})

test("axe finds nothing with the menu, the question and the failure line open @phone", async ({
  page,
}) => {
  const { path } = await chat()
  await page.goto(path)
  // Less the focus guards base-ui puts around every menu and dialog.
  const findings = async () => {
    await page.waitForTimeout(300)
    return (await axe(page)).filter(
      (v) =>
        v.id !== "aria-hidden-focus" ||
        v.nodes.some((n) => !String(n).includes("data-base-ui-focus-guard"))
    )
  }
  await more(page).click()
  await expect(item(page)).toBeVisible()
  expect(await findings()).toEqual([])
  await item(page).click()
  await expect(cancel(page)).toBeFocused()
  expect(await findings()).toEqual([])
  await onDelete(page, (r) => r.abort())
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
  expect(await findings()).toEqual([])
})

test("while deleting nothing closes the question or sends a second request @phone", async ({
  page,
}) => {
  const { url, chatId } = await chat(undefined, "Istio")
  await ask(page, url, chatId)
  await page.waitForTimeout(300)
  const width = (await confirm(page).boundingBox())!.width
  const held = await hold(page)
  // Two presses in one tick, before the button is off.
  await confirm(page).evaluate((b) => {
    ;(b as HTMLButtonElement).click()
    ;(b as HTMLButtonElement).click()
  })
  await held.asked
  await expect(waiting(page)).toBeDisabled()
  await expect(cancel(page)).toBeDisabled()
  expect((await waiting(page).boundingBox())!.width).toBe(width)
  await page.keyboard.press("Escape")
  await waiting(page).click({ force: true })
  await page.waitForTimeout(1_000)
  await expect(waiting(page)).toBeVisible()
  held.release()
  await onSubjectsWith(page, url, "Deleted “Istio”.")
  expect(held.seen.count).toBe(1)
})

for (const [how, answer] of [
  ["a request cut before it reaches Plato", (r) => r.abort()],
  [
    "a 401",
    (r) => r.fulfill({ status: 401, json: { error: "Unlock Plato first" } }),
  ],
  ["a bare 404", (r) => r.fulfill({ status: 404, body: "Not Found" })],
] as [string, (r: Route) => Promise<void>][])
  test(`${how} shows the failure line, and the subject is whole`, async ({
    page,
  }) => {
    const { url, chatId, path } = await chat()
    await ask(page, url, chatId)
    const seen = await onDelete(page, answer)
    await confirm(page).click()
    await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
    expect(seen.count).toBe(1)
    await expect(page).toHaveURL(path)
    expect(subjects()).toEqual([SUBJECT])
  })

test("an answer lost after the delete: the question stays, and the next press goes to Subjects", async ({
  page,
}) => {
  const { url, chatId } = await chat(undefined, "Istio")
  await ask(page, url, chatId)
  let first = true
  await onDelete(page, async (r) => {
    if (!first) return r.continue()
    first = false
    await r.fetch()
    await r.abort()
  })
  await confirm(page).click()
  await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
  expect(subjects()).toEqual([])
  await page.waitForTimeout(1_000)
  await expect(dialog(page).getByRole("alert")).toHaveText(FAILED)
  await confirm(page).click()
  await onSubjectsWith(page, url, "Deleted “Istio”.")
})

test("the only subject deleted: the empty list with the message, and Back shows nothing of it @phone", async ({
  page,
}) => {
  const { url, chatId } = await chat(undefined, "Istio")
  await ask(page, url, chatId)
  await confirm(page).click()
  await onSubjectsWith(page, url, "Deleted “Istio”.")
  await expect(page.getByText("No subjects yet.")).toBeVisible()
  await page.goBack()
  await expect(page.locator("main").getByText("Istio")).toHaveCount(0)
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(
    0
  )
  await notShown(page.getByText(ELSEWHERE))
})

test("the learner back on Subjects before the answer sees the message there", async ({
  page,
}) => {
  const { url, chatId } = await chat(undefined, "Istio")
  await ask(page, url, chatId)
  const held = await hold(page)
  await confirm(page).click()
  await held.asked
  await page.goBack()
  await expect(page).toHaveURL(`${url}/chat`)
  held.release()
  await expect(toasts(page)).toHaveText(["Deleted “Istio”."])
  await expect(rows(page)).toHaveCount(0)
})

test("the learner in Settings before the answer is left there, with no message later", async ({
  page,
}) => {
  const { url, chatId } = await chat(undefined, "Istio")
  await ask(page, url, chatId)
  // The request itself held, so Subjects is drawn and cached with the subject.
  const held = await hold(page, true)
  await confirm(page).click()
  await held.asked
  await page.goBack()
  await expect(rows(page)).toContainText("Istio")
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await expect(page).toHaveURL(`${url}/chat/settings`)
  held.release()
  await expect.poll(subjects).toEqual([])
  await page.waitForTimeout(1_000)
  await expect(page).toHaveURL(`${url}/chat/settings`)
  await notShown(toasts(page))
  await page.goBack()
  await expect(page).toHaveURL(`${url}/chat`)
  await expect(page.locator("main").getByText("Istio")).toHaveCount(0)
  await notShown(toasts(page))
})

test("in Chinese, the row, the question and the message; the question keeps its sides @phone", async ({
  page,
}) => {
  const { url, chatId } = await chat(
    { PLATO_SUBJECTS_TICK_MS: "400" },
    LONG
  )
  await post(`${url}/api/chat/${chatId}/say`, {
    id: "old-message-1",
    text: "go on",
  })
  await page.goto(`${url}/chat/settings`)
  await page.getByRole("combobox").selectOption("zh")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("设置")
  await page.goto(`${url}/chat`)
  await expect(rows(page)).toContainText("我：go on")
  await post(`${url}/api/test/clock`, { freeze: Date.now() + DAY })
  await expect(rows(page)).toContainText("昨天")
  await page.locator(`main a[href="/chat/${chatId}"]`).click()
  await page.getByRole("button", { name: "课程操作" }).click()
  await page.getByRole("menuitem", { name: "删除课程…" }).click()
  await expect(dialog(page).getByRole("heading")).toContainText(LONG)
  for (const [width, x, w] of [
    [390, 35, 320],
    [320, 16, 288],
  ]) {
    await page.setViewportSize({ width, height: 700 })
    await expect
      .poll(async () => {
        const b = (await dialog(page).boundingBox())!
        return [b.x, b.width]
      })
      .toEqual([x, w])
  }
})
