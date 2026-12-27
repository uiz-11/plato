import { createHash } from "node:crypto"

import { expect, test, type Page } from "@playwright/test"

import { png } from "../test/pictures"
import { axe, tapTargets } from "./audit"
import { locked, STORAGE_STATE } from "./auth"
import {
  answerMicrophone,
  fakeMicrophone,
  microphoneOpen,
  playTone,
  takeMicrophone,
  type Allows,
} from "./microphone"
import { notShown } from "./not-shown"
import {
  speechDoes,
  speechEnv,
  speechGot,
  spokenDoes,
  spokenPids,
  type SpeechDoes,
  type SpokenDoes,
} from "./speech"
import { AUTH, chatServer, newChat, post } from "./v3-harness"
import { proxy } from "./v3-proxy"

// v3.1 T003: the microphone in the chat, with the scripted speech program and
// a microphone of the test's own (D40).

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()
const proxyTo = proxy()

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const shell = (page: Page) => page.locator("[data-slot=chat-box]")
const microphone = (page: Page) => page.locator("[data-slot=chat-microphone]")
const line = (page: Page) => page.locator("[data-slot=chat-voice]")
const reason = (page: Page) => page.locator("[data-slot=chat-voice-reason]")
const lost = (page: Page) => page.getByText(/^Can’t reach Plato/)
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" })
const stopButton = (page: Page) =>
  page.getByRole("button", { name: "Stop", exact: true })
const learner = (page: Page) => page.locator("[data-entry=learner]")
const inBox = (page: Page) => page.locator("[data-slot=chat-box-pictures] img")

const UNAVAILABLE = "Voice input isn’t available."
const INTERRUPTED = "Voice input was interrupted."
const LISTENING = /^Listening \d:\d\d$/

async function open(
  page: Page,
  {
    does,
    allows,
    path = "",
  }: { does?: SpeechDoes; allows?: Allows; path?: string } = {}
) {
  await fakeMicrophone(page, allows)
  const { url } = await server.start({ env: speechEnv() })
  const id = await newChat(url, "voice-subject-1")
  if (does) speechDoes(id, does)
  await page.goto(`${url}/chat/${id}${path}`)
  await expect(microphone(page)).toBeVisible()
  return { url, id }
}

/** The first tap, and some sound. */
async function talk(page: Page, seconds = 1.2) {
  await microphone(page).click()
  await expect(line(page)).toHaveText(LISTENING)
  await playTone(page, 440, seconds)
}

const addPicture = async (page: Page) => {
  await page.locator("[data-slot=chat-files]").setInputFiles({
    name: "a.png",
    mimeType: "image/png",
    buffer: png(40, 30),
  })
  await expect(inBox(page)).toHaveCount(1)
}

/** Whether a speech program still runs. */
function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The phone's other app, or the computer's other window. */
const hide = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, "visibilityState", {
      value: hidden ? "hidden" : "visible",
      configurable: true,
    })
    document.dispatchEvent(new Event("visibilitychange"))
  }, hidden)

