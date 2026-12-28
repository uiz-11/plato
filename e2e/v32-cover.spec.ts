import Database from "better-sqlite3"
import { join } from "node:path"

import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { fakeMicrophone } from "./microphone"
import { speechEnv } from "./speech"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.2 T004: a change of page shows the frame of the page asked for at once
// (FR-006, SC-007).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const cover = (page: Page) => page.locator("[data-slot=cover]")
const waiting = (page: Page) => page.locator("[data-slot=cover-wait]")
const late = (page: Page) => page.locator("[data-slot=cover-late]")
const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const row = (page: Page) => page.getByRole("link", { name: /The Moon/ })
const arrow = (page: Page) =>
  page.getByRole("link", { name: "Back to Subjects" })
const title = (page: Page) => page.getByRole("heading", { name: "Subjects" })
const heading = (page: Page) => page.getByRole("heading", { name: "The Moon" })
const messages = (page: Page) => page.locator("[data-slot=chat-entries]")

/** A started server with one named subject, on Subjects. */
async function begin(page: Page, env?: ReturnType<typeof speechEnv>) {
  const { url } = await server.start({ env })
  const id = await newChat(url, "cover-subject")
  const db = new Database(join(server.world.dataDir, "plato.db"))
  db.prepare("update subject set name = 'The Moon' where id <> 'reviews'").run()
  db.prepare(
    "insert into entry (lesson_id, who, kind, body, created_at) values (?, 'learner', 'text', ?, ?)"
  ).run(id, '{"text":"Why is it round?"}', Date.now())
  db.close()
  await page.goto(url)
  await expect(row(page)).toBeVisible()
  // The page has taken over once + answers; a press before would load whole.
  await page.waitForLoadState("networkidle").catch(() => {})
  return { url, id }
}

/**
 * Keeps Next's requests for `path`, and all others for it too with `all`,
 * until the returned function is called.
 */
async function hold(page: Page, path: string, all = false) {
  let release!: () => void
  const gate = new Promise<void>((done) => (release = done))
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (all || route.request().headers().rsc) await gate
      await route.continue().catch(() => {})
    }
  )
  return release
}

const times = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { seen: Record<string, number> }).seen
  )

