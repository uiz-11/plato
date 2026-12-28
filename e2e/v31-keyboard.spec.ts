import { expect, test, type Page } from "@playwright/test"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3.1 D120: the page's side of the phone app's keyboard, with the app's flag
// and its calls made by the test. The page keeps its height, as in the app.

const HEIGHT = 750
const KEYBOARD = 300

test.use(locked)
test.use({
  extraHTTPHeaders: AUTH,
  viewport: { width: 390, height: HEIGHT },
})

const server = chatServer()

type Told = { keyboard?: boolean }

async function open(page: Page, { app = true } = {}) {
  if (app)
    await page.addInitScript(() => {
      const told: unknown[] = []
      Object.assign(window, {
        told,
        platoApp: { voice: true },
        webkit: {
          messageHandlers: {
            plato: { postMessage: (message: unknown) => told.push(message) },
          },
        },
      })
    })
  const { url } = await server.start()
  const id = await newChat(url, "voice-subject-1")
  await page.goto(`${url}/chat/${id}`)
  await expect(page.locator("[data-slot=chat-bar] textarea")).toBeVisible()
  // The box is drawn by the server: in the app the tests call the page's script,
  // which a slow computer has not run yet.
  if (app) await page.waitForFunction(() => "platoKeyboard" in window)
  // A chat longer than the page, at its end.
  await page.evaluate(() => {
    const list = document.querySelector("[data-slot=chat-entries]")!
    const filler = document.createElement("div")
    filler.style.cssText = "height:1200px;flex-shrink:0"
    list.firstElementChild!.prepend(filler)
    list.scrollTop = list.scrollHeight
  })
}

const told = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { told: Told[] }).told.flatMap((m) =>
      typeof m === "object" && m && "keyboard" in m ? [m.keyboard] : []
    )
  )

/** Where the top bar, the last message and the box are on the screen. */
const places = () => {
  const rect = (at: string) =>
    document.querySelector(at)!.getBoundingClientRect()
  return {
    header: rect("header").top,
    text: rect("[data-slot=chat-entries] > div > :last-child").bottom,
    box: rect("[data-slot=chat-bar]").bottom,
  }
}

/** Tells the page where the keyboard goes, and looks along its move. */
async function move(page: Page, covered: number, below = 0) {
  return page.evaluate(
    async ([covered, below, look]) => {
      const places = new Function(`return (${look})()`) as () => {
        header: number
        text: number
        box: number
      }
      window.platoKeyboard!(covered, below, 233, Date.now())
      const running = document.getAnimations()
      const along = [0, 20, 40, 80, 120, 180, 232].map((t) => {
        for (const a of running) {
          a.pause()
          a.currentTime = t
        }
        return places()
      })
      for (const a of running) a.play()
      await Promise.all(running.map((a) => a.finished))
      await new Promise((done) => requestAnimationFrame(done))
      const list = document.querySelector("[data-slot=chat-entries]")!
      return {
        moved: running.length,
        along,
        end: places(),
        atEnd: list.scrollHeight - list.clientHeight - list.scrollTop,
      }
    },
    [covered, below, places.toString()] as const
  )
}

test("the box and the chat move with the keyboard, the top bar stays @webkit", async ({
  page,
}) => {
  await open(page)
  const rest = await page.evaluate(places)
  const apart = rest.box - rest.text

  for (const [covered, bottom] of [
    [KEYBOARD, HEIGHT - KEYBOARD],
    [0, HEIGHT],
  ]) {
    const before = await page.evaluate(places)
    const { moved, along, end, atEnd } = await move(page, covered)
    expect(moved).toBe(2)
    for (const at of [...along, end]) {
      expect(at.header).toBe(rest.header)
      expect(Math.abs(at.box - at.text - apart)).toBeLessThanOrEqual(1)
    }
    // It starts where it was, goes one way, and ends over the keyboard.
    expect(Math.abs(along[0].box - before.box)).toBeLessThanOrEqual(1)
    const way = along.map((at) => at.box * (covered ? -1 : 1))
    expect(way).toEqual([...way].sort((a, b) => a - b))
    expect(along[3].box).not.toBe(before.box)
    expect(Math.abs(end.box - bottom)).toBeLessThanOrEqual(1)
    expect(atEnd).toBeLessThanOrEqual(1)
  }
})