test.describe("the text in the box (SC-001)", () => {
  test("goes after what was typed meanwhile, and nothing is sent @webkit", async ({
    page,
  }) => {
    const { url, id } = await open(page, {
      does: { text: "One is slow.", afterMs: 1500 },
    })
    await box(page).fill("Two")
    await addPicture(page)
    await expect(sendButton(page)).toBeEnabled()
    await talk(page)
    await expect(sendButton(page)).toBeDisabled()
    await box(page).focus()
    await page.keyboard.press("End")
    await page.keyboard.type(" ideas")
    await page.keyboard.press("Enter")
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    await expect(sendButton(page)).toBeDisabled()
    // A tap while the text is made does nothing.
    await microphone(page).click({ force: true })
    await page.keyboard.type(".")
    await page.keyboard.press("Enter")
    await expect(box(page)).toHaveValue("Two ideas. One is slow.")
    await expect(line(page)).toHaveCount(0)
    await expect(sendButton(page)).toBeEnabled()
    await expect(learner(page)).toHaveCount(0)
    expect(speechGot(id)).toHaveLength(1)
    expect(await microphoneOpen(page)).toBe(false)
    expect(
      await box(page).evaluate((el: HTMLTextAreaElement) => [
        el.selectionStart,
        document.activeElement === el,
      ])
    ).toEqual(["Two ideas. One is slow.".length, true])

    await page.goto(`${url}/chat/${id}`)
    await expect(box(page)).toHaveValue("Two ideas. One is slow.")
    await expect(inBox(page)).toHaveCount(1)
    await expect(reason(page)).toHaveCount(0)
  })

  test("the program gets the sound that was played @webkit", async ({
    page,
  }) => {
    const { id } = await open(page)
    const parts: Buffer[] = []
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/voice?"))
        parts.push(r.postDataBuffer() ?? Buffer.alloc(0))
    })
    await microphone(page).click()
    await expect(line(page)).toHaveText(LISTENING)
    await playTone(page, 440, 3)
    await microphone(page).click()
    await expect(box(page)).toHaveValue("heard")

    const sound = Buffer.concat(parts)
    const [got] = speechGot(id)
    expect(got.bytes).toBe(sound.length)
    expect(got.sha256).toBe(createHash("sha256").update(sound).digest("hex"))
    const samples = new Int16Array(
      sound.buffer.slice(sound.byteOffset, sound.byteOffset + sound.length)
    )
    const loud = [...samples.keys()].filter((i) => Math.abs(samples[i]) > 500)
    const [from, to] = [loud[0], loud[loud.length - 1]]
    // Read as 16 kHz, one channel, 16 bits, it is as long, as high and as
    // loud as what was played.
    expect(Math.abs((to - from) / 16_000 - 3)).toBeLessThan(0.2)
    let rises = 0
    for (let i = from + 1; i <= to; i++)
      if (samples[i - 1] < 0 && samples[i] >= 0) rises++
    expect(rises / ((to - from) / 16_000)).toBeGreaterThan(435)
    expect(rises / ((to - from) / 16_000)).toBeLessThan(445)
    const peak = Math.max(...samples.subarray(from + 2000, to - 2000))
    expect(peak).toBeGreaterThan(0.45 * 32767)
    expect(peak).toBeLessThan(0.55 * 32767)
  })

  const focused = (page: Page) =>
    page.evaluate(
      () =>
        document.activeElement!.getAttribute("data-slot") ??
        document.activeElement!.tagName
    )

  test("by the mouse alone, the box takes the cursor and Enter sends @webkit", async ({
    page,
  }) => {
    await open(page, { does: { text: "Half of it is lit." } })
    expect(await focused(page)).toBe("BODY")
    await talk(page)
    await microphone(page).click()
    await expect(box(page)).toHaveValue("Half of it is lit.")
    await expect(box(page)).toBeFocused()
    expect(
      await box(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart)
    ).toBe("Half of it is lit.".length)
    await page.keyboard.press("Enter")
    await expect(learner(page)).toHaveText(/Half of it is lit\./)
    await expect(box(page)).toHaveValue("")
  })

  test("by the keyboard, the focus stays on the microphone @webkit", async ({
    page,
  }) => {
    await open(page)
    await microphone(page).focus()
    await page.keyboard.press("Space")
    await expect(line(page)).toHaveText(LISTENING)
    await playTone(page, 440, 1.2)
    await page.keyboard.press("Space")
    await expect(box(page)).toHaveValue("heard")
    await expect(microphone(page)).toBeFocused()
  })

  test("in the phone app, also with a pointer, the box does not take it", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.platoApp = { voice: true }
    })
    await open(page)
    await talk(page)
    await microphone(page).click()
    await expect(box(page)).toHaveValue("heard")
    await expect(box(page)).not.toBeFocused()
  })

  test("takes the focus from nothing else", async ({ page }) => {
    await open(page, { does: { text: "heard", afterMs: 1500 } })
    await talk(page)
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    await page.getByRole("button", { name: "Subject actions" }).click()
    await expect(page.getByRole("menu")).toBeVisible()
    await expect(box(page)).toHaveValue("heard")
    await expect(page.getByRole("menu")).toBeVisible()
    await expect(box(page)).not.toBeFocused()
  })

  test("does not move a chat that is scrolled up", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 400 })
    await open(page, { does: { text: "heard", afterMs: 1500 } })
    await box(page).fill("line\n".repeat(30) + "end")
    await page.keyboard.press("Enter")
    await box(page).focus()
    await page.keyboard.press("Enter")
    await expect(learner(page)).toHaveCount(1)
    const area = page.locator("[data-slot=chat-entries]")
    await expect(sendButton(page)).toBeVisible()
    // Sending left the cursor in the box.
    await box(page).blur()
    await talk(page)
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    await area.hover()
    await page.mouse.wheel(0, -2000)
    await expect.poll(() => area.evaluate((el) => el.scrollTop)).toBe(0)
    await expect(box(page)).toHaveValue("heard")
    await expect(box(page)).toBeFocused()
    await page.waitForTimeout(300)
    expect(await area.evaluate((el) => el.scrollTop)).toBe(0)
  })

  test.describe("on a phone", () => {
    test.use({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    test("the box does not take the cursor", async ({ page }) => {
      await open(page)
      await microphone(page).tap()
      await expect(line(page)).toHaveText(LISTENING)
      await playTone(page, 440, 1.2)
      await microphone(page).tap()
      await expect(box(page)).toHaveValue("heard")
      await expect(box(page)).not.toBeFocused()
    })
  })

  test("waits for a word of an input method", async ({ page }) => {
    await open(page, { does: { text: "第二句" } })
    await box(page).fill("第一句")
    await talk(page)
    await box(page).focus()
    await box(page).dispatchEvent("compositionstart")
    await microphone(page).click()
    await page.waitForTimeout(1500)
    await expect(line(page)).toHaveText("Transcribing…")
    await expect(box(page)).toHaveValue("第一句")
    await box(page).evaluate((el: HTMLTextAreaElement) => {
      el.setRangeText("你好", el.value.length, el.value.length, "end")
      el.dispatchEvent(new InputEvent("input", { bubbles: true }))
      el.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true })
      )
    })
    await expect(box(page)).toHaveValue("第一句你好第二句")
  })

  test("a long text shows its end, in five lines", async ({ page }) => {
    await open(page, { does: { text: "many words ".repeat(120).trim() } })
    await box(page).focus()
    await talk(page)
    await microphone(page).click()
    await expect(box(page)).toHaveValue(/many words$/)
    expect((await shell(page).boundingBox())!.height).toBe(172)
    expect(
      await box(page).evaluate(
        (el) => el.scrollHeight - el.clientHeight - el.scrollTop
      )
    ).toBeLessThanOrEqual(1)
  })
})

