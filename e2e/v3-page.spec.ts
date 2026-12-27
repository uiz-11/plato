import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// v3 T004, first part: a chat that can be used. The built server, the scripted
// teacher, and the page at /chat/<id>.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" })
const stopButton = (page: Page) => page.getByRole("button", { name: "Stop" })
const dots = (page: Page) => page.getByRole("status", { name: "Writing…" })
const entries = (page: Page) => page.locator("[data-slot=chat-entries]")

async function open(page: Page, env?: Record<string, string>) {
  const { url } = await server.start({ env })
  const id = await newChat(url, "page-subject-1")
  await page.goto(`${url}/chat/${id}`)
  return { url, id }
}

async function send(page: Page, text: string) {
  await box(page).fill(text)
  await sendButton(page).click()
}

/** Where the last message ends, and where the box's bar begins. */
const lastAndBar = (page: Page) =>
  page.evaluate(() => {
    const all = document.querySelectorAll("[data-entry]")
    return {
      last: all[all.length - 1].getBoundingClientRect().bottom,
      bar: document
        .querySelector("[data-slot=chat-bar]")!
        .getBoundingClientRect().top,
    }
  })

// How far iOS pulls a page is not seen here: that was measured in the phone app.
// Here: the rule reaches the chat's page, and no other.
test("the page of a chat is not pulled past its ends", async ({ page }) => {
  const { url } = await open(page)
  await expect(entries(page)).toBeVisible()
  const pulled = () =>
    page.evaluate(() => {
      const { overscrollBehaviorX, overscrollBehaviorY } = getComputedStyle(
        document.documentElement
      )
      return [overscrollBehaviorX, overscrollBehaviorY]
    })
  expect(await pulled()).toEqual(["auto", "none"])
  await page.goto(url)
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  expect(await pulled()).toEqual(["auto", "auto"])
})

test("each piece shows before the next; the title follows the name", async ({
  page,
}) => {
  server.world.script([
    {
      steps: [
        { wait: 1500 },
        write("First piece"),
        { wait: 3000 },
        { tool: "name_subject", args: { name: "Borrowing" } },
        write("Second piece"),
      ],
    },
  ])
  // The page says the learner is there, which holds back an upgrade.
  const here = page.waitForRequest((r) => r.url().endsWith("/here"))
  await open(page)
  await here
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "New subject"
  )
  await expect(entries(page)).toContainText("What do you want to learn?")
  await expect(sendButton(page)).toBeDisabled()

  await send(page, "What is a borrow?\n  let a = 1;\n\nwhy")
  // Before the first piece: the dots under "Teacher", which has no time yet.
  await expect(dots(page)).toBeVisible()
  await expect(entries(page)).toContainText("Teacher")
  await expect(stopButton(page)).toBeVisible()
  await expect(box(page)).toHaveValue("")
  // As it was typed, lines and spaces.
  expect(
    await page
      .locator("[data-entry=learner] > div")
      .evaluate((e) => e.textContent)
  ).toBe("What is a borrow?\n  let a = 1;\n\nwhy")
  await expect(page.locator("[data-entry=learner] small")).toHaveText(
    /^You\s\d\d:\d\d$/
  )

  await expect(entries(page)).toContainText("First piece")
  await expect(entries(page)).not.toContainText("Second piece")
  await expect(dots(page)).toBeVisible()
  await expect(entries(page)).toContainText("Second piece")
  await expect(sendButton(page)).toBeVisible()
  await expect(dots(page)).toBeHidden()
  await expect(entries(page)).toContainText(/Teacher \d\d:\d\d/)
  await expect(page.locator("[data-slot=chat-day]")).toHaveText(["Today"])
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Borrowing")
  await expect(page).toHaveTitle("Borrowing · Plato")
  // The ⋯ asks about the name the teacher has just given (D111).
  await page.getByRole("button", { name: "Subject actions" }).click()
  await page.getByRole("menuitem", { name: "Delete subject…" }).click()
  await expect(page.getByRole("alertdialog").getByRole("heading")).toHaveText(
    "Delete “Borrowing”?"
  )
})