// The box grows on focus, and the chat follows to its end one frame later.
test("a chat that has not yet followed the grown box goes to its end at once @webkit", async ({
  page,
}) => {
  await open(page)
  const rest = await page.evaluate(places)
  await page.evaluate(() => {
    document.dispatchEvent(new PointerEvent("pointerdown"))
    document.querySelector("[data-slot=chat-entries]")!.scrollTop -= 36
  })
  const { along, end, atEnd } = await move(page, KEYBOARD)
  for (const at of [...along, end])
    expect(
      Math.abs(at.box - at.text - (rest.box - rest.text))
    ).toBeLessThanOrEqual(1)
  expect(atEnd).toBeLessThanOrEqual(1)
})

test("the box waits while the keyboard is still under the page @webkit", async ({
  page,
}) => {
  await open(page)
  const { along, end } = await move(page, KEYBOARD, 34)
  expect(along[0].box).toBe(HEIGHT)
  expect(along[1].box).toBeGreaterThan(HEIGHT - 20)
  expect(Math.abs(end.box - (HEIGHT - KEYBOARD))).toBeLessThanOrEqual(1)
})

test("the chat says that it moves with the keyboard, and no other page does @webkit", async ({
  page,
}) => {
  await open(page)
  expect((await told(page)).at(-1)).toBe(true)
  await page.locator("[data-slot=back-arrow]").click()
  // The frame of Subjects comes first, with the chat still under it (v3.2).
  await expect(page.locator("[data-slot=cover]")).toHaveCount(0)
  await expect(page.locator("[data-slot=wordmark]:visible")).toBeVisible()
  expect((await told(page)).at(-1)).toBe(false)
  expect(await page.evaluate(() => window.platoKeyboard)).toBeUndefined()
})

const latest = (page: Page) =>
  page.getByRole("button", { name: "Latest messages" })

/** Whether the button was there at any moment from now. */
const watchButton = (page: Page) =>
  page.evaluate(() => {
    const seen = window as unknown as { shown: boolean }
    seen.shown = false
    new MutationObserver(() => {
      if (document.querySelector('[aria-label="Latest messages"]'))
        seen.shown = true
    }).observe(document.body, { subtree: true, childList: true })
  })
const shown = (page: Page) =>
  page.evaluate(() => (window as unknown as { shown: boolean }).shown)

// Half way, the chat can seem to have left its end.
test("the button to the latest messages does not flash while the keyboard moves @webkit", async ({
  page,
}) => {
  await open(page)
  await expect(latest(page)).toBeHidden()
  await watchButton(page)
  await page.locator("[data-slot=chat-bar] textarea").focus()
  await page.evaluate(async () => {
    const list = document.querySelector("[data-slot=chat-entries]")!
    const frames = () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done))
      )
    // Away from the end after the focus, and after the app's call.
    list.scrollTop -= 100
    await frames()
    list.scrollTop = list.scrollHeight
    window.platoKeyboard!(300, 0, 233, Date.now())
    const running = document.getAnimations()
    running.forEach((a) => a.pause())
    list.scrollTop -= 100
    await frames()
    list.scrollTop = list.scrollHeight
    running.forEach((a) => a.play())
    await Promise.all(running.map((a) => a.finished))
    await frames()
  })
  expect(await shown(page)).toBe(false)
})

test("the button stays for one who had scrolled up @webkit", async ({
  page,
}) => {
  await open(page)
  await page.evaluate(() => {
    document.querySelector("[data-slot=chat-entries]")!.scrollTop -= 600
  })
  await expect(latest(page)).toBeVisible()
  for (const covered of [KEYBOARD, 0]) {
    await move(page, covered)
    await expect(latest(page)).toBeVisible()
  }
  // And what it says is judged again once the keyboard is there.
  await page.evaluate(() => {
    const list = document.querySelector("[data-slot=chat-entries]")!
    list.scrollTop = list.scrollHeight
  })
  await expect(latest(page)).toBeHidden()
})

