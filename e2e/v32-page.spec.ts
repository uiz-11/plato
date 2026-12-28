import { join } from "node:path"

import Database from "better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

import { png } from "../test/pictures"
import { axe } from "./audit"
import { locked } from "./auth"
import { fakeMicrophone, playTone } from "./microphone"
import { speechDoes, speechEnv } from "./speech"
import { AUTH, chatServer, newChat } from "./v3-harness"
import { proxy } from "./v3-proxy"

// v3.2 T003: a question's options on the chat page.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()
const proxyTo = proxy()

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" })
const option = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true })
const open = (page: Page) => page.locator("[data-slot=chat-options] button")
const line = (page: Page) => page.getByRole("button", { name: /options$/ })
/** Whether the line of the folded options is drawn with the focus ring. */
const ringed = (page: Page) =>
  line(page).evaluate((el) =>
    /0px 0px 0px 3px/.test(getComputedStyle(el).boxShadow)
  )
const learner = (page: Page) => page.locator("[data-entry=learner]")
const question = (page: Page) =>
  page.locator("[data-entry=question]").filter({ hasText: "Which of these?" })
const microphone = (page: Page) => page.locator("[data-slot=chat-microphone]")

const ABC = ["A crescent", "A half moon", "A full moon"]
/** Four of 40 wide: two lines each at 320. */
const WIDE = ["a", "b", "c", "d"].map((x) =>
  `${x} is the one that has forty let`.padEnd(40, "x")
)

const asks = (options: string[], ...before: object[]) => ({
  steps: [
    ...before,
    {
      tool: "write_page",
      args: { type: "question", text: "Which of these?", options },
    },
  ],
})
const says = (text: string, ...before: object[]) => ({
  steps: [...before, { tool: "write_page", args: { type: "text", text } }],
})
const RIGHT = says("Right.", { wait: 300 })

interface Start {
  options?: string[]
  then?: object[]
  /** Messages and answers before the question. */
  earlier?: number
  env?: Record<string, string>
  through?: boolean
}

/** A chat whose first answer is a question with options, open on the page. */
async function begin(
  page: Page,
  { options = ABC, then = [RIGHT], earlier = 0, env, through }: Start = {}
) {
  server.world.script([asks(options), ...then] as never)
  const started = await server.start({ env })
  const id = await newChat(started.url, "options-subject")
  if (earlier) history(id, earlier)
  const line = through ? await proxyTo(started.url) : null
  const url = line ? line.url : started.url
  await page.goto(`${url}/chat/${id}`)
  // Text typed before the page has taken over is not known to it, as happens
  // in WebKit on a slow computer: typed again until Send sees it.
  await expect(async () => {
    await box(page).fill("")
    await box(page).fill("Ask me")
    await expect(sendButton(page)).toBeEnabled({ timeout: 500 })
  }).toPass()
  await sendButton(page).click()
  await expect(open(page)).toHaveCount(options.length + 1)
  await expect(sendButton(page)).toBeVisible()
  return { url, id, line }
}

function history(id: string, pairs: number) {
  const db = new Database(join(server.world.dataDir, "plato.db"))
  db.prepare(
    "insert into turn (id, lesson_id, seq, after_entry_id, state, started_at) values ('old', ?, 1, 0, 'done', 1)"
  ).run(id)
  const add = db.prepare(
    "insert into entry (lesson_id, who, kind, body, turn_id, created_at) values (?, ?, 'text', ?, ?, ?)"
  )
  const long =
    "A line of an answer that is long enough to wrap on a phone, twice over."
  for (let i = 0; i < pairs; i++) {
    add.run(id, "learner", `{"text":"Message ${i}"}`, null, Date.now())
    add.run(id, "tutor", JSON.stringify({ text: long }), "old", Date.now())
  }
  db.close()
}

const messages = async (page: Page, url: string, id: string) => {
  const got = await page.request.get(`${url}/api/chat/${id}/messages`)
  return (await got.json()).messages as {
    who: string
    text?: string
    option?: { index: number | null }
  }[]
}
const mine = async (page: Page, url: string, id: string) =>
  (await messages(page, url, id)).filter((m) => m.who === "learner")

/** Every name of the open line's list, and which one is chosen. */
const listed = (page: Page) =>
  page
    .locator("[data-slot=chat-options] li")
    .evaluateAll((all) =>
      all.map((li) =>
        li.hasAttribute("data-chosen")
          ? `*${li.textContent}`
          : String(li.textContent)
      )
    )

const phone = {
  viewport: { width: 320, height: 640 },
  hasTouch: true,
  isMobile: true,
}