test("while the teacher writes, text waits and another chat is answered; Stop ends it", async ({
  page,
}) => {
  server.world.script([
    { match: "Other question", steps: [write("Other answer")] },
    { steps: [write("Half an answer"), { wait: 60_000 }] },
    { steps: [write("Next answer")] },
  ])
  const { url, id } = await open(page)
  await send(page, "A long one")
  await expect(entries(page)).toContainText("Half an answer")

  await box(page).fill("typed meanwhile")
  await box(page).press("Enter")
  await expect(box(page)).toHaveValue("typed meanwhile")
  await expect(page.locator("[data-entry=learner]")).toHaveCount(1)

  const other = await newChat(url, "page-subject-2")
  await post(`${url}/api/chat/${other}/say`, {
    id: "page-message-other",
    text: "Other question",
  })
  await expect
    .poll(async () =>
      (
        await fetch(`${url}/api/chat/${other}/messages`, { headers: AUTH })
      ).text()
    )
    .toContain("Other answer")

  // Unsent text is still there after the page is closed and opened.
  await page.goto("about:blank")
  await page.goto(`${url}/chat/${id}`)
  await expect(box(page)).toHaveValue("typed meanwhile")

  const at = Date.now()
  await stopButton(page).click()
  await expect(sendButton(page)).toBeEnabled()
  expect(Date.now() - at).toBeLessThan(1000)
  await expect(dots(page)).toBeHidden()
  await expect(entries(page)).toContainText("Half an answer")
  await expect(page.locator("[data-slot=chat-error]")).toHaveCount(0)

  await sendButton(page).click()
  await expect(entries(page)).toContainText("typed meanwhile")
  await expect(entries(page)).toContainText("Next answer")
  await expect(box(page)).toHaveValue("")
})

const in2Days = Math.floor(Date.now() / 1000) + 2 * 86_400
const FAILURES: {
  name: string
  steps: Record<string, unknown>[]
  init?: Record<string, unknown>
  says: RegExp
  env?: Record<string, string>
}[] = [
  {
    name: "usage has run out, with a return time",
    steps: [{ error: "rate_limit", resetsAt: in2Days }],
    says: /^Usage limit reached\. Resets [A-Z][a-z]{2} \d+ at \d\d:\d\d · Try again$/,
  },
  {
    name: "usage has run out, without one",
    steps: [{ error: "rate_limit" }],
    says: /^Usage limit reached · Try again$/,
  },
  {
    name: "Claude is signed out",
    steps: [{ error: "authentication_failed" }],
    says: /^Claude is signed out\. Sign in on your computer · Try again$/,
  },
  {
    name: "the teacher fails before its first piece",
    steps: [{ exit: 1 }],
    says: /^Your teacher couldn’t reply · Try again$/,
  },
  {
    name: "the teacher is killed after its second piece",
    steps: [write("one"), write("two"), { exit: 137 }],
    says: /^Your teacher couldn’t finish · Try again$/,
  },
  {
    name: "an answer takes too long, with nothing written",
    steps: [{ hang: true }],
    env: { PLATO_ANSWER_MS: "1500" },
    says: /^Your teacher couldn’t reply · Try again$/,
  },
  {
    name: "an answer takes too long, with one piece",
    steps: [write("one"), { hang: true }],
    env: { PLATO_ANSWER_MS: "3000" },
    says: /^Your teacher couldn’t finish · Try again$/,
  },
  {
    name: "another agent answers",
    init: { model: "another-model" },
    steps: [{ words: "PLANTED-OTHER-AGENT" }],
    says: /^Your teacher couldn’t reply · Try again$/,
  },
]

for (const f of FAILURES)
  test(`${f.name}: the reason, and Try again answers`, async ({ page }) => {
    server.world.script([
      { steps: f.steps, ...(f.init ? { init: f.init } : {}) },
      { steps: [write("Now it works")] },
    ])
    await open(page, f.env)
    await send(page, "Hello there")
    const line = page.locator("[data-slot=chat-error]")
    await expect(line).toHaveText(f.says)
    await expect(sendButton(page)).toBeVisible()
    await expect(entries(page)).toContainText("Hello there")
    await expect(entries(page)).not.toContainText("PLANTED-OTHER-AGENT")
    const before = server.world.starts().length

    await line.getByRole("button", { name: "Try again" }).click()
    await expect(entries(page)).toContainText("Now it works")
    await expect(line).toHaveCount(0)
    await expect(page.locator("[data-entry=learner]")).toHaveCount(1)
    expect(server.world.starts()).toHaveLength(before + 1)
  })