/** Notes when each part is first in a painted frame, from the last press. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen: Record<string, number> = {}
    let from = 0
    Object.assign(window, { seen })
    addEventListener("pointerup", () => (from = performance.now()), true)
    addEventListener("popstate", () => (from = performance.now()), true)
    const parts = {
      frame: "[data-slot=cover]",
      loading: "[data-slot=cover-wait]",
      content: "[data-slot=chat-entries] [data-id]",
    }
    const look = () => {
      for (const [name, at] of Object.entries(parts))
        if (from && !(name in seen) && document.querySelector(at))
          seen[name] = performance.now() - from
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })

for (const width of [1280, 390, 320])
  test.describe(`at ${width} px @webkit`, () => {
    test.use({ viewport: { width, height: 700 } })

    test("a chat shows its frame, then Loading, then its messages", async ({
      page,
    }) => {
      const { id } = await begin(page)
      const release = await hold(page, `/chat/${id}`)
      await watch(page)
      await row(page).click()
      await expect(heading(page)).toBeVisible()
      await expect(arrow(page)).toBeVisible()
      await expect(box(page)).toHaveAttribute("readonly", "")
      // Off, so that a press made under a frame waits for the page's own.
      await expect(
        cover(page).getByRole("button", { name: "Subject actions" })
      ).toBeDisabled()
      await expect(waiting(page)).toHaveText("Loading…")
      setTimeout(release, 2000)
      await expect(cover(page)).toHaveCount(0)
      await expect(messages(page)).toContainText("Why is it round?")
      const seen = await times(page)
      expect(seen.frame).toBeLessThan(1000)
      expect(seen.loading).toBeGreaterThanOrEqual(450)
      expect(seen.content).toBeGreaterThan(seen.loading)
      await expect(box(page)).not.toHaveAttribute("readonly", "")
    })

    test("the header and the box stand as in the page", async ({ page }) => {
      const { id } = await begin(page)
      const places = () =>
        page.evaluate(() => {
          const top = document.querySelector("[data-slot=cover]") ?? document
          return [
            "header",
            "header h1",
            "[data-slot=back-arrow]",
            "[aria-label='Subject actions']",
            "[data-slot=chat-bar]",
            "[data-slot=chat-box]",
            "[data-slot=chat-add]",
            "[data-slot=chat-microphone]",
          ].map((at) => {
            const r = top.querySelector(at)!.getBoundingClientRect()
            return [at, r.x, r.y, r.width, r.height]
          })
        })
      const release = await hold(page, `/chat/${id}`)
      await row(page).click()
      await expect(heading(page)).toBeVisible()
      const framed = await places()
      release()
      await expect(cover(page)).toHaveCount(0)
      expect(await places()).toEqual(framed)
    })

    test("the frames have the pixels of their pages, light and dark", async ({
      page,
    }) => {
      test.setTimeout(90_000)
      const { url, id } = await begin(page)
      /** What is painted where each of `at` stands. */
      const shots = async (at: string[]) => {
        await page.mouse.move(0, 0)
        await page.evaluate(() =>
          (document.activeElement as HTMLElement | null)?.blur()
        )
        const taken: Buffer[] = []
        for (const one of at) {
          const clip = await page
            .locator(one)
            .filter({ visible: true })
            .last()
            .boundingBox()
          taken.push(
            await page.screenshot({ clip: clip!, animations: "disabled" })
          )
        }
        return taken
      }
      const chatParts = ["header:has(h1)", "[data-slot=chat-bar]"]
      const shell =
        width < 768
          ? ["[data-slot=phone-header]", "[data-slot=phone-tabs]"]
          : ["[data-slot=sidebar]"]
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme })
        // A load the last press left under way can take this one's place.
        await expect(async () => void (await page.goto(url))).toPass()
        await page.waitForLoadState("networkidle").catch(() => {})
        let release = await hold(page, `/chat/${id}`)
        await row(page).click()
        await expect(waiting(page)).toBeVisible()
        const chatFrame = await shots(chatParts)
        release()
        await expect(cover(page)).toHaveCount(0)
        await expect(messages(page)).toContainText("Why is it round?")
        const chatPage = await shots(chatParts)
        chatParts.forEach((part, i) =>
          expect
            .soft(chatFrame[i].equals(chatPage[i]), `${part} ${colorScheme}`)
            .toBe(true)
        )
        await page.unrouteAll({ behavior: "ignoreErrors" })
        await page.reload()
        await expect(messages(page)).toContainText("Why is it round?")
        release = await hold(page, "/")
        await arrow(page).click()
        await expect(waiting(page)).toBeVisible()
        const listFrame = await shots(shell)
        release()
        await expect(cover(page)).toHaveCount(0)
        const listPage = await shots(shell)
        shell.forEach((part, i) =>
          expect
            .soft(listFrame[i].equals(listPage[i]), `${part} ${colorScheme}`)
            .toBe(true)
        )
        await page.unrouteAll({ behavior: "ignoreErrors" })
      }
    })

    test("Subjects shows its frame, and the shell in it works", async ({
      page,
    }) => {
      const { url, id } = await begin(page)
      await page.goto(`${url}/chat/${id}`)
      await expect(messages(page)).toContainText("Why is it round?")
      const release = await hold(page, "/")
      await arrow(page).click()
      await expect(title(page)).toBeVisible()
      await expect(cover(page).locator("h1")).toHaveText("Subjects")
      await expect(waiting(page)).toHaveText("Loading…")
      const dark = () =>
        page.evaluate(() => document.documentElement.classList.contains("dark"))
      const was = await dark()
      await cover(page)
        .getByRole("button", { name: /theme|light|dark/i })
        .filter({ visible: true })
        .click()
      await expect.poll(dark).toBe(!was)
      await cover(page)
        .getByRole("link", { name: "Settings" })
        .filter({ visible: true })
        .click()
      // Next opens Settings at once, or when the answer under way comes (D65).
      await page.waitForTimeout(2000)
      release()
      await expect(page).toHaveURL(/\/settings$/)
      await expect(cover(page)).toHaveCount(0)
      // Subjects does not come over it later.
      await page.waitForTimeout(1000)
      await expect(page).toHaveURL(/\/settings$/)
    })
  })