test.describe("when nobody is heard (T008)", () => {
  const said = (page: Page) =>
    page.locator("[data-slot=chat-box] [role=status].sr-only")
  const refused = (page: Page) => page.locator("[data-slot=chat-refused]")
  const NOBODY = "Nothing heard yet. Check your microphone."

  /** Taps, and gives when listening began. */
  async function listen(page: Page, chat: string, does: SpokenDoes) {
    spokenDoes(chat, does)
    await microphone(page).click()
    await expect(line(page)).toHaveText(LISTENING)
    return Date.now()
  }
  const since = (t: number) => Date.now() - t
  const gone = async (chat: string) =>
    expect
      .poll(() => spokenPids(chat).some(alive), { timeout: 1000 })
      .toBe(false)

  test("says so after 5 s, goes on listening, and the line goes when somebody is heard @webkit", async ({
    page,
  }) => {
    const { id } = await open(page, { does: { text: "One." } })
    const from = await listen(page, id, { after: 9 })
    await expect(reason(page)).toHaveText(NOBODY, { timeout: 8000 })
    expect(since(from)).toBeGreaterThan(4500)
    expect(since(from)).toBeLessThan(6500)
    await expect(line(page)).toHaveText("Listening 0:07")
    // Typing and adding a picture leave it; a line about pictures takes its
    // place until the next change to the box.
    await box(page).fill("Two")
    await addPicture(page)
    await expect(reason(page)).toHaveText(NOBODY)
    await expect(said(page)).toHaveText("")
    await page.locator("[data-slot=chat-files]").setInputFiles({
      name: "a.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("no picture"),
    })
    await expect(refused(page)).toBeVisible()
    await expect(reason(page)).toHaveCount(0)
    await box(page).fill("")
    await expect(refused(page)).toHaveCount(0)
    await expect(reason(page)).toHaveText(NOBODY)
    await expect(reason(page)).toHaveCount(0, { timeout: 6000 })
    expect(since(from)).toBeGreaterThan(8500)
    await expect(line(page)).toHaveText(LISTENING)
    await expect(said(page)).toHaveText("Listening")
    await microphone(page).click()
    await expect(box(page)).toHaveValue("One.")
    await gone(id)
  })

  test("goes when listening stops, and the text still comes", async ({
    page,
  }) => {
    const { id } = await open(page, { does: { text: "One.", afterMs: 1000 } })
    await listen(page, id, { never: true })
    await expect(reason(page)).toHaveText(NOBODY, { timeout: 8000 })
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    await expect(reason(page)).toHaveCount(0)
    await expect(box(page)).toHaveValue("One.")
    await gone(id)
  })

  for (const width of [390, 320])
    test(`is one line above the box at ${width} px @webkit`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 700 })
      const { id } = await open(page)
      await listen(page, id, { never: true })
      await expect(reason(page)).toHaveText(NOBODY, { timeout: 8000 })
      const at = (await reason(page).boundingBox())!
      const under = (await shell(page).boundingBox())!
      expect(at.height).toBe(18)
      expect(at.y + at.height).toBeLessThanOrEqual(under.y)
      expect(at.x).toBeGreaterThanOrEqual(0)
      expect(at.x + at.width).toBeLessThanOrEqual(width)
    })

  test("takes the place of a line about pictures that came before it", async ({
    page,
  }) => {
    const { id } = await open(page)
    await listen(page, id, { never: true })
    await page.locator("[data-slot=chat-files]").setInputFiles({
      name: "a.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("no picture"),
    })
    await expect(refused(page)).toBeVisible()
    await expect(reason(page)).toHaveCount(0)
    await expect(reason(page)).toHaveText(NOBODY, { timeout: 8000 })
    await expect(refused(page)).toHaveCount(0)
  })

  const quiet: [string, SpokenDoes][] = [
    ["somebody is heard at 1 s, with a long pause after", { after: 1 }],
    ["the listener fails at its start", { fail: "start" }],
    ["the listener hangs", { hang: true }],
  ]
  for (const [when, does] of quiet)
    test(`says nothing when ${when}`, async ({ page }) => {
      const { id } = await open(page, { does: { text: "One." } })
      await listen(page, id, does)
      await expect(line(page)).toHaveText("Listening 0:12", { timeout: 16_000 })
      await expect(reason(page)).toHaveCount(0)
      await microphone(page).click()
      await expect(box(page)).toHaveValue("One.")
      expect(spokenPids(id)).toHaveLength(1)
      await gone(id)
    })
})