test.describe("the options (wireframes A and B)", () => {
  for (const n of [2, 3, 4])
    test(`${n} options and Not sure, then one line of ${n + 1} @webkit`, async ({
      page,
    }) => {
      const options = WIDE.slice(0, n)
      const { url } = await begin(page, { options })
      await expect(open(page)).toHaveText([...options, "Not sure"])
      for (const width of [1200, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        expect(
          await open(page).evaluateAll((all) =>
            all.every((b) => {
              const r = b.getBoundingClientRect()
              return (
                b.scrollWidth <= b.clientWidth &&
                b.scrollHeight <= b.clientHeight &&
                r.height >= 44 &&
                r.right <= innerWidth
              )
            })
          )
        ).toBe(true)
      }
      const at = (await question(page).boundingBox())!
      const first = (await open(page).first().boundingBox())!
      const second = (await open(page).nth(1).boundingBox())!
      expect(first.y - at.y - at.height).toBeCloseTo(12, 0)
      expect(second.y - first.y - first.height).toBeCloseTo(8, 0)
      expect(first.width).toBeCloseTo(at.width, 0)

      await option(page, options[1]).click()
      await expect(page.getByText("Right.")).toBeVisible()
      await expect(open(page)).toHaveCount(1)
      await expect(line(page)).toHaveText(`${n + 1} options`)
      await expect(line(page)).toHaveAttribute("aria-expanded", "false")
      const folded = (await line(page).boundingBox())!
      const asked = (await question(page).boundingBox())!
      expect(folded.y - asked.y - asked.height).toBeCloseTo(4, 0)
      // 44 to touch, and no room of its own.
      expect(folded.height).toBe(20)
      expect(
        await line(page).evaluate((el) =>
          parseFloat(getComputedStyle(el, "::after").height)
        )
      ).toBe(44)

      await line(page).click()
      const chosen = [...options, "Not sure"].map((o, i) =>
        i === 1 ? `*${o} Chosen` : o
      )
      expect(await listed(page)).toEqual(chosen)
      await line(page).click()
      expect(await listed(page)).toEqual([])
      await page.reload()
      await expect(line(page)).toHaveAttribute("aria-expanded", "false")
      await line(page).click()
      expect(await listed(page)).toEqual(chosen)
      expect(server.world.starts()).toHaveLength(2)
      expect(url).toBeTruthy()
    })

  test("a typed answer marks none", async ({ page }) => {
    await begin(page)
    await box(page).fill("The second")
    await sendButton(page).click()
    await line(page).click()
    expect(await listed(page)).toEqual([...ABC, "Not sure"])
  })

  for (const [name, index] of [
    ["A crescent", 0],
    ["A half moon", 1],
    ["A full moon", 2],
    ["Not sure", null],
  ] as const)
    test(`${name}: one message, the box kept, the teacher called once`, async ({
      page,
    }) => {
      const { url, id } = await begin(page)
      await page.locator("[data-slot=chat-files]").setInputFiles({
        name: "a.png",
        mimeType: "image/png",
        buffer: png(40, 30),
      })
      await box(page).fill("kept")
      await expect(sendButton(page)).toBeEnabled()
      await option(page, name).click()
      await expect(page.getByText("Right.")).toBeVisible()
      await expect(box(page)).toHaveValue("kept")
      await expect(
        page.locator("[data-slot=chat-box-pictures] img")
      ).toHaveCount(1)
      const sent = await mine(page, url, id)
      expect(sent).toHaveLength(2)
      expect(sent[1]).toMatchObject({ text: name, option: { index } })
      expect(server.world.starts()).toHaveLength(2)
    })

  test("Not sure keeps the language it was sent in", async ({ page }) => {
    const { url } = await begin(page)
    const set = (language: string) => {
      const db = new Database(join(server.world.dataDir, "plato.db"))
      db.prepare("update settings set language = ?").run(language)
      db.close()
    }
    set("zh")
    await page.reload()
    await option(page, "不确定").click()
    await expect(learner(page).last()).toContainText("不确定")
    set("en")
    await page.goto(`${url}/chat/${page.url().split("/chat/")[1]}`)
    await line(page).click()
    expect((await listed(page)).at(-1)).toBe("*不确定 Chosen")
  })

  test("no option shows until the answer ends @webkit", async ({ page }) => {
    server.world.script([
      {
        steps: [...asks(ABC).steps, { wait: 1500 }],
      },
    ] as never)
    const { url } = await server.start()
    const id = await newChat(url, "options-held")
    await page.goto(`${url}/chat/${id}`)
    await box(page).fill("Ask me")
    await sendButton(page).click()
    await expect(question(page)).toBeVisible()
    await page.waitForTimeout(500)
    await expect(open(page)).toHaveCount(0)
    await expect(open(page)).toHaveCount(4)
    for (const b of await open(page).all())
      await expect(b).not.toHaveAttribute("aria-disabled")
  })

  test("an answer stopped or failed shows none, also after a reload", async ({
    page,
  }) => {
    server.world.script([
      { steps: [...asks(ABC).steps, { hang: true }] },
      { steps: [...asks(ABC).steps, { exit: 1 }] },
      asks(["Now one", "Or two"]),
      RIGHT,
    ] as never)
    const { url } = await server.start()
    const id = await newChat(url, "options-broken")
    await page.goto(`${url}/chat/${id}`)
    await box(page).fill("Ask me")
    await sendButton(page).click()
    await expect(question(page)).toHaveCount(1)
    await page.getByRole("button", { name: "Stop", exact: true }).click()
    await expect(sendButton(page)).toBeVisible()
    await page.reload()
    await expect(question(page)).toHaveCount(1)
    await expect(open(page)).toHaveCount(0)
    await box(page).fill("Again")
    await sendButton(page).click()
    await expect(page.locator("[data-slot=chat-error]")).toBeVisible()
    await page.reload()
    await expect(question(page)).toHaveCount(2)
    await expect(open(page)).toHaveCount(0)
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(open(page)).toHaveText(["Now one", "Or two", "Not sure"])
    await option(page, "Or two").click()
    await expect(page.getByText("Right.")).toBeVisible()
  })

  test("with the keyboard: each option, then the focus is on the line @webkit", async ({
    page,
    browserName,
  }) => {
    await begin(page)
    const group = page.getByRole("group", { name: "Which of these?" })
    await expect(group.getByRole("button")).toHaveCount(4)
    const tab = browserName === "webkit" ? "Alt+Tab" : "Tab"
    await option(page, "A crescent").focus()
    await page.keyboard.press(tab)
    await expect(option(page, "A half moon")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(line(page)).toBeFocused()
    expect(await ringed(page)).toBe(true)
    await page.keyboard.press("Enter")
    await expect(line(page)).toHaveAttribute("aria-expanded", "true")
    await expect(page.getByRole("listitem").nth(1)).toHaveText(
      "A half moon Chosen"
    )
    expect(await axe(page)).toEqual([])
  })

  // The focus goes to the line by script, which a browser draws as the
  // keyboard's focus unless told otherwise.
  test("a mouse's press: the line has the focus and no ring @webkit", async ({
    page,
  }) => {
    await begin(page)
    await box(page).blur()
    await option(page, "A full moon").click()
    await expect(line(page)).toBeFocused()
    expect(await ringed(page)).toBe(false)
    // The window left and come back to: the line is still the focus.
    await line(page).dispatchEvent("focusout")
    await page.waitForTimeout(100)
    expect(await ringed(page)).toBe(false)
    // A press on the line itself draws none either.
    await line(page).click()
    await expect(line(page)).toHaveAttribute("aria-expanded", "true")
    expect(await ringed(page)).toBe(false)
    // A key pressed on it: the ring is back.
    await page.keyboard.press("Enter")
    await expect(line(page)).toHaveAttribute("aria-expanded", "false")
    await expect.poll(() => ringed(page)).toBe(true)
  })

  test("after a mouse's press, the keyboard coming back finds the ring @webkit", async ({
    page,
    browserName,
  }) => {
    await begin(page)
    await box(page).blur()
    await option(page, "A full moon").click()
    await expect(line(page)).toBeFocused()
    // The focus leaves with no key pressed on the line.
    await box(page).click()
    await expect(line(page)).not.toBeFocused()
    const back = browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab"
    await expect(async () => {
      await page.keyboard.press(back)
      await expect(line(page)).toBeFocused({ timeout: 100 })
    }).toPass()
    expect(await ringed(page)).toBe(true)
  })

  test.describe("on a phone", () => {
    test.use(phone)

    test("a finger's press: the line has the focus and no ring @webkit", async ({
      page,
    }) => {
      await begin(page)
      await box(page).blur()
      await option(page, "A full moon").tap()
      await expect(line(page)).toBeFocused()
      expect(await ringed(page)).toBe(false)
    })
  })

  test("a press with the cursor in the box leaves it there", async ({
    page,
  }) => {
    await begin(page)
    await box(page).focus()
    await option(page, "A full moon").click()
    await expect(line(page)).toBeVisible()
    await expect(box(page)).toBeFocused()
  })
})

test.describe("when nothing can be sent", () => {
  const grey = async (page: Page) => {
    for (const b of await open(page).all())
      await expect(b).toHaveAttribute("aria-disabled", "true")
  }

  test("two quick presses give one message and one call", async ({ page }) => {
    const { url, id } = await begin(page)
    await option(page, "A half moon").dblclick()
    await expect(page.getByText("Right.")).toBeVisible()
    expect(await mine(page, url, id)).toHaveLength(2)
    expect(server.world.starts()).toHaveLength(2)
  })

  test("while a typed message is being sent, or a picture added", async ({
    page,
  }) => {
    const { url, id } = await begin(page)
    let go = () => {}
    const held = new Promise<void>((ok) => (go = ok))
    await page.route("**/say", async (route) => {
      await held
      await route.continue()
    })
    await box(page).fill("typed")
    await sendButton(page).click()
    await grey(page)
    await open(page).first().click({ force: true })
    go()
    await expect(page.getByText("Right.")).toBeVisible()
    expect((await mine(page, url, id)).map((m) => m.text)).toEqual([
      "Ask me",
      "typed",
    ])
  })

  test("while a picture is being added", async ({ page }) => {
    await page.addInitScript(() => {
      const decode = HTMLImageElement.prototype.decode
      const held = new Promise<void>((ok) => Object.assign(window, { go_: ok }))
      HTMLImageElement.prototype.decode = async function () {
        if (this.src.startsWith("blob:")) await held
        return decode.call(this)
      }
    })
    const { url, id } = await begin(page)
    await page.locator("[data-slot=chat-files]").setInputFiles({
      name: "a.png",
      mimeType: "image/png",
      buffer: png(40, 30),
    })
    await grey(page)
    await open(page).first().click({ force: true })
    await page.evaluate(() => (window as unknown as { go_(): void }).go_())
    await expect(open(page).first()).not.toHaveAttribute("aria-disabled")
    expect(await mine(page, url, id)).toHaveLength(1)
  })

  test("two different options at once give one message", async ({ page }) => {
    const { url, id } = await begin(page)
    await page.evaluate(() => {
      const all = document.querySelectorAll<HTMLButtonElement>(
        "[data-slot=chat-options] button"
      )
      all[0].click()
      all[1].click()
    })
    await expect(page.getByText("Right.")).toBeVisible()
    expect((await mine(page, url, id)).map((m) => m.text)).toEqual([
      "Ask me",
      "A crescent",
    ])
    expect(server.world.starts()).toHaveLength(2)
  })

  test("two devices: the first is sent, and both mark it", async ({
    page,
    context,
  }) => {
    const { url, id } = await begin(page)
    const other = await context.newPage()
    await other.goto(`${url}/chat/${id}`)
    await expect(open(other)).toHaveCount(4)
    // The second device hears nothing until both have pressed.
    let go = () => {}
    const held = new Promise<void>((ok) => (go = ok))
    await other.route("**/say", async (route) => {
      await held
      await route.continue()
    })
    await option(other, "A full moon").click()
    await option(page, "A crescent").click()
    await expect(page.getByText("Right.")).toBeVisible()
    go()
    for (const p of [page, other]) {
      await line(p).click()
      expect((await listed(p))[0]).toBe("*A crescent Chosen")
    }
    expect(await mine(page, url, id)).toHaveLength(2)
    expect(server.world.starts()).toHaveLength(2)
  })

  test("a typed message that was second stays in its box", async ({
    page,
    context,
  }) => {
    const { url, id } = await begin(page, {
      then: [says("Right.", { wait: 3000 })],
    })
    const other = await context.newPage()
    await other.goto(`${url}/chat/${id}`)
    let go = () => {}
    const held = new Promise<void>((ok) => (go = ok))
    await other.route("**/say", async (route) => {
      await held
      await route.continue()
    })
    await box(other).fill("too late")
    await sendButton(other).click()
    await option(page, "A crescent").click()
    // The teacher is still writing when the typed one arrives.
    await expect(learner(page)).toHaveCount(2)
    const refused = other.waitForResponse("**/say")
    go()
    expect((await refused).status()).toBe(409)
    await expect(sendButton(other)).toBeVisible()
    await expect(box(other)).toHaveValue("too late")
    expect(await mine(page, url, id)).toHaveLength(2)
  })

  test("a press whose answer is lost, then repeated, is sent once", async ({
    page,
  }) => {
    const { url, id } = await begin(page)
    const ids: string[] = []
    let lose = true
    await page.route("**/say", async (route) => {
      ids.push(route.request().postDataJSON().id)
      if (!lose) return route.continue()
      lose = false
      await route.abort()
    })
    await option(page, "A half moon").click()
    await expect(page.getByText(/^Can’t reach Plato/)).toBeVisible()
    await expect(open(page)).toHaveCount(4)
    await expect(learner(page)).toHaveCount(1)
    await expect(option(page, "A half moon")).not.toHaveAttribute(
      "aria-disabled"
    )
    await option(page, "A half moon").click()
    await expect(page.getByText("Right.")).toBeVisible()
    expect(ids[1]).toBe(ids[0])
    expect(await mine(page, url, id)).toHaveLength(2)
  })

  test("Plato out of reach: grey, and a press does nothing", async ({
    page,
  }) => {
    const { url, id, line: wire } = await begin(page, { through: true })
    wire!.break()
    await expect(page.getByText(/^Can’t reach Plato/)).toBeVisible()
    await grey(page)
    await open(page).first().click({ force: true })
    wire!.mode = "pass"
    await expect(page.getByText(/^Can’t reach Plato/)).toBeHidden({
      timeout: 20_000,
    })
    expect(await mine(page, url, id)).toHaveLength(1)
    await option(page, "A crescent").click()
    await expect(page.getByText("Right.")).toBeVisible()
  })

  test("the teacher fails after a press: Try again, the option once", async ({
    page,
  }) => {
    const { url, id } = await begin(page, {
      then: [{ steps: [{ exit: 1 }] }, RIGHT],
    })
    await option(page, "A half moon").click()
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(page.getByText("Right.")).toBeVisible()
    expect((await mine(page, url, id)).map((m) => m.text)).toEqual([
      "Ask me",
      "A half moon",
    ])
  })

  test("a press takes away the line about pictures", async ({ page }) => {
    await begin(page)
    const add = (name: string) => ({
      name,
      mimeType: "image/png",
      buffer: png(40, 30),
    })
    await page
      .locator("[data-slot=chat-files]")
      .setInputFiles(["a", "b", "c", "d", "e"].map((n) => add(`${n}.png`)))
    await expect(page.locator("[data-slot=chat-refused]")).toBeVisible()
    await expect(open(page).first()).not.toHaveAttribute("aria-disabled")
    await option(page, "A crescent").click()
    await expect(page.locator("[data-slot=chat-refused]")).toHaveCount(0)
  })
})

test.describe("with the microphone", () => {
  const grey = async (page: Page, is: boolean) => {
    for (const b of await open(page).all())
      if (is) await expect(b).toHaveAttribute("aria-disabled", "true")
      else await expect(b).not.toHaveAttribute("aria-disabled")
  }

  test("grey while Plato listens and makes the text; after it, a press sends the option alone @webkit", async ({
    page,
  }) => {
    await fakeMicrophone(page)
    const { url, id } = await begin(page, { env: speechEnv() })
    speechDoes(id, { text: "a full one", afterMs: 1500 })
    await microphone(page).click()
    await expect(page.locator("[data-slot=chat-voice]")).toBeVisible()
    await grey(page, true)
    await open(page).first().click({ force: true })
    await playTone(page, 440, 1)
    await microphone(page).click()
    await expect(page.locator("[data-slot=chat-voice]")).toHaveText(
      "Transcribing…"
    )
    await grey(page, true)
    await open(page).first().click({ force: true })
    await expect(box(page)).toHaveValue("a full one")
    await grey(page, false)
    expect(await mine(page, url, id)).toHaveLength(1)
    await option(page, "A full moon").click()
    await expect(page.getByText("Right.")).toBeVisible()
    await expect(box(page)).toHaveValue("a full one")
    expect((await mine(page, url, id)).map((m) => m.text)).toEqual([
      "Ask me",
      "A full moon",
    ])
  })

  test("nothing heard: pressable, and a press takes the line away", async ({
    page,
  }) => {
    await fakeMicrophone(page)
    const { id } = await begin(page, { env: speechEnv() })
    speechDoes(id, { text: "" })
    await microphone(page).click()
    await expect(page.locator("[data-slot=chat-voice]")).toBeVisible()
    await playTone(page, 440, 1)
    await microphone(page).click()
    await expect(page.locator("[data-slot=chat-voice-reason]")).toBeVisible()
    await grey(page, false)
    await option(page, "A crescent").click()
    await expect(page.locator("[data-slot=chat-voice-reason]")).toHaveCount(0)
    await expect(page.getByText("Right.")).toBeVisible()
  })

  test("the teacher ends while Plato listens: they show at once, grey", async ({
    page,
  }) => {
    await fakeMicrophone(page)
    server.world.script([
      { steps: [{ wait: 1500 }, ...asks(ABC).steps] },
    ] as never)
    const { url } = await server.start({ env: speechEnv() })
    const id = await newChat(url, "options-voice")
    await page.goto(`${url}/chat/${id}`)
    await box(page).fill("Ask me")
    await sendButton(page).click()
    await microphone(page).click()
    await expect(page.locator("[data-slot=chat-voice]")).toBeVisible()
    await playTone(page, 440, 0.5)
    await expect(open(page)).toHaveCount(4)
    await expect(page.locator("[data-slot=chat-voice]")).toBeVisible()
    await grey(page, true)
  })
})

// SC-003: the question keeps its place, read once for each frame on what is
// painted, from before the press until 1 s after the answer's end.
test.describe("the question stays where it is", () => {
  type Frame = [top: number, content: number, seen: boolean]

  /**
   * Reads what each frame paints, from now on: in a `ResizeObserver` made after
   * the page's own, so after it and before the paint. A timer could run between
   * a change of the page and that observer, and read what is never painted.
   */
  const record = (page: Page) =>
    page.evaluate(() => {
      const w = window as unknown as { frames_: Frame[] }
      w.frames_ = []
      const area = document.querySelector<HTMLElement>(
        "[data-slot=chat-entries]"
      )!
      const asked = [
        ...area.querySelectorAll<HTMLElement>("[data-entry=question]"),
      ].at(-1)!
      const probe = document.body.appendChild(document.createElement("div"))
      probe.style.cssText = "position:fixed;visibility:hidden;height:1px"
      const read = () => {
        const under = area.querySelector<HTMLElement>("[data-slot=chat-space]")!
        const said = [
          ...area.querySelectorAll<HTMLElement>("[data-entry=learner]"),
        ]
          .at(-1)!
          .getBoundingClientRect()
        const window_ = area.getBoundingClientRect()
        w.frames_.push([
          asked.getBoundingClientRect().top - window_.top,
          area.scrollHeight - under.offsetHeight,
          said.top >= window_.top - 1 && said.bottom <= window_.bottom + 1,
        ])
      }
      new ResizeObserver(read).observe(probe)
      const tick = () => {
        probe.style.width = probe.style.width === "1px" ? "2px" : "1px"
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  const frames = (page: Page) =>
    page.evaluate(() => (window as unknown as { frames_: Frame[] }).frames_)
  const moved = (all: Frame[], from = 0) =>
    Math.max(...all.map((f) => Math.abs(f[0] - all[from][0])))
  const shorter = (all: Frame[]) =>
    all[0][1] - Math.min(...all.map((f) => f[1]))
  const ran = async (page: Page) => {
    await expect(page.getByText("Right.")).toBeVisible()
    await page.waitForTimeout(1000)
    const all = await frames(page)
    expect(all.length).toBeGreaterThan(50)
    return all
  }

  test.use(phone)

  for (const how of ["a press", "a typed answer"])
    test(`${how} in a chat of 200 messages at its end @webkit`, async ({
      page,
    }) => {
      await begin(page, {
        options: WIDE,
        earlier: 99,
        then: [says("Right.", { wait: 600 })],
      })
      await page.waitForTimeout(500)
      if (how === "a typed answer") await box(page).fill("The second")
      await page.waitForTimeout(300)
      await record(page)
      if (how === "a press") await option(page, WIDE[1]).tap()
      else await sendButton(page).tap()
      const all = await ran(page)
      expect(shorter(all)).toBeGreaterThan(100)
      expect(moved(all)).toBeLessThanOrEqual(1)
      await expect(
        page.getByRole("button", { name: "Latest messages" })
      ).toHaveCount(0)
    })

  // The dots stay under the answer for a moment; when they go, what is above
  // must not drop into their place (#393).
  test("the end of an answer moves nothing in a chat at its end @webkit", async ({
    page,
  }) => {
    server.world.script([
      {
        steps: [
          { tool: "write_page", args: { type: "text", text: "Short." } },
          { wait: 1500 },
        ],
      },
    ])
    const { url } = await server.start()
    const id = await newChat(url, "options-subject")
    history(id, 10)
    await page.goto(`${url}/chat/${id}`)
    await box(page).fill("Hi there")
    await sendButton(page).tap()
    await expect(page.getByText("Short.")).toBeVisible()
    await expect(page.locator("[data-slot=chat-dots]")).toBeVisible()
    const at = () =>
      learner(page)
        .last()
        .evaluate((el) => el.getBoundingClientRect().top)
    const before = await at()
    const seen = page.evaluate(async () => {
      const tops: number[] = []
      const mine = [...document.querySelectorAll("[data-entry=learner]")].at(
        -1
      )!
      for (const start = Date.now(); Date.now() - start < 3000;) {
        await new Promise((done) => requestAnimationFrame(done))
        tops.push(mine.getBoundingClientRect().top)
      }
      return tops
    })
    await expect(page.locator("[data-slot=chat-dots]")).toHaveCount(0)
    for (const top of await seen)
      expect(Math.abs(top - before)).toBeLessThanOrEqual(1)
    await expect(
      page.getByRole("button", { name: "Latest messages" })
    ).toHaveCount(0)
  })

  for (const scrolled of [false, true])
    test(`earlier messages that arrive over the space${scrolled ? ", after a scroll up" : ""} @webkit`, async ({
      page,
    }) => {
      await begin(page, { options: WIDE, earlier: 99 })
      let release = () => {}
      const held = new Promise<void>((done) => (release = done))
      await page.route(/\/messages\?before=/, async (route) => {
        await held
        await route.continue()
      })
      const area = page.locator("[data-slot=chat-entries]")
      const entries = area.locator("[data-entry]")
      // To the top, which asks for the earlier ones, and back to the end.
      const asked = page.waitForRequest(/\/messages\?before=/)
      await area.evaluate((el) => (el.scrollTop = 0))
      await asked
      await area.evaluate((el) => (el.scrollTop = el.scrollHeight))
      await page.waitForTimeout(300)
      await option(page, WIDE[1]).tap()
      await expect(page.getByText("Right.")).toBeVisible()
      await expect(sendButton(page)).toBeVisible()
      if (scrolled) await area.evaluate((el) => (el.scrollTop -= 60))
      await page.waitForTimeout(300)
      const space = await page
        .locator("[data-slot=chat-space]")
        .evaluate((el) => el.getBoundingClientRect().height)
      expect(space).toBeGreaterThan(100)
      const count = await entries.count()
      await record(page)
      release()
      await expect.poll(() => entries.count()).toBeGreaterThan(count)
      const all = await ran(page)
      expect(moved(all)).toBeLessThanOrEqual(1)
    })

  // An iPhone takes the focus from the box between the finger coming down on
  // Send and the click. In the app, which sets the foot under the box, the box
  // then stands 8 lower and the chat above it is 8 higher.
  test("a typed answer sent as an iPhone sends it @webkit", async ({
    page,
  }) => {
    await begin(page, {
      options: WIDE,
      earlier: 10,
      then: [says("Right.", { wait: 600 })],
    })
    await page.addStyleTag({ content: ":root{--app-box-bottom:0px}" })
    await box(page).focus()
    await box(page).fill("The second")
    await page.waitForTimeout(500)
    await page
      .locator("[data-slot=chat-entries]")
      .evaluate((el) => (el.scrollTop = el.scrollHeight))
    await page.waitForTimeout(300)
    const area = page.locator("[data-slot=chat-entries]")
    const low = await area.evaluate((el) => el.clientHeight)
    await record(page)
    await sendButton(page).dispatchEvent("pointerdown")
    // The blur and the click before a frame: nothing has put the chat back, so
    // only the place noted as the finger came down holds it.
    await sendButton(page).evaluate((send) => {
      ;(document.activeElement as HTMLElement).blur()
      ;(send as HTMLElement).click()
    })
    expect(await area.evaluate((el) => el.clientHeight)).toBeGreaterThan(low)
    const all = await ran(page)
    expect(moved(all)).toBeLessThanOrEqual(1)
  })

  // The finger came down on Send and left without pressing it: nothing was
  // noted, so a keyboard that closes leaves no blank under the chat.
  for (const lifted of ["pointerup", "pointercancel"] as const)
    test(`a finger that leaves Send by ${lifted} holds no place @webkit`, async ({
      page,
    }) => {
      await begin(page, { options: WIDE, earlier: 10 })
      await page.setViewportSize({ width: 320, height: 400 })
      await box(page).fill("The second")
      await page.waitForTimeout(500)
      const area = page.locator("[data-slot=chat-entries]")
      await area.evaluate((el) => (el.scrollTop = el.scrollHeight))
      await page.waitForTimeout(300)
      await sendButton(page).dispatchEvent("pointerdown")
      await sendButton(page).dispatchEvent(lifted)
      await page.waitForTimeout(600)
      await page.setViewportSize({ width: 320, height: 640 })
      await page.waitForTimeout(500)
      await expect(page.locator("[data-slot=chat-space]")).toHaveJSProperty(
        "offsetHeight",
        0
      )
    })

  test("a typed answer of five lines @webkit", async ({ page }) => {
    await begin(page, {
      options: WIDE,
      earlier: 10,
      then: [says("Right.", { wait: 600 })],
    })
    await box(page).fill("one\ntwo\nthree\nfour\nfive")
    await page.waitForTimeout(500)
    const before = (await box(page).boundingBox())!.height
    await record(page)
    await sendButton(page).tap()
    const all = await ran(page)
    expect((await box(page).boundingBox())!.height).toBeLessThan(before - 60)
    expect(moved(all)).toBeLessThanOrEqual(1)
  })

  for (const how of ["a press", "a typed answer"])
    test(`${how} with the keyboard open, which then closes @webkit`, async ({
      page,
    }) => {
      await begin(page, {
        options: ABC,
        earlier: 10,
        then: [says("Right.", { wait: 1200 })],
      })
      await page.setViewportSize({ width: 320, height: 400 })
      await page.waitForTimeout(500)
      if (how === "a typed answer") await box(page).fill("The second")
      await page.waitForTimeout(300)
      await page
        .locator("[data-slot=chat-entries]")
        .evaluate((el) => (el.scrollTop = el.scrollHeight))
      await page.waitForTimeout(300)
      await record(page)
      if (how === "a press") await option(page, "A half moon").tap()
      else await sendButton(page).tap()
      await expect(line(page)).toBeVisible()
      await page.setViewportSize({ width: 320, height: 640 })
      const all = await ran(page)
      expect(moved(all)).toBeLessThanOrEqual(1)
    })

  test("the message is in view after a press with little room @webkit", async ({
    page,
  }) => {
    await begin(page, { options: WIDE, earlier: 10 })
    await page.setViewportSize({ width: 320, height: 360 })
    await page.waitForTimeout(500)
    // The last option is at the bottom: the question is above the window.
    await record(page)
    await option(page, WIDE[3]).tap()
    const all = await ran(page)
    expect(all.at(-1)![2]).toBe(true)
  })

  test("the space goes when the window gets shorter, and the answer uses it", async ({
    page,
  }) => {
    const long = Array.from({ length: 30 }, (_, i) => `Line ${i}`).join("\n\n")
    await begin(page, {
      options: WIDE,
      earlier: 10,
      then: [says(long, { wait: 1500 })],
    })
    const space = () =>
      page
        .locator("[data-slot=chat-space]")
        .evaluate((el) => el.getBoundingClientRect().height)
    await option(page, WIDE[0]).tap()
    await expect(line(page)).toBeVisible()
    const whole = await space()
    expect(whole).toBeGreaterThan(100)
    await page.setViewportSize({ width: 320, height: 560 })
    await expect.poll(space).toBeLessThan(whole - 70)
    await expect(learner(page).last()).toBeInViewport({ ratio: 1 })
    await expect(page.getByText("Line 29")).toBeAttached()
    await expect.poll(space).toBe(0)
    // Followed as before: up to the learner's message.
    await expect(learner(page).last()).toBeInViewport()

    // The place held went along: the keyboard pulls nothing back.
    const area = page.locator("[data-slot=chat-entries]")
    const at = () => area.evaluate((el) => el.scrollTop)
    const followed = await at()
    await page.setViewportSize({ width: 320, height: 400 })
    await page.waitForTimeout(300)
    await page.setViewportSize({ width: 320, height: 560 })
    await page.waitForTimeout(300)
    expect(await at()).toBeCloseTo(followed, 0)
  })
})

test.describe("when the options show, and what surrounds them", () => {
  const paragraphs = Array.from({ length: 25 }, (_, i) => `Line ${i}`)
  const long = paragraphs.join("\n\n")
  const area = (page: Page) => page.locator("[data-slot=chat-entries]")
  const at = (page: Page) => area(page).evaluate((el) => el.scrollTop)
  const whole = (page: Page) =>
    expect(open(page).last()).toBeInViewport({ ratio: 1 })

  test.use(phone)

  test("long options of every script are whole at each width @webkit", async ({
    page,
  }) => {
    const options = [
      "月".repeat(20),
      "W".repeat(40),
      `${"月".repeat(10)}${"a".repeat(18)}🌙`,
      "String",
    ]
    await begin(page, { options })
    await expect(open(page)).toHaveText([...options, "Not sure"])
    for (const width of [1200, 390, 320]) {
      await page.setViewportSize({ width, height: 700 })
      expect(
        await open(page).evaluateAll((all) =>
          all.every(
            (b) =>
              b.scrollWidth <= b.clientWidth &&
              b.scrollHeight <= b.clientHeight &&
              b.getBoundingClientRect().right <= innerWidth
          )
        )
      ).toBe(true)
    }
  })

  for (const following of [true, false])
    test(`a long answer ends with options, ${following ? "in a chat that follows it" : "after the learner scrolled up"} @webkit`, async ({
      page,
    }) => {
      server.world.script([
        {
          steps: [
            { tool: "write_page", args: { type: "text", text: long } },
            { wait: 1500 },
            ...asks(ABC).steps,
          ],
        },
      ] as never)
      const { url } = await server.start()
      const id = await newChat(url, "options-long")
      history(id, 5)
      await page.goto(`${url}/chat/${id}`)
      await box(page).fill("Ask me")
      await sendButton(page).tap()
      await expect(page.getByText("Line 24")).toBeAttached()
      if (!following) await area(page).evaluate((el) => (el.scrollTop -= 100))
      await page.waitForTimeout(300)
      const before = await at(page)
      await expect(open(page)).toHaveCount(4)
      await page.waitForTimeout(300)
      if (following) {
        // Never past the learner's message at the top, so the start is read.
        expect(
          (await learner(page).last().boundingBox())!.y -
            (await area(page).boundingBox())!.y
        ).toBeGreaterThanOrEqual(-1)
        await expect(page.getByText("Line 0", { exact: true })).toBeInViewport()
      } else {
        expect(await at(page)).toBe(before)
        await expect(
          page.getByRole("button", { name: "Latest messages" })
        ).toBeVisible()
      }
    })

  test("a short answer's options are scrolled to, the last one whole", async ({
    page,
  }) => {
    await begin(page, { options: WIDE, earlier: 10 })
    await whole(page)
  })

  test("pressed after scrolling up: the message is whole on the screen @webkit", async ({
    page,
  }) => {
    await begin(page, { earlier: 10 })
    await area(page).evaluate((el) => (el.scrollTop -= 120))
    await expect(learner(page).last()).toBeVisible()
    await option(page, "A crescent").tap()
    await expect(page.getByText("Right.")).toBeVisible()
    await expect(learner(page).last()).toBeInViewport({ ratio: 1 })
  })

  test("until Plato answers, the pressed one is marked and all are grey", async ({
    page,
  }) => {
    await begin(page)
    let go = () => {}
    const held = new Promise<void>((ok) => (go = ok))
    await page.route("**/say", async (route) => {
      await held
      await route.continue()
    })
    const look = (name: string) =>
      option(page, name).evaluate((el) => {
        const s = getComputedStyle(el)
        return [s.backgroundColor, s.borderColor, s.color].join(" ")
      })
    const usual = await look("A half moon")
    await option(page, "A half moon").tap()
    for (const b of await open(page).all())
      await expect(b).toHaveAttribute("aria-disabled", "true")
    await expect(page.getByRole("button", { name: "Stop" })).toBeDisabled()
    const marked = await look("A half moon")
    expect(marked).not.toBe(usual)
    expect(await look("A crescent")).not.toBe(marked)
    expect(await look("A crescent")).not.toBe(usual)
    await expect(learner(page)).toHaveCount(1)
    go()
    await expect(page.getByText("Right.")).toBeVisible()
  })

  for (const height of [640, 400])
    test(`a line above the box comes and goes, window ${height} high @webkit`, async ({
      page,
    }) => {
      await begin(page, { options: ABC, earlier: 10 })
      await page.setViewportSize({ width: 320, height })
      await area(page).evaluate((el) => (el.scrollTop = el.scrollHeight))
      await page.waitForTimeout(300)
      const room = () => area(page).evaluate((el) => el.clientHeight)
      const before = await room()
      const many = ["a", "b", "c", "d", "e"].map((n) => ({
        name: `${n}.png`,
        mimeType: "image/png",
        buffer: png(40, 30),
      }))
      await page.locator("[data-slot=chat-files]").setInputFiles(many)
      await expect(page.locator("[data-slot=chat-refused]")).toBeVisible()
      expect(await room()).toBeLessThan(before)
      await whole(page)
      // The line goes with what is typed: still at the end.
      await box(page).fill("x")
      await expect(page.locator("[data-slot=chat-refused]")).toHaveCount(0)
      await whole(page)

      // Scrolled up, it does not move.
      await area(page).evaluate((el) => (el.scrollTop -= 100))
      await page.waitForTimeout(300)
      const top = await at(page)
      await page.locator("[data-slot=chat-files]").setInputFiles(many)
      await expect(page.locator("[data-slot=chat-refused]")).toBeVisible()
      await page.waitForTimeout(300)
      expect(await at(page)).toBe(top)
    })

  test("a typed message first: an option pressed elsewhere is not marked", async ({
    page,
    context,
  }) => {
    const { url, id } = await begin(page, {
      then: [says("Right.", { wait: 2000 })],
    })
    const other = await context.newPage()
    await other.goto(`${url}/chat/${id}`)
    await expect(open(other)).toHaveCount(4)
    let go = () => {}
    const held = new Promise<void>((ok) => (go = ok))
    await other.route("**/say", async (route) => {
      await held
      await route.continue()
    })
    await option(other, "A full moon").tap()
    await box(page).fill("typed first")
    await sendButton(page).tap()
    await expect(learner(page)).toHaveCount(2)
    go()
    await expect(page.getByText("Right.")).toBeVisible()
    for (const p of [page, other]) {
      await line(p).tap()
      expect(await listed(p)).toEqual([...ABC, "Not sure"])
    }
    expect(await mine(page, url, id)).toHaveLength(2)
    expect(server.world.starts()).toHaveLength(2)
  })

  test("the words in Chinese", async ({ page }) => {
    await begin(page)
    await option(page, "A crescent").tap()
    await expect(page.getByText("Right.")).toBeVisible()
    const db = new Database(join(server.world.dataDir, "plato.db"))
    db.prepare("update settings set language = 'zh'").run()
    db.close()
    await page.reload()
    const folded = page.getByRole("button", { name: "4 个选项" })
    await folded.tap()
    expect((await listed(page))[0]).toBe("*A crescent 已选")
  })
})

test.describe("the question stays, on the computer and at 390", () => {
  for (const size of [
    { width: 1200, height: 800 },
    { width: 390, height: 844 },
  ])
    test(`${size.width} wide @webkit`, async ({ page }) => {
      await page.setViewportSize(size)
      await begin(page, {
        options: WIDE,
        earlier: 15,
        then: [says("Right.", { wait: 600 })],
      })
      await page.waitForTimeout(500)
      const where = async () => (await question(page).boundingBox())!.y
      const before = await where()
      await option(page, WIDE[0]).click()
      await expect(line(page)).toBeVisible()
      expect(Math.abs((await where()) - before)).toBeLessThanOrEqual(1)
      await expect(page.getByText("Right.")).toBeVisible()
      expect(Math.abs((await where()) - before)).toBeLessThanOrEqual(1)
    })
})

// D41: the place is held through the keyboard and the answer's end, and only
// for what happens on this page.
test.describe("what moves the held place", () => {
  const area = (page: Page) => page.locator("[data-slot=chat-entries]")
  const at = (page: Page) => area(page).evaluate((el) => el.scrollTop)
  const space = (page: Page) =>
    page
      .locator("[data-slot=chat-space]")
      .evaluate((el) => el.getBoundingClientRect().height)
  const top = async (page: Page) => (await question(page).boundingBox())!.y
  const settle = (page: Page) => page.waitForTimeout(300)

  test.use(phone)

  async function answered(page: Page, then: object[] = [RIGHT]) {
    await begin(page, { options: WIDE, earlier: 10, then })
    await option(page, WIDE[0]).tap()
    await expect(page.getByText("Right.").first()).toBeVisible()
    await expect(sendButton(page)).toBeVisible()
    await settle(page)
    expect(await space(page)).toBeGreaterThan(100)
    return top(page)
  }

  test("the keyboard takes all the space after the answer, then closes @webkit", async ({
    page,
  }) => {
    const before = await answered(page)
    await page.setViewportSize({ width: 320, height: 300 })
    await expect.poll(() => space(page)).toBe(0)
    await expect(learner(page).last()).toBeInViewport()
    await settle(page)
    await page.setViewportSize({ width: 320, height: 640 })
    await settle(page)
    expect(Math.abs((await top(page)) - before)).toBeLessThanOrEqual(1)
  })

  test("a message with no options after that leaves the question there @webkit", async ({
    page,
  }) => {
    const before = await answered(page, [RIGHT, says("Yes.", { wait: 300 })])
    // Each change of what is in the box lays it out anew.
    await box(page).focus()
    await page.keyboard.type("one two")
    await page.keyboard.press("Shift+Enter")
    await page.keyboard.type("three")
    await page.keyboard.press("Shift+Enter")
    await box(page).fill("")
    await settle(page)
    expect(Math.abs((await top(page)) - before)).toBeLessThanOrEqual(1)
    await box(page).fill("And?")
    await sendButton(page).tap()
    await expect(page.getByText("Yes.")).toBeVisible()
    await settle(page)
    expect(Math.abs((await top(page)) - before)).toBeLessThanOrEqual(1)
  })

  test("a scroll not yet heard of is not pulled back", async ({ page }) => {
    await answered(page)
    const from = await at(page)
    // The scroll and a change of the page in one task.
    await page.evaluate(() => {
      document.querySelector("[data-slot=chat-entries]")!.scrollTop -= 100
      const field = document.querySelector("textarea")!
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(field, "x")
      field.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await settle(page)
    expect(await at(page)).toBeCloseTo(from - 100, 0)
  })

  test("a reload has no space", async ({ page }) => {
    await answered(page)
    await page.reload()
    await expect(line(page)).toBeVisible()
    await settle(page)
    expect(await space(page)).toBe(0)
  })

  test("Try again after a failed answer: the question stays @webkit", async ({
    page,
  }) => {
    await begin(page, {
      options: WIDE,
      earlier: 10,
      then: [{ steps: [{ wait: 300 }, { exit: 1 }] }, RIGHT],
    })
    await settle(page)
    const before = await top(page)
    await option(page, WIDE[0]).tap()
    const again = page.getByRole("button", { name: "Try again" })
    await expect(again).toBeVisible()
    await settle(page)
    expect(Math.abs((await top(page)) - before)).toBeLessThanOrEqual(1)
    await again.tap()
    await expect(page.getByText("Right.")).toBeVisible()
    await settle(page)
    expect(Math.abs((await top(page)) - before)).toBeLessThanOrEqual(1)
  })

  for (const scrolled of [true, false])
    test(`another device answers ${scrolled ? "while this one reads earlier messages" : "a chat at its end"} @webkit`, async ({
      page,
      context,
    }) => {
      const { url, id } = await begin(page, { earlier: 10 })
      if (scrolled) await area(page).evaluate((el) => (el.scrollTop -= 500))
      await settle(page)
      const from = await at(page)
      const asked = await top(page)
      const other = await context.newPage()
      await other.goto(`${url}/chat/${id}`)
      await option(other, "A crescent").tap()
      await expect(page.getByText("Right.")).toBeAttached()
      await settle(page)
      if (scrolled) expect(await at(page)).toBe(from)
      else {
        expect(Math.abs((await top(page)) - asked)).toBeLessThanOrEqual(1)
        await expect(learner(page).last()).toBeInViewport({ ratio: 1 })
      }
    })
})

// D41: what the answer writes under an open keyboard stays in sight when it
// closes, and no more than that is given up of the question's place.
test.describe("the keyboard closes on an answer written under it", () => {
  const area = (page: Page) => page.locator("[data-slot=chat-entries]")
  const at = (page: Page) => area(page).evaluate((el) => el.scrollTop)
  const settle = (page: Page) => page.waitForTimeout(300)
  const lines = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => `Line ${from + i}`).join("\n\n")
  const piece = (from: number, n: number) => ({
    tool: "write_page",
    args: { type: "text", text: lines(from, n) },
  })
  const keyboard = async (page: Page, open: boolean) => {
    await page.setViewportSize({ width: 320, height: open ? 400 : 640 })
    await settle(page)
  }
  /** Where the end of the chat, or else the learner's message, would be. */
  const needed = (page: Page) =>
    area(page).evaluate((el) => {
      const under = el.querySelector<HTMLElement>("[data-slot=chat-space]")!
      const mine = [
        ...el.querySelectorAll<HTMLElement>("[data-entry=learner]"),
      ].at(-1)!
      return Math.min(
        el.scrollHeight - under.offsetHeight - el.clientHeight,
        mine.offsetTop
      )
    })

  test.use(phone)

  /** Presses with the keyboard open; returns where the question was held. */
  async function pressed(page: Page, steps: object[]) {
    await begin(page, {
      earlier: 10,
      then: [{ steps: [{ wait: 600 }, ...steps, { wait: 4000 }] }],
    })
    await keyboard(page, true)
    await area(page).evaluate((el) => (el.scrollTop = el.scrollHeight))
    await settle(page)
    const from = await at(page)
    const asked = (await question(page).boundingBox())!.y
    await option(page, "A crescent").tap()
    await expect(line(page)).toBeVisible()
    return { from, asked }
  }

  test("longer than the whole window: the newest stays in sight @webkit", async ({
    page,
  }) => {
    const { from } = await pressed(page, [
      piece(0, 5),
      { wait: 300 },
      piece(5, 5),
      { wait: 300 },
      piece(10, 8),
    ])
    await expect(page.getByText("Line 17")).toBeAttached()
    await settle(page)
    await keyboard(page, false)
    const want = await needed(page)
    expect(want).toBeGreaterThan(from + 40)
    expect(await at(page)).toBeCloseTo(want, 0)
  })

  test("longer than the small window only: the question comes back @webkit", async ({
    page,
  }) => {
    const { from, asked } = await pressed(page, [piece(0, 6)])
    await expect(page.getByText("Line 5")).toBeAttached()
    await settle(page)
    expect(await at(page)).toBeGreaterThan(from + 20)
    await keyboard(page, false)
    expect(await at(page)).toBeCloseTo(from, 0)
    expect(
      Math.abs((await question(page).boundingBox())!.y - asked)
    ).toBeLessThanOrEqual(1)
    await expect(page.getByText("Line 5")).toBeInViewport()
  })

  test("scrolled up meanwhile: nothing moves @webkit", async ({ page }) => {
    await pressed(page, [piece(0, 6), { wait: 1500 }, piece(6, 14)])
    await expect(page.getByText("Line 5")).toBeAttached()
    await settle(page)
    await area(page).evaluate((el) => (el.scrollTop -= 150))
    await settle(page)
    const read = await at(page)
    await expect(page.getByText("Line 19")).toBeAttached()
    await settle(page)
    await keyboard(page, false)
    expect(await at(page)).toBeCloseTo(read, 0)
  })
})

test.describe("while the place is held", () => {
  const area = (page: Page) => page.locator("[data-slot=chat-entries]")
  const at = (page: Page) => area(page).evaluate((el) => el.scrollTop)
  const toEnd = (page: Page) =>
    area(page).evaluate((el) => (el.scrollTop = el.scrollHeight))
  const settle = (page: Page) => page.waitForTimeout(300)
  const piece = (from: number, n: number) => ({
    tool: "write_page",
    args: {
      type: "text",
      text: Array.from({ length: n }, (_, i) => `Line ${from + i}`).join(
        "\n\n"
      ),
    },
  })
  const long = (then: object[]) => [
    { steps: [piece(0, 30), { wait: 2500 }, ...then] },
  ]

  test.use(phone)

  async function writing(page: Page) {
    await begin(page, { earlier: 10, then: long([piece(30, 10)]) })
    await option(page, "A crescent").tap()
    await expect(page.getByText("Line 29")).toBeAttached()
    await settle(page)
  }

  test("a learner who scrolled down to the end is not pulled back @webkit", async ({
    page,
  }) => {
    await writing(page)
    const followed = await at(page)
    await toEnd(page)
    await settle(page)
    const read = await at(page)
    expect(read).toBeGreaterThan(followed + 100)
    await expect(page.getByText("Line 39")).toBeAttached()
    await settle(page)
    expect(await at(page)).toBeCloseTo(read, 0)
  })

  test("nor when the page changes before the scroll is heard of", async ({
    page,
  }) => {
    await writing(page)
    const followed = await at(page)
    // The scroll to the end and a change of the page in one task.
    const read = await page.evaluate(() => {
      const el = document.querySelector("[data-slot=chat-entries]")!
      el.scrollTop = el.scrollHeight
      const read = el.scrollTop
      const field = document.querySelector("textarea")!
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(field, "x")
      field.dispatchEvent(new Event("input", { bubbles: true }))
      return read
    })
    expect(read).toBeGreaterThan(followed + 100)
    await expect(page.getByText("Line 39")).toBeAttached()
    await settle(page)
    expect(await at(page)).toBeCloseTo(read, 0)
  })

  test("earlier messages loaded while the answer is written: the page stays", async ({
    page,
  }) => {
    await begin(page, {
      earlier: 200,
      then: [{ steps: [piece(0, 30), { wait: 6000 }, piece(30, 10)] }],
    })
    await option(page, "A crescent").tap()
    await expect(page.getByText("Line 29")).toBeAttached()
    await settle(page)
    const entries = area(page).locator("[data-entry]")
    const held = await entries.count()
    // To the top, and the message that is there before earlier ones come.
    const top = await area(page).evaluate((el) => {
      el.scrollTop = 0
      return el.querySelector("[data-entry=learner]")!.textContent!
    })
    await expect.poll(() => entries.count()).toBeGreaterThan(held)
    await settle(page)
    const first = page.getByText(top, { exact: true })
    await expect(first).toBeInViewport()
    const place = () => first.evaluate((el) => el.getBoundingClientRect().top)
    const before = await place()
    // More is still to come.
    await expect(page.getByText("Line 39")).toHaveCount(0)
    await expect(page.getByText("Line 39")).toBeAttached({ timeout: 10000 })
    await settle(page)
    expect(Math.abs((await place()) - before)).toBeLessThanOrEqual(1)
  })

  test("nor one who pressed Latest messages", async ({ page }) => {
    await writing(page)
    await area(page).evaluate((el) => (el.scrollTop -= 100))
    await settle(page)
    await page.getByRole("button", { name: "Latest messages" }).tap()
    await settle(page)
    const read = await at(page)
    await expect(page.getByText("Line 39")).toBeAttached()
    await settle(page)
    expect(await at(page)).toBeGreaterThanOrEqual(read - 1)
  })

  test("after a long answer, a keyboard that opens keeps the end in sight @webkit", async ({
    page,
  }) => {
    await begin(page, {
      earlier: 10,
      then: [{ steps: [{ wait: 300 }, piece(0, 30)] }],
    })
    await option(page, "A crescent").tap()
    await expect(page.getByText("Line 29")).toBeAttached()
    await expect(sendButton(page)).toBeVisible()
    await settle(page)
    await toEnd(page)
    await settle(page)
    await page.setViewportSize({ width: 320, height: 400 })
    await settle(page)
    await expect(page.getByText("Line 29")).toBeInViewport()
  })

  test("opening the folded line takes from the space", async ({ page }) => {
    await begin(page, { options: WIDE, earlier: 10 })
    await option(page, WIDE[0]).tap()
    await expect(page.getByText("Right.")).toBeVisible()
    await expect(sendButton(page)).toBeVisible()
    const space = () =>
      page
        .locator("[data-slot=chat-space]")
        .evaluate((el) => el.getBoundingClientRect().height)
    await settle(page)
    const whole = await space()
    await line(page).tap()
    await expect.poll(space).toBeLessThan(Math.max(1, whole - 100))
  })
})