test("Settings pressed when the answer does not come: a whole page @webkit", async ({
  page,
  browserName,
}) => {
  const { url, id } = await begin(page)
  await page.goto(`${url}/chat/${id}`)
  await expect(messages(page)).toContainText("Why is it round?")
  const release = await hold(page, "/")
  await arrow(page).click()
  await expect(title(page)).toBeVisible()
  await cover(page)
    .getByRole("link", { name: "Settings" })
    .filter({ visible: true })
    .click()
  // Next may open Settings at once (D65).
  await expect(page).toHaveURL((to) => !to.pathname.startsWith("/chat/"), {
    timeout: 8000,
  })
  if (browserName === "webkit" && new URL(page.url()).pathname === "/") {
    // Its failed request for Subjects won (D65): Subjects, loaded whole.
    await expect(cover(page)).toHaveCount(0)
    await expect(row(page)).toBeVisible()
    // Requests for Subjects arrive again before the next press.
    release()
    await page.waitForLoadState("load")
    await page.waitForTimeout(500)
    await page
      .getByRole("link", { name: "Settings" })
      .filter({ visible: true })
      .click()
  }
  await expect(page).toHaveURL(/\/settings$/, { timeout: 8000 })
  await expect(cover(page)).toHaveCount(0)
  // Held for 8 s in all.
  await page.waitForTimeout(2000)
  release()
  await page.waitForTimeout(1000)
  await expect(page).toHaveURL(/\/settings$/)
})

test("+ in the frame of Subjects makes one subject and opens it", async ({
  page,
}) => {
  const { url, id } = await begin(page)
  await page.goto(`${url}/chat/${id}`)
  await expect(messages(page)).toContainText("Why is it round?")
  const release = await hold(page, "/")
  await arrow(page).click()
  await expect(title(page)).toBeVisible()
  await cover(page)
    .getByRole("button", { name: "New subject" })
    .filter({ visible: true })
    .click()
  await expect(page).toHaveURL(
    (to) => to.pathname.startsWith("/chat/") && !to.pathname.endsWith(id)
  )
  await expect(cover(page)).toHaveCount(0)
  release()
  await page.waitForTimeout(500)
  await expect(page.getByRole("heading", { name: "New subject" })).toBeVisible()
  const db = new Database(join(server.world.dataDir, "plato.db"))
  expect(
    db
      .prepare("select count(*) from subject where id <> 'reviews'")
      .pluck()
      .get()
  ).toBe(2)
  db.close()
})

test("the arrow in a chat's frame keeps the chat from opening later", async ({
  page,
}) => {
  const { id } = await begin(page)
  const release = await hold(page, `/chat/${id}`)
  await row(page).click()
  await expect(heading(page)).toBeVisible()
  await arrow(page).click()
  await expect(cover(page)).toHaveCount(0)
  await expect(title(page)).toBeVisible()
  release()
  await page.waitForTimeout(1000)
  await expect(page).not.toHaveURL(/\/chat\//)
  await expect(title(page)).toBeVisible()
})

test("Tab reaches nothing under a frame", async ({ page }) => {
  const { id } = await begin(page)
  const release = await hold(page, `/chat/${id}`)
  await row(page).click()
  await expect(heading(page)).toBeVisible()
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab")
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body ||
          !!document.activeElement?.closest("[data-slot=cover]")
      )
    ).toBe(true)
  }
  release()
})

test("after 5 s: Plato can't be reached, and the page shows once it can", async ({
  page,
}) => {
  await fakeMicrophone(page)
  const { id } = await begin(page, speechEnv())
  await page.evaluate(
    (id) => localStorage.setItem(`plato.v2.draft.${id}`, "kept words"),
    id
  )
  const release = await hold(page, `/chat/${id}`, true)
  await row(page).click()
  await expect(box(page)).toHaveValue("kept words")
  const microphone = page.locator("[data-slot=chat-microphone]")
  await microphone.click()
  await expect(microphone).not.toHaveAttribute("aria-disabled", "true")
  const before = await page.locator("[data-slot=chat-box]").boundingBox()
  await expect(late(page)).toHaveText("Can’t reach Plato", { timeout: 7000 })
  await expect(waiting(page)).toHaveCount(0)
  await expect(microphone).toHaveAttribute("aria-disabled", "true")
  await expect(page.locator("[data-slot=chat-add]")).toHaveCSS("opacity", "0.5")
  await expect(box(page)).toHaveCSS("opacity", "1")
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled()
  expect(await page.locator("[data-slot=chat-box]").boundingBox()).toEqual(
    before
  )
  const asked = () => page.evaluate(() => window.__microphone.asked)
  expect(await asked()).toBe(0)
  release()
  await expect(cover(page)).toHaveCount(0)
  await expect(messages(page)).toContainText("Why is it round?")
  // With the messages there, the same press asks for the microphone.
  // The page may have come as a whole one (D64), and then takes presses only
  // once it has taken over.
  await page.waitForFunction(() =>
    Object.keys(
      document.querySelector("[data-slot=chat-microphone]") ?? {}
    ).some((key) => key.startsWith("__reactProps"))
  )
  await microphone.click()
  await expect(page.locator("[data-slot=chat-voice]")).toHaveText(
    /^Listening \d:\d\d$/
  )
  expect(await asked()).toBe(1)
})