test.describe("when talking cannot work (SC-005)", () => {
  /** The reason shows, the box is as it was, and typing takes the reason away. */
  async function says(page: Page, text: string, timeout = 5_000) {
    await expect(reason(page)).toHaveText(text, { timeout })
    await expect(line(page)).toHaveCount(0)
    await expect(box(page)).toHaveValue("kept")
    await expect(inBox(page)).toHaveCount(1)
    await expect(sendButton(page)).toBeEnabled()
    await expect(microphone(page)).toHaveAccessibleName("Voice input")
    await expect(microphone(page)).not.toBeDisabled()
    if (await page.evaluate(() => !!window.__microphone.asked))
      expect(await microphoneOpen(page)).toBe(false)
    await box(page).press("End")
    await box(page).pressSequentially("x")
    await expect(box(page)).toHaveValue("keptx")
    await expect(reason(page)).toHaveCount(0)
  }
  const ready = async (page: Page) => {
    await box(page).fill("kept")
    await addPicture(page)
  }

  test("the model is missing: at the first tap", async ({ page }) => {
    const { id } = await open(page)
    await ready(page)
    await page.route("**/voice", (r) => r.fulfill({ json: { ready: false } }))
    await microphone(page).click()
    await says(page, UNAVAILABLE)
    expect(await page.evaluate(() => window.__microphone.asked)).toBe(0)
    expect(speechGot(id)).toEqual([])
  })

  test("the model does not start: without a second tap", async ({ page }) => {
    await open(page, { does: { fail: "start" } })
    await ready(page)
    await microphone(page).click()
    await expect(line(page)).toHaveText(LISTENING)
    await says(page, UNAVAILABLE)
  })

  test("the model fails while the text is made", async ({ page }) => {
    await open(page, { does: { fail: "hearing" } })
    await ready(page)
    await talk(page)
    await microphone(page).click()
    await says(page, UNAVAILABLE)
  })

  test("the model hangs: after 30 s", async ({ page }) => {
    test.setTimeout(90_000)
    await open(page, { does: { hang: true } })
    await ready(page)
    await talk(page)
    await microphone(page).click()
    const from = Date.now()
    await expect(line(page)).toHaveText("Transcribing…")
    await expect(reason(page)).toHaveText(UNAVAILABLE, { timeout: 40_000 })
    const took = Date.now() - from
    expect(took).toBeGreaterThan(29_500)
    expect(took).toBeLessThan(31_000)
    await says(page, UNAVAILABLE)
  })

  test("nothing was heard", async ({ page }) => {
    await open(page, { does: { text: "" } })
    await ready(page)
    await talk(page)
    await microphone(page).click()
    await says(page, "Nothing was heard.")
  })

  test("the microphone is blocked, each time", async ({ page }) => {
    const { id } = await open(page, { allows: { error: "NotAllowedError" } })
    await ready(page)
    await microphone(page).click()
    const text = "Microphone blocked. Allow it in your browser."
    await expect(reason(page)).toHaveText(text)
    await microphone(page).click()
    await expect
      .poll(() => page.evaluate(() => window.__microphone.asked))
      .toBe(2)
    await says(page, text)
    expect(speechGot(id)).toEqual([])
  })

  test("there is no microphone", async ({ page }) => {
    await open(page, { allows: { error: "NotFoundError" } })
    await ready(page)
    await microphone(page).click()
    await says(page, "No microphone found.")
  })

  test("only the latest line shows, and sending takes it away", async ({
    page,
  }) => {
    server.world.script([{ steps: [{ words: "Fine." }] }])
    await open(page, { does: { text: "" } })
    await box(page).fill("kept")
    const refused = page.locator("[data-slot=chat-refused]")
    const wrong = {
      name: "a.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("a"),
    }
    await page.locator("[data-slot=chat-files]").setInputFiles(wrong)
    await expect(refused).toBeVisible()
    await talk(page)
    await expect(refused).toHaveCount(0)
    await microphone(page).click()
    await expect(reason(page)).toHaveText("Nothing was heard.")
    await page.locator("[data-slot=chat-files]").setInputFiles(wrong)
    await expect(refused).toBeVisible()
    await expect(reason(page)).toHaveCount(0)

    // A picture refused while it listens gives way to what comes after.
    // No tap ends this one: a tap takes the line away too.
    await talk(page)
    await page.locator("[data-slot=chat-files]").setInputFiles(wrong)
    await expect(refused).toBeVisible()
    await takeMicrophone(page)
    await expect(reason(page)).toHaveText("Nothing was heard.")
    await expect(refused).toHaveCount(0)
    await sendButton(page).click()
    await expect(learner(page)).toHaveCount(1)
    await expect(reason(page)).toHaveCount(0)
  })

  test("a picture that is added, pasted or removed takes the reason away", async ({
    page,
  }) => {
    await open(page, { does: { text: "" } })
    const nothingHeard = async () => {
      await talk(page)
      await microphone(page).click()
      await expect(reason(page)).toHaveText("Nothing was heard.")
    }
    await nothingHeard()
    await addPicture(page)
    await expect(reason(page)).toHaveCount(0)

    await nothingHeard()
    await box(page).evaluate(
      (el, bytes) => {
        const data = new DataTransfer()
        data.items.add(
          new File([new Uint8Array(bytes)], "b.png", { type: "image/png" })
        )
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          })
        )
      },
      [...png(30, 40)]
    )
    await expect(inBox(page)).toHaveCount(2)
    await expect(reason(page)).toHaveCount(0)

    await nothingHeard()
    await page.getByRole("button", { name: "Remove picture" }).first().click()
    await expect(inBox(page)).toHaveCount(1)
    await expect(reason(page)).toHaveCount(0)
  })

  test("a picture that is refused late takes the reason away", async ({
    page,
  }) => {
    await open(page, { does: { text: "" } })
    // Reading the picture ends when the test says so.
    await page.evaluate(() => {
      HTMLImageElement.prototype.decode = () =>
        new Promise((_, no) =>
          addEventListener("read", () => no(new Error()), { once: true })
        )
    })
    await talk(page)
    await page.locator("[data-slot=chat-files]").setInputFiles({
      name: "a.png",
      mimeType: "image/png",
      buffer: png(40, 30),
    })
    await microphone(page).click()
    await expect(reason(page)).toHaveText("Nothing was heard.")
    await page.evaluate(() => dispatchEvent(new Event("read")))
    await expect(page.locator("[data-slot=chat-refused]")).toBeVisible()
    await expect(reason(page)).toHaveCount(0)
  })
})