test("one who scrolls up while the keyboard moves gets the button once it is there @webkit", async ({
  page,
}) => {
  await open(page)
  await page.evaluate(async () => {
    window.platoKeyboard!(300, 0, 233, Date.now())
    const running = document.getAnimations()
    running.forEach((a) => a.pause())
    document.querySelector("[data-slot=chat-entries]")!.scrollTop -= 600
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done))
    )
    running.forEach((a) => a.play())
  })
  await expect(latest(page)).toBeVisible()
})

// An app that does not know this makes the page shorter instead.
test("in an app that never calls, a shorter page holds the box at its bottom @webkit", async ({
  page,
}) => {
  await open(page)
  const rest = await page.evaluate(places)
  await page.setViewportSize({ width: 390, height: HEIGHT - KEYBOARD })
  await expect
    .poll(() => page.evaluate(places).then((at) => at.box))
    .toBe(HEIGHT - KEYBOARD)
  expect((await page.evaluate(places)).header).toBe(rest.header)
})

test("a browser is told nothing @webkit", async ({ page }) => {
  await open(page, { app: false })
  // The page's own scripts are running.
  await page.getByRole("button", { name: "Subject Actions" }).click()
  await expect(page.getByRole("menu")).toBeVisible()
  expect(await page.evaluate(() => window.platoKeyboard)).toBeUndefined()
})

// v3.2 D41: the blank space under the chat holds the question of a pressed
// option. It was made for the open keyboard; closing it needs more at once,
// before the move is measured.
test("the question held over a blank space stays while the keyboard closes and opens @webkit", async ({
  page,
}) => {
  server.world.script([
    {
      steps: [
        {
          tool: "write_page",
          args: {
            type: "question",
            text: "Which of these?",
            options: ["A crescent", "A half moon"],
          },
        },
      ],
    },
    {
      steps: [{ tool: "write_page", args: { type: "text", text: "Right." } }],
    },
  ])
  await open(page)
  const box = page.getByRole("textbox", { name: "Your message" })
  const send = page.getByRole("button", { name: "Send" })
  await box.fill("Ask me")
  await send.click()
  const option = page.getByRole("button", { name: "A crescent", exact: true })
  await expect(option).toBeVisible()
  await expect(send).toBeVisible()
  await move(page, KEYBOARD)
  await option.click()
  await expect(page.getByText("Right.")).toBeVisible()
  await expect(send).toBeVisible()

  const space = () =>
    page.evaluate(
      () =>
        document.querySelector<HTMLElement>("[data-slot=chat-space]")!
          .offsetHeight
    )
  const question = () =>
    page
      .locator("[data-entry=question]")
      .filter({ hasText: "Which of these?" })
      .evaluate((el) => el.getBoundingClientRect().top)
  expect(await space()).toBeGreaterThan(0)
  const held = await question()
  for (const covered of [0, KEYBOARD]) {
    const along = await page.evaluate(async (covered) => {
      const top = () =>
        document.querySelector("[data-entry=question]")!.getBoundingClientRect()
          .top
      window.platoKeyboard!(covered, 0, 233, Date.now())
      const running = document.getAnimations()
      const seen = [0, 40, 120, 232].map((t) => {
        for (const a of running) {
          a.pause()
          a.currentTime = t
        }
        return top()
      })
      for (const a of running) a.play()
      await Promise.all(running.map((a) => a.finished))
      await new Promise((done) => requestAnimationFrame(done))
      return [...seen, top()]
    }, covered)
    for (const at of along) expect(Math.abs(at - held)).toBeLessThanOrEqual(1)
  }
  expect(await question()).toBeCloseTo(held, 0)
})
