import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"
import Database from "better-sqlite3"

import { locked } from "./auth"
import { record, shown } from "./frames"
import { notShown } from "./not-shown"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// What v2.3's "deleted elsewhere" tests covered, on v3's chat and Subjects
// (v3 T008). The switch-over removes the old spec.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const SUBJECT = "old-subject-1"
const MESSAGE = "This subject was deleted on another device or tab."
const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const toasts = (page: Page) => page.locator("[data-sonner-toast]")

/** Every key of the tab's storages that holds the chat's unsent text. */
const draftKeys = (page: Page, chatId: string) =>
  page.evaluate(
    (id) =>
      [localStorage, sessionStorage].flatMap((s) =>
        Object.keys(s).filter((k) => k.startsWith(`plato.v2.draft.${id}`))
      ),
    chatId
  )

/** The subject gone with nothing woken: the page must find out by itself. */
function deleteQuietly(id: string) {
  const db = new Database(join(server.world.dataDir, "plato.db"))
  db.prepare("delete from subject where id = ?").run(id)
  const left = db
    .prepare("select count(*) from lesson where subject_id = ?")
    .pluck()
    .get(id)
  db.close()
  expect(left).toBe(0)
}

/** A chat, open. `cut` leaves the page with no stream. */
async function open(page: Page, { cut = false } = {}) {
  const { url } = await server.start()
  const chatId = await newChat(url, SUBJECT)
  if (cut) await page.route("**/events**", (r) => r.abort())
  await page.goto(`${url}/chat/${chatId}`)
  await expect(box(page)).toBeVisible()
  return { url, chatId }
}

async function onSubjectsWithMessage(page: Page, url: string, timeout = 5_000) {
  await expect(page).toHaveURL(`${url}/chat`, { timeout })
  await expect(toasts(page)).toHaveText([MESSAGE])
}

test("deleted elsewhere: Subjects with the message, once, and the unsent text gone", async ({
  page,
}) => {
  const { url, chatId } = await open(page)
  await box(page).fill("not sent")
  expect(await draftKeys(page, chatId)).toHaveLength(1)
  expect((await post(`${url}/api/subjects/${SUBJECT}/delete`, {})).status).toBe(
    200
  )
  await onSubjectsWithMessage(page, url)
  expect(await draftKeys(page, chatId)).toEqual([])
  await page.reload()
  await expect(
    page.getByRole("heading", { level: 1, name: "Subjects" })
  ).toBeVisible()
  await notShown(toasts(page))
})

test("with no stream, the page learns of it within 20 s", async ({ page }) => {
  await page.clock.install()
  const { url, chatId } = await open(page, { cut: true })
  await box(page).fill("not sent")
  deleteQuietly(SUBJECT)
  // Nothing has told the page yet: what follows is the 20 s sign's doing.
  await page.waitForTimeout(1_000)
  await expect(page).toHaveURL(`${url}/chat/${chatId}`)
  await page.clock.fastForward(21_000)
  await onSubjectsWithMessage(page, url)
  expect(await draftKeys(page, chatId)).toEqual([])
})

test("a send after the delete goes to Subjects at once, and Back does not return", async ({
  page,
}) => {
  const { url, chatId } = await open(page)
  // The open stream stays and says nothing of a quiet delete. A cut one would
  // be the lost connection, with Send off.
  await box(page).fill("too late")
  deleteQuietly(SUBJECT)
  await page.getByRole("button", { name: "Send" }).click()
  // Well under the 20 s of the page's own sign.
  await onSubjectsWithMessage(page, url)
  expect(await draftKeys(page, chatId)).toEqual([])
  await page.goBack()
  await expect(page).not.toHaveURL(`${url}/chat/${chatId}`)
})