test.describe("leaving (SC-005)", () => {
  for (const when of ["listening", "making"] as const) {
    const begin = async (page: Page) => {
      const at = await open(page, { does: { text: "late", afterMs: 3000 } })
      await box(page).fill("kept")
      await talk(page)
      if (when === "making") {
        await microphone(page).click()
        await expect(line(page)).toHaveText("Transcribing…")
      }
      return at
    }
    /** Said once, and the text never comes. */
    const once = async (page: Page, address: string) => {
      await expect(reason(page)).toHaveText(INTERRUPTED)
      await page.waitForTimeout(3500)
      await expect(box(page)).toHaveValue("kept")
      await page.goto(address)
      await expect(box(page)).toHaveValue("kept")
      await notShown(reason(page))
    }

    test(`the chat, while ${when}`, async ({ page }) => {
      const { url, id } = await begin(page)
      await page.getByRole("link", { name: "Back to Subjects" }).click()
      await expect(page).toHaveURL(`${url}/`)
      await page.goto(`${url}/chat/${id}`)
      await once(page, `${url}/chat/${id}`)
    })

    test.describe("signed in as the learner is", () => {
      // Chromium leaves the tests' own header out of what a page sends while it
      // goes away, and keeps the cookie.
      test.use({ storageState: STORAGE_STATE })
      test(`by a reload, while ${when} @webkit`, async ({ page }) => {
        const { url, id } = await begin(page)
        // The program writes its note a moment after the first part.
        await expect.poll(() => speechGot(id).length).toBe(1)
        const { pid } = speechGot(id)[0]
        expect(alive(pid)).toBe(true)
        await page.reload()
        // Plato is told at once. By itself it would end the program after 10 s
        // while listening; the text here takes 3 s.
        await expect.poll(() => alive(pid), { timeout: 2_000 }).toBe(false)
        await once(page, `${url}/chat/${id}`)
      })
    })

    test.describe("on a phone", () => {
      test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      })
      test(`to another app, while ${when}`, async ({ page }) => {
        const { url, id } = await begin(page)
        await hide(page, true)
        expect(await microphoneOpen(page)).toBe(false)
        await expect(line(page)).toHaveCount(0)
        await expect(reason(page)).toHaveCount(0)
        await hide(page, false)
        await once(page, `${url}/chat/${id}`)
      })
    })
  }

  test("another window on the computer is not leaving", async ({ page }) => {
    const { id } = await open(page)
    await talk(page)
    await hide(page, true)
    const before = speechGot(id)[0]?.bytes ?? 0
    await playTone(page, 440, 2)
    await hide(page, false)
    await expect(line(page)).toHaveText(LISTENING)
    await microphone(page).click()
    await expect(box(page)).toHaveValue("heard")
    expect(speechGot(id)[0].bytes - before).toBeGreaterThan(1.8 * 32_000)
  })

  test("Allow after leaving starts nothing", async ({ page }) => {
    const { url, id } = await open(page, { allows: "asks" })
    await microphone(page).click()
    await expect
      .poll(() => page.evaluate(() => window.__microphone.asked))
      .toBe(1)
    // Another press does nothing, and the box is as usual.
    await microphone(page).click()
    await expect(line(page)).toHaveCount(0)
    await page.getByRole("link", { name: "Back to Subjects" }).click()
    await expect(page).toHaveURL(`${url}/`)
    await answerMicrophone(page)
    await page.waitForTimeout(500)
    expect(
      await page.evaluate(() => [
        window.__microphone.asked,
        window.__microphone.tracks.length,
        window.__microphone.tracks.every((t) => t.readyState === "ended"),
      ])
    ).toEqual([1, 1, true])
    expect(speechGot(id)).toEqual([])
    await page.goto(`${url}/chat/${id}`)
    await expect(microphone(page)).toBeVisible()
    await notShown(reason(page))
  })

  test("Allow after a message was sent starts listening", async ({ page }) => {
    server.world.script([{ steps: [{ words: "Fine." }] }])
    await open(page, { allows: "asks" })
    await microphone(page).click()
    await box(page).fill("meanwhile")
    await sendButton(page).click()
    await expect(learner(page)).toHaveCount(1)
    await answerMicrophone(page)
    await expect(line(page)).toHaveText(LISTENING)
  })
})

