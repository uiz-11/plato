import { randomUUID } from "node:crypto"
import { join } from "node:path"

import { chromium, expect, test } from "@playwright/test"
import Database from "better-sqlite3"

import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// SC-002 at phone speed: a chat of 2,000 messages with 200 pictures, long
// code, formulas and diagrams, on a page of a phone's size with the processor
// slowed 4 times. Measured on the Mac before a release, not in CI:
//
//   PLATO_SPEED=1 npx playwright test e2e/v3-long-chat-speed.spec.ts --project=desktop

test.skip(!process.env.PLATO_SPEED, "measured by hand, on the Mac")
test.use(locked)

const server = chatServer()
const MESSAGES = 2000
const PICTURES = 200

const CODE = [
  "Here is the whole program.",
  "```rust",
  ...Array.from(
    { length: 40 },
    (_, i) =>
      `    let value_${i} = compute(&items[${i}], "a string"); // step ${i}`
  ),
  "```",
].join("\n")
const FORMULA =
  "The sum is $\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$, and\n\n$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$"
const DIAGRAM = {
  boxes: [
    { id: "a", words: "Owner" },
    { id: "b", words: "Borrow" },
    { id: "c", words: "Return" },
  ],
  arrows: [
    { from: "a", to: "b" },
    { from: "b", to: "c" },
  ],
  description: "An owner lends a value and gets it back.",
}

/** A JPEG of this size with some detail, so that decoding it costs something. */
async function jpegs() {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const make = (width: number, height: number) =>
    page.evaluate(
      async ([w, h]) => {
        const canvas = new OffscreenCanvas(w, h)
        const c = canvas.getContext("2d")!
        for (let y = 0; y < h; y += 12)
          for (let x = 0; x < w; x += 12) {
            c.fillStyle = `hsl(${(x + y) % 360} 60% ${30 + ((x * y) % 40)}%)`
            c.fillRect(x, y, 12, 12)
          }
        const blob = await canvas.convertToBlob({ type: "image/jpeg" })
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
      },
      [width, height]
    )
  const small = Buffer.from(await make(295, 640))
  const data = Buffer.from(await make(923, 2000))
  await browser.close()
  return { small, data }
}

