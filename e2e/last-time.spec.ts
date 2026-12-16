import { spawn, type ChildProcess } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test, type BrowserContext, type Page } from "@playwright/test"

import { E2E_COOKIE_SECRET, E2E_PASSCODE, fakeChatGPTURL } from "./auth"
import { ENC, Seed } from "./seed"

// v1.6 T008 (FR-009, SC-004, wireframe C, D60–D62): the line where Read
// resumes says how many learning days ago the learner stopped. The learner's
// time zone is Tokyo's, on a server of its own, and the browser's is another,
// so a day counted in UTC or in the browser's zone comes out wrong.

const ZONE = "Asia/Tokyo"
test.use({ timezoneId: "America/New_York" })

const root = join(import.meta.dirname, "..")
const LESSON = ENC.lessons[0]
const KEY = `read:${ENC.id}:${LESSON}`
const SECTION_2 = "Why longer keys matter"
const FROM_START = "Read from the start"
const line = (words: string) => `${words} · ${FROM_START}`
const TODAY = line("Picking up where you stopped")
const YESTERDAY = line("You stopped here yesterday")
const daysAgo = (n: number) => line(`You stopped here ${n} days ago`)

/** A Tokyo time, `day` days after 1 March 2027. */
const tokyo = (day: number, time: string) =>
  Date.parse(`2027-03-01T${time}:00+09:00`) + day * 86_400_000

let dir: string
let server: ChildProcess
let url: string
let seed: Seed

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "plato-e2e-last-"))
  const dbPath = join(dir, "plato.db")
  const port = await new Promise<number>((ok, fail) => {
    const s = createServer()
    s.once("error", fail)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })
  url = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, [".next/standalone/server.js"], {
    cwd: root,
    stdio: "ignore",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      PLATO_DB_PATH: dbPath,
      PLATO_CONTENT_DIR: join(root, "e2e/fixtures/content"),
      PLATO_BUILT_DIR: `${dbPath}.built`,
      PLATO_CREDENTIALS_DIR: `${dbPath}.credentials`,
      PLATO_CHATGPT_FAKE_URL: new URL(fakeChatGPTURL).origin,
      PLATO_PASSCODE: E2E_PASSCODE,
      PLATO_COOKIE_SECRET: E2E_COOKIE_SECRET,
      PLATO_TEST_HOOKS: "1",
      PLATO_TIME_ZONE: ZONE,
    },
  })
  await expect
    .poll(
      () =>
        fetch(`${url}/unlock`).then(
          (r) => r.status,
          () => 0
        ),
      { timeout: 60_000, intervals: [100] }
    )
    .toBe(200)
  seed = new Seed(dbPath)
})
test.afterAll(async () => {
  seed?.close()
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise((r) => server.once("exit", r))
    server.kill("SIGKILL")
    await exited
  }
  rmSync(dir, { recursive: true, force: true })
})

const heading = (page: Page) =>
  page.getByRole("heading", { level: 2, name: SECTION_2, exact: true })
const resumeLine = (page: Page) => page.locator('[data-slot="read-resume"]')
const localCopy = (page: Page) =>
  page.evaluate((k) => {
    const raw = localStorage.getItem(`plato:draft:${k}`)
    return raw ? (JSON.parse(raw) as { text: string; updatedAt: number }) : null
  }, KEY)

/** Lesson 1 at Read, left at section `text` at `at` on the server's copy. */
function stoppedAt(at: number | null, text = "2") {
  seed
    .reset()
    .chatgpt({ offerSeen: true })
    .startLesson(ENC.id, LESSON, { step: "read" })
    .guess(ENC.id, LESSON, "g-caesar", "g-caesar-millions")
  if (at !== null) seed.saveDraft(KEY, text, at)
  return seed.session(ENC.id, { unit: "lesson", lessonId: LESSON })
}

/** Opens Read in a new tab at `at`. */
async function openAt(context: BrowserContext, at: number, session: string) {
  const page = await context.newPage()
  await page.clock.setFixedTime(at)
  await page.goto(`${url}/session/${session}`)
  // Today starts a session again after × has ended it.
  const start = page.getByRole("button", { name: "Start session" })
  const done = page.getByRole("button", { name: "Done reading" })
  await expect(start.or(done)).toBeVisible()
  if (await start.isVisible()) await start.click()
  await expect(done).toBeVisible()
  return page
}