test.describe("Plato cannot be reached", () => {
  async function through(page: Page, does?: SpeechDoes) {
    await fakeMicrophone(page)
    const { url } = await server.start({ env: speechEnv() })
    const id = await newChat(url, "voice-subject-1")
    if (does) speechDoes(id, does)
    const net = await proxyTo(url)
    const here = page.waitForResponse((r) => r.url().endsWith("/here"))
    await page.goto(`${net.url}/chat/${id}`)
    await here
    await box(page).fill("kept")
    return net
  }

  test("while it listens: after 5 s, then says once that it was interrupted", async ({
    page,
  }) => {
    const net = await through(page)
    await talk(page)
    net.mode = "silent"
    const from = Date.now()
    await expect(lost(page)).toBeVisible({ timeout: 9_000 })
    expect(Date.now() - from).toBeGreaterThan(3_900)
    expect(Date.now() - from).toBeLessThan(7_000)
    await expect(line(page)).toHaveCount(0)
    await expect(reason(page)).toHaveCount(0)
    await expect(microphone(page)).toHaveAttribute("aria-disabled", "true")
    let asked = 0
    page.on("request", (r) => {
      if (r.url().endsWith("/voice")) asked++
    })
    await microphone(page).click({ force: true })
    await page.waitForTimeout(300)
    expect(asked).toBe(0)
    net.mode = "pass"
    await expect(lost(page)).toHaveCount(0, { timeout: 30_000 })
    await expect(reason(page)).toHaveText(INTERRUPTED)
    await expect(box(page)).toHaveValue("kept")
    await box(page).press("x")
    await page.reload()
    await expect(microphone(page)).toBeVisible()
    await notShown(reason(page))
  })

  test("while the text is made: 6 s are not too long, a broken line is", async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const net = await through(page, { text: "slow", afterMs: 6000 })
    await talk(page)
    await microphone(page).click()
    await page.waitForTimeout(5_500)
    await expect(line(page)).toHaveText("Transcribing…")
    await expect(box(page)).toHaveValue("kept slow")

    await talk(page)
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    net.break()
    await expect(lost(page)).toBeVisible()
    await expect(line(page)).toHaveCount(0)
    net.mode = "pass"
    await expect(reason(page)).toHaveText(INTERRUPTED, { timeout: 30_000 })
    await expect(box(page)).toHaveValue("kept slow")
  })
})