/** The chat's rows, written beside the running server. */
async function seed(chat: string) {
  const { small, data } = await jpegs()
  const db = new Database(join(server.world.dataDir, "plato.db"))
  const turn = db.prepare(
    "INSERT INTO turn (id, lesson_id, seq, state, started_at, ended_at) VALUES (?, ?, ?, 'done', ?, ?)"
  )
  const entry = db.prepare(
    "INSERT INTO entry (lesson_id, who, kind, body, turn_id, client_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
  const picture = db.prepare(
    "INSERT INTO picture (entry_id, position, type, width, height, small, data) VALUES (?, 0, 'image/jpeg', 923, 2000, ?, ?)"
  )
  const start = Date.now() - MESSAGES * 60_000
  db.transaction(() => {
    // Ten messages a round: a question and an answer, five times over.
    for (let i = 0; i < MESSAGES; i += 2) {
      const at = start + i * 60_000
      const { lastInsertRowid } = entry.run(
        chat,
        "learner",
        "text",
        JSON.stringify({ text: `Message ${i + 1}: how does this work?` }),
        null,
        `speed-${i}`,
        at
      )
      // One in each ten messages, the last but one among them.
      if (i % (MESSAGES / PICTURES) === MESSAGES / PICTURES - 2)
        picture.run(lastInsertRowid, small, data)
      const id = randomUUID()
      turn.run(id, chat, i / 2 + 1, at, at + 1000)
      const kind = (i / 2) % 4
      const body =
        kind === 3
          ? DIAGRAM
          : {
              text: `Message ${i + 2}. ${
                kind === 1
                  ? CODE
                  : kind === 2
                    ? FORMULA
                    : "A borrow lasts until its last use. ".repeat(8)
              }`,
            }
      entry.run(
        chat,
        "tutor",
        kind === 3 ? "diagram" : "text",
        JSON.stringify(body),
        id,
        null,
        at + 1000
      )
    }
  })()
  db.close()
}

// A trace takes a picture of the whole page between steps: it would be measured.
test.use({ trace: "off" })

/** A time between two frames, in frames of a 60 Hz screen. */
const frames = (ms: number) => Math.round(ms / (1000 / 60))

test("a chat of 2,000 messages at phone speed (SC-002)", async ({
  browser,
}) => {
  test.setTimeout(900_000)
  server.world.script([])
  const { url } = await server.start()
  const chat = await newChat(url, "page-subject-1")
  await seed(chat)

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: AUTH,
  })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  const fetched: string[] = []
  page.on("request", (r) => {
    if (r.url().includes("/pictures/")) fetched.push(r.url())
  })

  const began = Date.now()
  await page.goto(`${url}/chat/${chat}`)
  const area = page.locator("[data-slot=chat-entries]")
  await expect(area.getByText("Message 1999:")).toBeAttached()
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-slot=chat-entries]")!
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 1
  })
  const opened = Date.now() - began
  await page.waitForTimeout(2000)
  const atOpen = fetched.length

  // Up to the first message, a screen's part each frame. A gap between two
  // frames is a time in which scrolling stood still.
  const scrolled = await area.evaluate(
    (el) =>
      new Promise<{ ms: number; longest: number; over200: number }>(
        (resolve) => {
          const began = performance.now()
          let last = began
          let longest = 0
          let over200 = 0
          const step = (now: number) => {
            const gap = now - last
            last = now
            longest = Math.max(longest, gap)
            // 200 ms is 12 frames; the same count as `frames` above.
            if (Math.round(gap / (1000 / 60)) > 12) over200++
            const first = el.querySelector('[data-entry="learner"]')
            const atFirst =
              el.scrollTop === 0 && !!first?.textContent?.includes("Message 1:")
            if (atFirst || now - began > 600_000)
              return resolve({
                ms: atFirst ? now - began : -1,
                longest,
                over200,
              })
            el.scrollTop -= 400
            requestAnimationFrame(step)
          }
          requestAnimationFrame(step)
        }
      )
  )

  // A typed character, from the key to the frame after it.
  await page.evaluate(() => {
    const w = window as unknown as { typed: number[] }
    w.typed = []
    document.addEventListener(
      "input",
      () => {
        const at = (window.event as Event).timeStamp
        requestAnimationFrame(() =>
          setTimeout(() => w.typed.push(performance.now() - at))
        )
      },
      true
    )
  })
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.focus()
  for (const key of "borrowed") {
    await page.keyboard.press(key)
    await page.waitForTimeout(150)
  }
  const typed = await page.evaluate(
    () => (window as unknown as { typed: number[] }).typed
  )

  const result = {
    openedMs: opened,
    picturesFetchedAtOpen: atOpen,
    picturesFetchedAfterScroll: fetched.length,
    scrollToFirstMs: Math.round(scrolled.ms),
    longestStillMs: Number(scrolled.longest.toFixed(2)),
    longestStillFrames: frames(scrolled.longest),
    framesOver200Ms: scrolled.over200,
    typedMs: typed.map(Math.round),
    messagesOnPage: await area.locator("[data-entry]").count(),
  }
  console.log("SC-002", JSON.stringify(result))
  await context.close()

  expect.soft(scrolled.ms, "reached the first message").toBeGreaterThan(0)
  expect.soft(result.messagesOnPage).toBe(MESSAGES)
  expect.soft(opened).toBeLessThan(2000)
  expect.soft(Math.max(...typed)).toBeLessThan(100)
  // At most 200 ms.
  expect.soft(frames(scrolled.longest)).toBeLessThanOrEqual(12)
  // The learner's last message has one; far ones are not fetched.
  expect.soft(atOpen).toBeGreaterThan(0)
  expect.soft(atOpen).toBeLessThan(5)
})