const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Line ${from + i}.`).join(
    "\n\n"
  )

const scrollTop = (page: Page) => entries(page).evaluate((e) => e.scrollTop)

/** How far the learner's last message starts below the top of the chat. */
const mineFromTop = (page: Page) =>
  entries(page).evaluate((area) => {
    const mine = area.querySelectorAll("[data-entry=learner]")
    return (
      mine[mine.length - 1].getBoundingClientRect().top -
      area.getBoundingClientRect().top
    )
  })

/** A chat of one long answer, at rest. */
async function longChat(
  page: Page,
  ...next: { steps: Record<string, unknown>[] }[]
) {
  server.world.script([{ steps: [write(lines(1, 30))] }, ...next])
  const at = await open(page)
  await send(page, "A long answer please")
  await expect(entries(page)).toContainText("Line 30.")
  await expect(sendButton(page)).toBeVisible()
  return at
}

test("an area that grows while the answer is awaited keeps it followed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 420 })
  await longChat(page, { steps: [{ wait: 2000 }, write(lines(31, 60))] })
  await send(page, "More")
  await expect(dots(page)).toBeVisible()
  // The keyboard closes: the chat gets taller and the browser moves it.
  await page.setViewportSize({ width: 390, height: 740 })
  await expect(entries(page)).toContainText("Line 60.")
  await expect.poll(() => mineFromTop(page)).toBeLessThan(40)
})

test("a learner who scrolls on to the end of an answer is not taken back", async ({
  page,
}) => {
  server.world.script([
    { steps: [write(lines(1, 40)), { wait: 2000 }, write("The tail.")] },
  ])
  await open(page)
  await send(page, "A long one")
  await expect(entries(page)).toContainText("Line 40.")
  await entries(page).evaluate((e) => (e.scrollTop = e.scrollHeight))
  const end = await scrollTop(page)
  await expect(entries(page)).toContainText("The tail.")
  await expect(sendButton(page)).toBeVisible()
  // To the pixel a change of height may round away.
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(end - 1)
})

test("a reader at the end of an answer being written keeps it as the area shrinks", async ({
  page,
}) => {
  server.world.script([
    { steps: [write(lines(1, 40)), { wait: 10_000 }, write("The tail.")] },
  ])
  await open(page)
  await send(page, "A long one")
  await expect(entries(page)).toContainText("Line 40.")
  await entries(page).evaluate((e) => (e.scrollTop = e.scrollHeight))
  await page.setViewportSize({ width: 1280, height: 420 })
  await expect
    .poll(async () => {
      const { last, bar } = await lastAndBar(page)
      // Above the box stand the dots too.
      return last <= bar && bar - last < 80
    })
    .toBe(true)
})

test("a chat at its end stays there while the box grows and is typed in @webkit", async ({
  page,
}) => {
  await longChat(page)
  await entries(page).evaluate((e) => (e.scrollTop = e.scrollHeight))
  const atEnd = async () => {
    const { last, bar } = await lastAndBar(page)
    return last <= bar && bar - last < 40
  }
  await box(page).press("a")
  for (const key of ["Shift+Enter", "b", "Shift+Enter", "c", "d", "e"]) {
    await box(page).press(key)
    await expect.poll(atEnd, { message: `after ${key}` }).toBe(true)
  }
})

test("the first line stays while the chat's start is on the page", async ({
  page,
}) => {
  server.world.script([
    { steps: Array.from({ length: 48 }, (_, i) => write(`Piece ${i + 1}.`)) },
    { steps: [write("After fifty")] },
  ])
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  await post(`${url}/api/chat/${id}/say`, {
    id: "page-message-many",
    text: "Many pieces",
  })
  await expect
    .poll(async () =>
      (await fetch(`${url}/api/chat/${id}/messages`, { headers: AUTH })).text()
    )
    .toContain("Piece 48.")
  await page.goto(`${url}/chat/${id}`)
  await expect(entries(page)).toContainText("What do you want to learn?")
  await send(page, "One more")
  await expect(entries(page)).toContainText("After fifty")
  await expect(entries(page)).toContainText("What do you want to learn?")
})

test("a late answer to the send does not undo what the stream said", async ({
  page,
}) => {
  server.world.script([{ steps: [{ exit: 1 }] }])
  await open(page)
  const line = page.locator("[data-slot=chat-error]")
  await page.route("**/say", async (route) => {
    const response = await route.fetch()
    await expect(line).toBeVisible()
    await route.fulfill({ response })
  })
  const answered = page.waitForResponse((r) => r.url().endsWith("/say"))
  await send(page, "Hello")
  await answered
  await expect(sendButton(page)).toBeVisible()
  await expect(line).toBeVisible()
  await expect(dots(page)).toBeHidden()
})

test("square brackets stay as the teacher wrote them", async ({ page }) => {
  server.world.script([{ steps: [write("Press [f5], then read arr[k1].")] }])
  await open(page)
  await send(page, "Keys?")
  await expect(entries(page)).toContainText("Press [f5], then read arr[k1].")
})

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 740 },
    hasTouch: true,
    isMobile: true,
  })

  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}.`).join(
    "\n\n"
  )

  test("the box stands where the app says, and 8 above the keyboard", async ({
    page,
  }) => {
    server.world.script([])
    await open(page)
    const gap = () =>
      page.evaluate(
        () =>
          innerHeight -
          document
            .querySelector("[data-slot=chat-box]")!
            .getBoundingClientRect().bottom
      )
    expect(await gap()).toBe(16)
    for (const points of [0, 16]) {
      await page.evaluate((p) => {
        document.documentElement.style.setProperty("--app-box-bottom", `${p}px`)
      }, points)
      expect(await gap()).toBe(points)
    }
    await box(page).focus()
    expect(await gap()).toBe(8)
  })

  test("the keyboard closes once a message is sent", async ({ page }) => {
    server.world.script([{ steps: [write("Got it")] }])
    await open(page)
    await send(page, "Hello")
    await expect(entries(page)).toContainText("Got it")
    await expect(box(page)).not.toBeFocused()
  })

  test("the keyboard opening keeps a chat at its end there, and no other", async ({
    page,
  }) => {
    server.world.script([{ steps: [write(long)] }])
    await open(page)
    await send(page, "A long answer please")
    await expect(entries(page)).toContainText("Line 40.")
    await expect(sendButton(page)).toBeVisible()
    await entries(page).evaluate((e) => (e.scrollTop = e.scrollHeight))

    // The keyboard: the page gets shorter.
    await page.setViewportSize({ width: 390, height: 420 })
    await expect
      .poll(async () => {
        const { last, bar } = await lastAndBar(page)
        return last <= bar && bar - last < 40
      })
      .toBe(true)

    await page.setViewportSize({ width: 390, height: 740 })
    await entries(page).evaluate((e) => (e.scrollTop = 100))
    await page.waitForTimeout(100)
    await page.setViewportSize({ width: 390, height: 420 })
    await page.waitForTimeout(300)
    expect(await entries(page).evaluate((e) => e.scrollTop)).toBe(100)
  })
})

test("a subject deleted elsewhere: the page leaves for Subjects and keeps nothing", async ({
  page,
}) => {
  server.world.script([])
  const { url, id } = await open(page)
  await box(page).fill("not sent")
  const gone = await fetch(`${url}/api/subjects/page-subject-1/delete`, {
    method: "POST",
    headers: AUTH,
  })
  expect(gone.status).toBe(200)
  await page.waitForURL(`${url}/`)
  expect(
    await page.evaluate(
      (key) => localStorage.getItem(key),
      `plato.v2.draft.${id}`
    )
  ).toBeNull()
})