/** Opened at the saved section, so the app has scrolled, with these words. */
async function expectLine(page: Page, words: string) {
  await expect(resumeLine(page)).toHaveText(words)
  await expect(heading(page)).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
}

/** The learner scrolls a little and stays in the section. */
async function scrollWithin(page: Page) {
  const before = await page.evaluate(() => window.scrollY)
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        window.addEventListener("scroll", () => done(), { once: true })
        window.scrollBy(0, 30)
      })
  )
  expect(await page.evaluate(() => window.scrollY)).toBe(before + 30)
}

/** An image above the place takes its room late. */
async function lateImage(page: Page) {
  await page.evaluate(() => {
    const image = document.createElement("div")
    image.style.height = "400px"
    document.querySelector("article h1")!.after(image)
  })
}

/** What a browser does when the learner switches to another tab or app. */
async function switchTo(page: Page, state: "hidden" | "visible") {
  await page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", {
      value,
      configurable: true,
    })
    document.dispatchEvent(new Event("visibilitychange"))
  }, state)
}

const WAYS = {
  "by ×": async (page: Page) => {
    await page
      .getByRole("button", { name: "Exit session, progress saved" })
      .click()
    await expect(page).toHaveURL(`${url}/`)
    await page.close()
  },
  "to another page in Plato": async (page: Page) => {
    await page.goto(`${url}/library`)
    await page.close()
  },
  "by closing the tab": async (page: Page) => {
    const closed = page.waitForEvent("close")
    await page.close({ runBeforeUnload: true })
    await closed
  },
  "by switching away, then closing it there": async (page: Page) => {
    await switchTo(page, "hidden")
    await expect
      .poll(() => seed.draftAt(KEY), { timeout: 3000 })
      .toBe((await localCopy(page))?.updatedAt)
    // Closed in the background: no event runs.
    await page.close()
  },
}

test.describe("the words (SC-004)", () => {
  for (const [name, left, resumed, words] of [
    ["03:59 then 04:01", tokyo(0, "03:59"), tokyo(0, "04:01"), YESTERDAY],
    ["2 days later", tokyo(0, "12:00"), tokyo(2, "12:00"), daysAgo(2)],
    ["3 days later", tokyo(0, "23:00"), tokyo(3, "05:00"), daysAgo(3)],
    ["40 days later", tokyo(0, "12:00"), tokyo(40, "12:00"), daysAgo(40)],
    ["04:01 then 23:59", tokyo(0, "04:01"), tokyo(0, "23:59"), TODAY],
    ["saved later than now", tokyo(2, "12:00"), tokyo(0, "12:00"), TODAY],
  ] as const)
    test(`${name} @phone`, async ({ context }) => {
      const calls = async () => (await fetch(fakeChatGPTURL)).json()
      const before = await calls()
      const page = await openAt(context, resumed, stoppedAt(left))
      await expectLine(page, words)
      await page.getByRole("button", { name: FROM_START }).click()
      await expect(
        page
          .getByRole("main")
          .getByRole("heading", { level: 1, name: "Locks with one key" })
      ).toBeFocused()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      // The words were chosen when Read opened.
      await expect(resumeLine(page)).toHaveText(words)
      expect(await calls()).toEqual(before)
    })

  test("no saved section shows no line", async ({ context }) => {
    for (const text of [null, ""]) {
      const session = stoppedAt(text === null ? null : tokyo(0, "12:00"), "")
      const page = await openAt(context, tokyo(3, "12:00"), session)
      await page.waitForTimeout(300)
      await expect(resumeLine(page)).toHaveCount(0)
      await expect(page.getByText("You stopped here")).toHaveCount(0)
      await page.close()
    }
  })

  test.describe("on a 2x screen, as every phone this narrow has", () => {
    // At 1x, Chromium on Linux rounds each letter's width to whole pixels,
    // which makes the line wider than on any phone.
    test.use({ deviceScaleFactor: 2 })

    test("the 40-day line fits one line at 320 px @phone", async ({
      context,
    }) => {
      const page = await openAt(
        context,
        tokyo(40, "12:00"),
        stoppedAt(tokyo(0, "12:00"))
      )
      await page.setViewportSize({ width: 320, height: 640 })
      await expect(resumeLine(page)).toHaveText(daysAgo(40))
      const { lines, link, widths } = await resumeLine(page).evaluate((p) => {
        const range = document.createRange()
        range.setStartBefore(p.firstChild!)
        range.setEndBefore(p.querySelector("button")!)
        const tops = [...range.getClientRects()].map((r) => Math.round(r.top))
        const button = p.querySelector("button")!.getBoundingClientRect()
        const text = range.getBoundingClientRect()
        return {
          lines: new Set(tops).size,
          link: {
            sameLine: button.top < text.bottom && button.bottom > text.top,
            inside: button.right <= 320,
          },
          widths: `line ${p.clientWidth}, words ${text.width}, link ${button.width}`,
        }
      })
      expect(lines, widths).toBe(1)
      expect(link, widths).toEqual({ sameLine: true, inside: true })
    })
  })
})