test("a new subject: the page stays until Plato has made it, then the frame", async ({
  page,
}) => {
  await begin(page)
  let release!: () => void
  const gate = new Promise<void>((done) => (release = done))
  let releaseChat!: () => void
  const chat = new Promise<void>((done) => (releaseChat = done))
  await page.route(/.*/, async (route) => {
    const request = route.request()
    if (request.method() === "POST") await gate
    else if (new URL(request.url()).pathname.startsWith("/chat/")) await chat
    await route.continue().catch(() => {})
  })
  await page
    .getByRole("button", { name: "New subject" })
    .filter({ visible: true })
    .click()
  await page.waitForTimeout(1000)
  await expect(cover(page)).toHaveCount(0)
  await expect(title(page)).toBeVisible()
  release()
  await expect(cover(page)).toHaveAttribute("data-frame", "chat")
  await expect(page.getByRole("heading", { name: "New subject" })).toBeVisible()
  releaseChat()
  await expect(cover(page)).toHaveCount(0)
})

test("a request that was lost is made again as a whole page", async ({
  page,
}) => {
  const { id } = await begin(page)
  // Next's own request never ends.
  await page.route(
    (url) => url.pathname === `/chat/${id}`,
    (route) => {
      if (!route.request().headers().rsc) return route.continue()
    }
  )
  await row(page).click()
  await expect(messages(page)).toContainText("Why is it round?", {
    timeout: 12_000,
  })
  await expect(cover(page)).toHaveCount(0)
})

test("a proxy's 502, 503 and 504 are no answer of Plato's", async ({
  page,
}) => {
  const { id } = await begin(page)
  const gone = [502, 503, 504]
  let asked = 0
  await page.route(
    (url) => url.pathname === `/chat/${id}`,
    (route) => {
      const request = route.request()
      // Next's own request never ends.
      if (request.headers().rsc) return
      if (request.resourceType() === "document") return route.continue()
      const status = gone[asked++]
      return status
        ? route.fulfill({ status, body: "Bad gateway" })
        : route.continue()
    }
  )
  await row(page).click()
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(gone.length)
  await expect(late(page)).toHaveText("Can’t reach Plato")
  await expect(cover(page)).toHaveCount(1)
  await expect(messages(page)).toContainText("Why is it round?", {
    timeout: 10_000,
  })
  await expect(cover(page)).toHaveCount(0)
})

test("the browser's back and forward", async ({ page }) => {
  const { url, id } = await begin(page)
  await row(page).click()
  await expect(messages(page)).toContainText("Why is it round?")

  // This tab has Subjects: they show at once, with the answer held.
  const releaseList = await hold(page, "/")
  await watch(page)
  await page.goBack()
  await expect(row(page)).toBeVisible({ timeout: 100 })
  releaseList()
  await expect(cover(page)).toHaveCount(0)

  // Forward to a chat the tab no longer has, after a reload.
  await page.reload()
  await expect(row(page)).toBeVisible()
  await page.unrouteAll({ behavior: "ignoreErrors" })
  const releaseChat = await hold(page, `/chat/${id}`)
  await page.goForward()
  await expect(heading(page)).toBeVisible()
  await expect(waiting(page)).toHaveText("Loading…")
  releaseChat()
  await expect(cover(page)).toHaveCount(0)
  await expect(messages(page)).toContainText("Why is it round?")

  // Back from a chat that was reloaded: the frame of Subjects.
  await page.unrouteAll({ behavior: "ignoreErrors" })
  await page.goto(url)
  await row(page).click()
  await expect(messages(page)).toContainText("Why is it round?")
  await page.reload()
  await expect(messages(page)).toContainText("Why is it round?")
  const releaseAgain = await hold(page, "/")
  await page.goBack()
  await expect(cover(page)).toHaveAttribute("data-frame", "subjects")
  await expect(title(page)).toBeVisible()
  releaseAgain()
  await expect(cover(page)).toHaveCount(0)
  await expect(row(page)).toBeVisible()
})