test.describe("how it ends (SC-006)", () => {
  test("by itself after 2 minutes", async ({ page }) => {
    test.setTimeout(180_000)
    const { id } = await open(page, {
      does: { text: "heard", afterMs: 1000 },
    })
    await microphone(page).click()
    await expect(line(page)).toHaveText(LISTENING)
    const from = Date.now()
    await expect(line(page)).toHaveText("Listening 1:58", { timeout: 125_000 })
    await expect(line(page)).toHaveText("Transcribing…", { timeout: 5_000 })
    const took = (Date.now() - from) / 1000
    expect(took).toBeGreaterThan(119)
    expect(took).toBeLessThan(121)
    await expect(box(page)).toHaveValue("heard")
    expect(Math.abs(speechGot(id)[0].bytes / 32_000 - 120)).toBeLessThan(0.2)
  })

  test("by a call that takes the microphone: what was said is kept", async ({
    page,
  }) => {
    const { id } = await open(page)
    await talk(page)
    await takeMicrophone(page)
    await expect(box(page)).toHaveValue("heard")
    expect(speechGot(id)[0].bytes).toBeGreaterThan(32_000)
  })

  test("by deleting the subject on another device", async ({ page }) => {
    const { url, id } = await open(page)
    await talk(page)
    await post(`${url}/api/subjects/voice-subject-1/delete`, {})
    await expect(page).toHaveURL(`${url}/`, { timeout: 20_000 })
    expect(
      await page.evaluate(
        (id) =>
          [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter(
            (k) => k.includes(id)
          ),
        id
      )
    ).toEqual([])
  })
})

test.describe("while the teacher writes (SC-007)", () => {
  test("the text goes into the box and can be sent when the answer ends", async ({
    page,
  }) => {
    server.world.script([
      { steps: [{ wait: 6000 }, { words: "Done." }] },
      { steps: [{ words: "Fine." }] },
    ])
    await open(page, { does: { text: "And then?" } })
    await box(page).fill("go")
    await sendButton(page).click()
    await expect(stopButton(page)).toBeVisible()
    await talk(page)
    await microphone(page).click()
    await expect(box(page)).toHaveValue("And then?")
    await expect(stopButton(page)).toBeVisible()
    await expect(sendButton(page)).toBeEnabled({ timeout: 15_000 })
    await sendButton(page).click()
    await expect(learner(page)).toHaveCount(2)
  })

  for (const [how, steps] of [
    ["Stop", [{ wait: 60_000 }]],
    ["the end of the answer", [{ wait: 3000 }, { words: "Done." }]],
    ["a failure", [{ wait: 3000 }, { error: "rate_limit" }]],
  ] as const)
    test(`listening goes on after ${how}`, async ({ page }) => {
      server.world.script([{ steps: [...steps] }])
      const { id } = await open(page)
      await box(page).fill("go")
      await sendButton(page).click()
      await expect(stopButton(page)).toBeVisible()
      await talk(page)
      if (how === "Stop") await stopButton(page).click()
      await expect(sendButton(page)).toBeVisible({ timeout: 15_000 })
      await expect(line(page)).toHaveText(LISTENING)
      await expect(sendButton(page)).toBeDisabled()
      const before = speechGot(id)[0].bytes
      await playTone(page, 440, 2)
      await microphone(page).click()
      await expect(box(page)).toHaveValue("heard")
      expect(speechGot(id)[0].bytes - before).toBeGreaterThan(1.8 * 32_000)
      await expect(sendButton(page)).toBeEnabled()
    })
})

test.describe("in the phone app (D41, D60, D61)", () => {
  const app = (page: Page, voice: boolean) =>
    page.addInitScript((voice) => {
      const told: unknown[] = []
      Object.assign(window, {
        told,
        webkit: {
          messageHandlers: {
            plato: {
              postMessage: (m: object) => {
                if ("voice" in m) told.push(m.voice)
              },
            },
          },
        },
        ...(voice ? { platoApp: { voice } } : {}),
      })
    }, voice)
  const told = (page: Page) =>
    page.evaluate(() => (window as unknown as { told: boolean[] }).told)

  test("is told from the tap until the text shows, or a reason", async ({
    page,
  }) => {
    await app(page, true)
    const { id } = await open(page, { does: { text: "hi", afterMs: 800 } })
    await microphone(page).click()
    expect(await told(page)).toEqual([true])
    await expect(line(page)).toHaveText(LISTENING)
    await playTone(page, 440, 1.2)
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    expect(await told(page)).toEqual([true])
    await expect(box(page)).toHaveValue("hi")
    expect(await told(page)).toEqual([true, false])
    speechDoes(id, { text: "" })
    await talk(page)
    await microphone(page).click()
    await expect(reason(page)).toHaveText("Nothing was heard.")
    expect(await told(page)).toEqual([true, false, true, false])
  })

  test("says where to allow the microphone", async ({ page }) => {
    await app(page, true)
    await open(page, { allows: { error: "NotAllowedError" } })
    await microphone(page).click()
    await expect(reason(page)).toHaveText(
      "Microphone blocked. Allow it in Settings."
    )
  })

  test("an app from before asks for nothing", async ({ page }) => {
    await app(page, false)
    await open(page)
    await microphone(page).click()
    await expect(reason(page)).toHaveText(UNAVAILABLE)
    expect(await page.evaluate(() => window.__microphone.asked)).toBe(0)
  })
})

test.describe("the look (wireframes A, B, D, E)", () => {
  /** Where things stand from the box's left and top. */
  const places = (page: Page) =>
    shell(page).evaluate((b) => {
      const at = b.getBoundingClientRect()
      const of = (el: Element | null) => {
        if (!el) return null
        const r = el.getBoundingClientRect()
        return {
          left: r.left - at.left,
          right: at.right - r.right,
          middle: (r.top + r.bottom) / 2 - at.top,
          width: r.width,
          height: r.height,
        }
      }
      const buttons = [...b.querySelectorAll(":scope > button")]
      return {
        height: at.height,
        width: at.width,
        add: of(b.querySelector("[data-slot=chat-add]")),
        dot: of(b.querySelector("[data-slot=chat-voice] i")),
        line: of(b.querySelector("[data-slot=chat-voice]")),
        text: of(b.querySelector("textarea")),
        microphone: of(b.querySelector("[data-slot=chat-microphone]"))!,
        send: of(buttons[buttons.length - 1])!,
      }
    })

  for (const [name, width] of [
    ["a computer", 1280],
    ["a phone of 390", 390],
    ["a phone of 320", 320],
  ] as const) {
    const phone = width < 500
    test.describe(name, () => {
      test.use({
        viewport: { width, height: 700 },
        ...(phone ? { hasTouch: true, isMobile: true } : {}),
      })
      test("places, sizes and axe in each state", async ({ page }) => {
        const { id } = await open(page, { does: { text: "", afterMs: 4000 } })
        const check = async (state: string) => {
          const p = await places(page)
          // 44 by 44, touching Send with no gap and no overlap.
          expect([p.microphone.width, p.microphone.height], state).toEqual([
            44, 44,
          ])
          expect(
            p.microphone.right - p.send.right - p.send.width,
            state
          ).toBeCloseTo(0, 1)
          expect(p.microphone.middle, state).toBeCloseTo(p.send.middle, 1)
          expect(await axe(page), state).toEqual([])
          // In two rows the text is 34 high, as in v3.
          expect(
            (await tapTargets(page)).filter((f) => !f.startsWith("textarea")),
            state
          ).toEqual([])
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth
            ),
            state
          ).toBe(true)
          return p
        }
        const rest = await check("at rest")
        expect(rest.height).toBe(48)

        await microphone(page).click()
        await expect(line(page)).toHaveText(LISTENING)
        const one = await check("listening, one row")
        expect(one.height).toBe(48)
        // In place of "Type a message", clear of the cursor.
        expect(one.dot!.left).toBeCloseTo(one.text!.left + 6, 0)
        expect(one.dot!.width).toBe(8)
        expect(
          await box(page).evaluate(
            (el) => getComputedStyle(el, "::placeholder").color
          )
        ).toMatch(/, 0\)|\/ 0\)|transparent/)

        await box(page).fill("The pointer may change.")
        const text = await check("listening, with text")
        if (phone) {
          expect(text.height).toBe(76)
          expect(text.line!.left).toBeCloseTo(
            text.add!.left + text.add!.width,
            0
          )
          expect(text.line!.middle).toBeCloseTo(text.add!.middle, 1)
        } else {
          expect(text.height).toBe(48)
          expect(text.line!.right).toBeCloseTo(
            text.microphone.right + text.microphone.width,
            0
          )
        }
        await playTone(page, 440, 0.2)
        await microphone(page).click()
        await expect(line(page)).toHaveText("Transcribing…")
        await check("the text is made")
        await expect(reason(page)).toHaveText("Nothing was heard.", {
          timeout: 10_000,
        })
        await check("a reason")
        expect(speechGot(id)).toHaveLength(1)
      })
    })
  }

  test("on a computer the line counts: two rows when it does not fit", async ({
    page,
  }) => {
    await open(page)
    // It would fit alone.
    await box(page).fill(
      "The pointer may change. There is no room for it. More so"
    )
    expect((await places(page)).height).toBe(48)
    await microphone(page).click()
    await expect(line(page)).toHaveText(LISTENING)
    const p = await places(page)
    expect(p.height).toBe(76)
    expect(p.line!.middle).toBeCloseTo(p.add!.middle, 1)
  })

  test("on a computer the text stays 12 away from the line", async ({
    page,
  }) => {
    await open(page, { does: { hang: true } })
    /** From the text's end to the line, with the longest text that fits. */
    const least = async () => {
      let gap = Infinity
      for (let n = 1; n < 120; n++) {
        await box(page).fill("i".repeat(n))
        const p = await places(page)
        if (p.height > 48) return gap
        const text = await box(page).evaluate((el: HTMLTextAreaElement) => {
          const c = document.createElement("canvas").getContext("2d")!
          c.font = getComputedStyle(el).font
          return c.measureText(el.value).width
        })
        gap = p.line!.left - p.text!.left - text
      }
      throw new Error("the text never took two rows")
    }
    await microphone(page).click()
    await expect(line(page)).toHaveText(LISTENING)
    const listening = await least()
    expect(listening).toBeGreaterThanOrEqual(12)
    expect(listening).toBeLessThan(20)
    await box(page).fill("")
    await playTone(page, 440, 0.2)
    await microphone(page).click()
    await expect(line(page)).toHaveText("Transcribing…")
    const p = await places(page)
    expect(p.line!.left).toBeCloseTo(p.text!.left + 6, 0)
    const making = await least()
    expect(making).toBeGreaterThanOrEqual(12)
    expect(making).toBeLessThan(20)
  })

  for (const [look, on, ground, off] of [
    ["light", "rgb(228, 0, 20)", "rgb(253, 227, 227)", "rgb(170, 170, 170)"],
    ["dark", "rgb(255, 128, 128)", "rgb(74, 28, 30)", "rgb(119, 119, 119)"],
  ] as const)
    test(`the colours, ${look}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: look, reducedMotion: "reduce" })
      await open(page, { does: { hang: true } })
      const icon = microphone(page).locator("svg")
      const circle = microphone(page).locator("span")
      await microphone(page).click()
      await expect(icon).toHaveCSS("color", on)
      await expect(circle).toHaveCSS("background-color", ground)
      await expect(circle).toHaveCSS("width", "32px")
      await expect(icon).toHaveCSS("width", "20px")
      await expect(line(page).locator("i")).toHaveCSS("background-color", on)
      await expect(line(page)).toHaveCSS("font-size", "14px")
      await playTone(page, 440, 0.2)
      await microphone(page).click()
      await expect(line(page)).toHaveText("Transcribing…")
      await expect(icon).toHaveCSS("color", off)
      await expect(icon).toHaveCSS("width", "20px")
      await expect(icon).toHaveCSS("animation-name", "none")
      await page.emulateMedia({
        colorScheme: look,
        reducedMotion: "no-preference",
      })
      await expect(icon).toHaveCSS("animation-name", "spin")
    })

  test("by keyboard: right before Send, and it keeps its place", async ({
    page,
  }) => {
    await open(page, { does: { text: "hi", afterMs: 800 } })
    await box(page).fill("a")
    await box(page).focus()
    await page.keyboard.press("Tab")
    await expect(microphone(page)).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(sendButton(page)).toBeFocused()
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Space")
    await expect(microphone(page)).toHaveAccessibleName("Stop voice input")
    const said = page.locator("[role=status].sr-only", {
      hasText: /^Listening$/,
    })
    await expect(said).toHaveCount(1)
    await playTone(page, 440, 0.5)
    await page.keyboard.press("Space")
    await expect(line(page)).toHaveText("Transcribing…")
    await expect(microphone(page)).toHaveAccessibleName("Voice input")
    await expect(box(page)).toHaveValue("a hi")
    await expect(microphone(page)).toBeFocused()
  })
})