test.describe("when the learner last worked (D60, D61)", () => {
  for (const [name, leave] of Object.entries(WAYS)) {
    test(`a scroll on day 2 counts, left ${name}`, async ({ context }) => {
      const session = stoppedAt(tokyo(0, "12:00"))
      const second = await openAt(context, tokyo(1, "12:00"), session)
      await expectLine(second, YESTERDAY)
      await scrollWithin(second)
      // Left later than the scroll: it is the time of the scroll that is kept.
      await second.clock.setFixedTime(tokyo(1, "12:30"))
      await leave(second)
      const third = await openAt(context, tokyo(2, "12:00"), session)
      await expectLine(third, YESTERDAY)
      expect(await localCopy(third)).toEqual({
        text: "2",
        updatedAt: tokyo(1, "12:00"),
      })
    })

    test(`only looking on day 2 does not, left ${name}`, async ({
      context,
    }) => {
      const session = stoppedAt(tokyo(0, "12:00"))
      const second = await openAt(context, tokyo(1, "12:00"), session)
      await expectLine(second, YESTERDAY)
      // Past the resume scroll's own events.
      await second.waitForTimeout(300)
      if (name.startsWith("by switching")) {
        await switchTo(second, "hidden")
        await second.waitForTimeout(500)
        await second.close()
      } else await leave(second)
      const third = await openAt(context, tokyo(2, "12:00"), session)
      await expectLine(third, daysAgo(2))
      expect(seed.draftAt(KEY)).toBe(tokyo(0, "12:00"))
    })
  }

  for (const scrollAgain of [false, true])
    test(`a page left open, ${scrollAgain ? "scrolled" : "not scrolled"} on day 2`, async ({
      context,
    }) => {
      const session = stoppedAt(tokyo(0, "10:00"))
      const open = await openAt(context, tokyo(0, "12:00"), session)
      await expectLine(open, TODAY)
      await scrollWithin(open)
      await switchTo(open, "hidden")
      await expect.poll(() => seed.draftAt(KEY)).toBe(tokyo(0, "12:00"))

      await open.clock.setFixedTime(tokyo(1, "12:00"))
      await switchTo(open, "visible")
      await expect(resumeLine(open)).toHaveText(TODAY)
      if (scrollAgain) await scrollWithin(open)
      else {
        // The page moving by itself is no scroll on day 2 either.
        const offset = () => open.evaluate(() => window.scrollY)
        const before = await offset()
        await lateImage(open)
        await expect.poll(offset).toBeGreaterThan(before + 300)
        await open.waitForTimeout(300)
      }
      await switchTo(open, "hidden")
      await open.waitForTimeout(500)
      const third = await openAt(context, tokyo(2, "12:00"), session)
      await expectLine(third, scrollAgain ? YESTERDAY : daysAgo(2))
    })

  for (const way of ["by switching away", "by ×"])
    test(`a page left open, then left ${way}, keeps a later page's place`, async ({
      context,
    }) => {
      const session = stoppedAt(tokyo(0, "10:00"))
      const open = await openAt(context, tokyo(0, "12:00"), session)
      await expectLine(open, TODAY)
      await scrollWithin(open)
      // Saved without leaving, so it also stands when no leaving is seen.
      await expect
        .poll(() => seed.draftAt(KEY), { timeout: 3000 })
        .toBe(tokyo(0, "12:00"))

      const later = await openAt(context, tokyo(1, "12:00"), session)
      await expectLine(later, YESTERDAY)
      await later.evaluate(() => window.scrollTo(0, 0))
      await expect.poll(() => seed.draft(KEY), { timeout: 3000 }).toBe("")
      await later.close()

      await open.clock.setFixedTime(tokyo(2, "12:00"))
      if (way === "by ×") {
        await open
          .getByRole("button", { name: "Exit session, progress saved" })
          .click()
        await expect(open).toHaveURL(`${url}/`)
      } else await switchTo(open, "hidden")
      await open.waitForTimeout(500)
      const kept = { text: "", updatedAt: tokyo(1, "12:00") }
      expect(await localCopy(open)).toEqual(kept)
      expect(seed.draft(KEY)).toBe(kept.text)
      expect(seed.draftAt(KEY)).toBe(kept.updatedAt)
    })

  test("what moves the page without the learner does not count @phone", async ({
    context,
  }) => {
    const session = stoppedAt(tokyo(0, "12:00"))
    const page = await openAt(context, tokyo(1, "12:00"), session)
    await expectLine(page, YESTERDAY)
    await page.waitForTimeout(300)
    const offset = () => page.evaluate(() => window.scrollY)
    const before = await offset()
    await lateImage(page)
    await expect.poll(offset).toBeGreaterThan(before + 300)
    await expect(heading(page)).toBeInViewport()
    await page.waitForTimeout(300)
    // Turning the phone.
    const size = page.viewportSize()!
    await page.setViewportSize({ width: size.height, height: size.width })
    await page.waitForTimeout(300)
    await page.setViewportSize(size)
    await page.waitForTimeout(300)
    // A taller window, which the end of the page pushes back up.
    const last = await offset()
    const room = await page.evaluate(
      () => document.documentElement.scrollHeight - window.scrollY
    )
    await page.setViewportSize({ width: size.width, height: room + 200 })
    await expect.poll(offset).toBeLessThan(last)
    await page.waitForTimeout(300)
    await switchTo(page, "hidden")
    await page.waitForTimeout(500)
    expect(await localCopy(page)).toBeNull()
    expect(seed.draftAt(KEY)).toBe(tokyo(0, "12:00"))
  })

  test("scrolling a look-back neither counts nor moves the place", async ({
    context,
  }) => {
    const session = stoppedAt(tokyo(0, "10:00"))
    const page = await openAt(context, tokyo(0, "12:00"), session)
    await expectLine(page, TODAY)
    // The steps row is at the top of the page, where no section is reached.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(async () => (await localCopy(page))?.text).toBe("")
    await switchTo(page, "hidden")
    await expect.poll(() => seed.draftAt(KEY)).toBe(tokyo(0, "12:00"))

    await page.clock.setFixedTime(tokyo(1, "12:00"))
    await switchTo(page, "visible")
    await page
      .getByRole("list", { name: "Lesson steps" })
      .getByRole("button", { name: /Guess first/ })
      .click()
    await expect(page.locator('[data-slot="look-back"]')).toBeVisible()
    // Short enough that the look-back scrolls too.
    await page.setViewportSize({ width: 1280, height: 300 })
    await page.waitForTimeout(300)
    await scrollWithin(page)
    await switchTo(page, "hidden")
    await page.waitForTimeout(500)
    const kept = { text: "", updatedAt: tokyo(0, "12:00") }
    expect(await localCopy(page)).toEqual(kept)
    expect(seed.draft(KEY)).toBe(kept.text)
    expect(seed.draftAt(KEY)).toBe(kept.updatedAt)
  })
})

test("the newer of the browser's and the server's copy decides", async ({
  context,
}) => {
  const [older, newer] = [tokyo(0, "12:00"), tokyo(2, "12:00")]
  for (const [local, remote] of [
    [newer, older],
    [older, newer],
  ]) {
    // The newer copy is at section 2, the older at section 1.
    const session = stoppedAt(remote, remote === newer ? "2" : "1")
    const other = await context.newPage()
    await other.goto(`${url}/library`)
    await other.evaluate(
      ([k, v]) => localStorage.setItem(`plato:draft:${k}`, v),
      [
        KEY,
        JSON.stringify({ text: local === newer ? "2" : "1", updatedAt: local }),
      ]
    )
    await other.close()
    const page = await openAt(context, tokyo(5, "12:00"), session)
    await expectLine(page, daysAgo(3))
    await page.close()
  }
})