test("Stop pressed after the delete goes to Subjects", async ({ page }) => {
  server.world.script([{ steps: [write("Half an answer"), { wait: 60_000 }] }])
  const { url } = await open(page)
  await box(page).fill("go on")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByText("Half an answer")).toBeVisible()
  deleteQuietly(SUBJECT)
  await page.getByRole("button", { name: "Stop" }).click()
  await onSubjectsWithMessage(page, url)
})

test("Try again pressed after the delete goes to Subjects", async ({
  page,
}) => {
  server.world.script([{ steps: [{ error: "overloaded" }] }])
  const { url } = await open(page)
  await box(page).fill("go on")
  await page.getByRole("button", { name: "Send" }).click()
  const again = page.getByRole("button", { name: "Try again" })
  await expect(again).toBeVisible()
  deleteQuietly(SUBJECT)
  await again.click()
  await onSubjectsWithMessage(page, url)
})

test("deleted while the teacher writes: within 5 s, and never the failure line", async ({
  page,
}) => {
  server.world.script([{ steps: [write("Half an answer"), { wait: 60_000 }] }])
  const frames = await record(page)
  const { url } = await open(page)
  await box(page).fill("go on")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByText("Half an answer")).toBeVisible()
  expect((await post(`${url}/api/subjects/${SUBJECT}/delete`, {})).status).toBe(
    200
  )
  await onSubjectsWithMessage(page, url)
  // The recorder is alive: it saw the message.
  expect(shown(frames, MESSAGE).length).toBeGreaterThan(0)
  expect(shown(frames, "Try again")).toEqual([])
  expect(shown(frames, "Page not found")).toEqual([])
})

test("a reload after the delete goes to Subjects with the message", async ({
  page,
}) => {
  const frames = await record(page)
  const { url, chatId } = await open(page, { cut: true })
  await box(page).fill("not sent")
  deleteQuietly(SUBJECT)
  await page.reload()
  await onSubjectsWithMessage(page, url)
  expect(await draftKeys(page, chatId)).toEqual([])
  expect(shown(frames, "Page not found")).toEqual([])
})

test("a chat never opened in this tab is Page not found, with no message", async ({
  page,
}) => {
  const { url } = await server.start()
  const chatId = await newChat(url, SUBJECT)
  deleteQuietly(SUBJECT)
  await page.goto(`${url}/chat/${chatId}`)
  await expect(
    page.getByRole("heading", { name: "Page not found" })
  ).toBeVisible()
  await notShown(page.getByText(MESSAGE))
})

test("a bare 404 keeps the text and the page", async ({ page }) => {
  await page.route("**/say", (r) =>
    r.fulfill({ status: 404, body: "Not Found" })
  )
  const { url, chatId } = await open(page)
  await box(page).fill("kept")
  const said = page.waitForResponse((r) => r.url().endsWith("/say"))
  await page.getByRole("button", { name: "Send" }).click()
  expect((await said).status()).toBe(404)
  // A send's "gone" leaves at once; this long is enough to have left.
  await page.waitForTimeout(1_500)
  await expect(box(page)).toHaveValue("kept")
  await expect(page).toHaveURL(`${url}/chat/${chatId}`)
  expect(await draftKeys(page, chatId)).toContain(`plato.v2.draft.${chatId}`)
})

test("Back to Subjects keeps the unsent text of a chat made since it was drawn", async ({
  page,
}) => {
  const { url } = await server.start()
  // No stream, or the list draws itself again with the new chat before it is
  // left, and the page Back shows would know of it.
  await page.route("**/api/subjects/events", (r) => r.abort())
  await page.goto(`${url}/chat`)
  await page.getByRole("button", { name: "New subject" }).click()
  await page.waitForURL(/\/chat\/[\w-]{36}$/)
  const chatId = page.url().split("/").at(-1)!
  await box(page).fill("unsent words")
  await page.goBack()
  await expect(
    page.getByRole("heading", { level: 1, name: "Subjects" })
  ).toBeVisible()
  await page.waitForTimeout(1_000)
  expect(await draftKeys(page, chatId)).toContain(`plato.v2.draft.${chatId}`)
})
