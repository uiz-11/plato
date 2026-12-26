import { connect, createServer, type Server, type Socket } from "node:net"
import type { AddressInfo } from "node:net"

import { expect, test, type Page } from "@playwright/test"

import { read } from "../lib/teacher/pictures"
import { png } from "../test/pictures"
import { locked } from "./auth"
import { AUTH, chatServer, newChat, post } from "./v3-harness"

// v3 T006, the page's half (D95 to D99): the built server, the scripted
// teacher, and pictures a browser really draws.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const box = (page: Page) => page.getByRole("textbox", { name: "Your message" })
const sendButton = (page: Page) => page.getByRole("button", { name: "Send" })
const inBox = (page: Page) => page.locator("[data-slot=chat-box-pictures] img")
const sent = (page: Page) => page.locator("[data-slot=chat-picture]")
const learner = (page: Page) => page.locator("[data-entry=learner]")
const refused = (page: Page) => page.locator("[data-slot=chat-refused]")
const lost = (page: Page) => page.getByText(/^Can’t reach Plato/)
const removeButtons = (page: Page) =>
  page.getByRole("button", { name: "Remove picture" })

const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})
const answers = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ steps: [write(`Answer ${i + 1}`)] }))

interface File {
  name: string
  mimeType: string
  buffer: Buffer
}
const pngFile = (width: number, height: number, name = "a.png"): File => ({
  name,
  mimeType: "image/png",
  buffer: png(width, height),
})

/** A picture drawn by the browser: noise, so its size in bytes is real. */
async function drawn(
  page: Page,
  width: number,
  height: number,
  { type = "image/jpeg", quality = 0.9, noise = 60, red = false } = {}
): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ([width, height, type, quality, noise, red]) => {
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const c = canvas.getContext("2d")!
      c.fillStyle = "#8899aa"
      c.fillRect(0, 0, width, height)
      if (noise) {
        const d = c.getImageData(0, 0, width, height)
        for (let i = 0; i < d.data.length; i++)
          if (i % 4 !== 3) d.data[i] += (Math.random() - 0.5) * noise
        c.putImageData(d, 0, 0)
      }
      // Its left half, to see a picture turned.
      if (red) {
        c.fillStyle = "#f00"
        c.fillRect(0, 0, width / 2, height)
      }
      const blob = await new Promise<Blob>((r) =>
        canvas.toBlob((b) => r(b!), type, quality)
      )
      const url = await new Promise<string>((r) => {
        const reader = new FileReader()
        reader.onload = () => r(reader.result as string)
        reader.readAsDataURL(blob)
      })
      return url.slice(url.indexOf(",") + 1)
    },
    [width, height, type, quality, noise, red] as const
  )
  return Buffer.from(b64, "base64")
}

/** Says in the file that the camera was held on its side, and where. */
function turned(photo: Buffer): Buffer {
  const tiff = Buffer.from(
    "4d4d002a00000008" + "0001" + "011200030000000100060000" + "00000000",
    "hex"
  )
  const data = Buffer.concat([
    Buffer.from("Exif\0\0"),
    tiff,
    Buffer.from("PLANTED-PLACE"),
  ])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([photo.subarray(0, 2), head, data, photo.subarray(2)])
}

async function choose(page: Page, files: File | File[]) {
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Add pictures" }).click()
  await (await chooser).setFiles(files)
}

/** Pastes `parts` into the box, as a real paste's clipboard holds them. */
const paste = (
  page: Page,
  parts: { type: string; text?: string; file?: string; name?: string }[]
) =>
  box(page).evaluate((el, parts) => {
    const data = new DataTransfer()
    for (const p of parts)
      if (p.file !== undefined)
        data.items.add(
          new File(
            [Uint8Array.from(atob(p.file), (c) => c.charCodeAt(0))],
            p.name ?? "image.png",
            { type: p.type }
          )
        )
      else data.setData(p.type, p.text!)
    return el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      })
    )
  }, parts)

/** The pictures the teacher was given at its `n`th start. */
const givenTo = (n: number) =>
  server.world
    .starts()
    [n].message.message.content.filter((b) => b.type === "image")
    .map((b) => {
      const data = Buffer.from(
        (b as unknown as { source: { data: string } }).source.data,
        "base64"
      )
      return { data, ...read(data)! }
    })
const wordsTo = (n: number) =>
  server.world
    .starts()
    [n].message.message.content.filter((b) => b.type === "text")
    .map((b) => b.text)

async function open(page: Page, at?: (url: string) => Promise<string>) {
  const { url } = await server.start()
  const id = await newChat(url, "page-subject-1")
  const from = at ? await at(url) : url
  await page.goto(`${from}/chat/${id}`)
  return { url, id, from }
}

const idle = (page: Page, n: number) =>
  expect(page.getByText(`Answer ${n}`, { exact: true })).toBeVisible({
    timeout: 20_000,
  })

test("a picture is seen before it is sent, can be removed, and goes with or without words @phone @webkit", async ({
  page,
}) => {
  server.world.script(answers(2))
  await open(page)
  await expect(sendButton(page)).toBeDisabled()
  await choose(page, [pngFile(200, 100), pngFile(100, 200, "b.png")])
  await expect(inBox(page)).toHaveCount(2)
  await expect(sendButton(page)).toBeEnabled()
  // Emptied, so that the same file can be chosen again.
  await expect(page.locator("[data-slot=chat-files]")).toHaveValue("")
  await removeButtons(page).first().click()
  await expect(inBox(page)).toHaveCount(1)
  await box(page).fill("What is this?")
  await sendButton(page).click()
  await idle(page, 1)
  await expect(inBox(page)).toHaveCount(0)
  await expect(box(page)).toHaveValue("")
  await expect(sent(page)).toHaveCount(1)
  // The one that stayed is the second.
  expect(givenTo(0).map((p) => [p.width, p.height])).toEqual([[100, 200]])
  expect(wordsTo(0)).toContain("What is this?")

  await paste(page, [
    { type: "image/png", file: png(60, 40).toString("base64") },
  ])
  await expect(inBox(page)).toHaveCount(1)
  await sendButton(page).click()
  await idle(page, 2)
  expect(givenTo(1).map((p) => [p.width, p.height])).toEqual([[60, 40]])
  await expect(learner(page).nth(1).locator("[lang]")).toHaveCount(0)
})

test("Send waits while a picture is being added", async ({ page }) => {
  // The browser draws no picture until the test lets it.
  await page.addInitScript(() => {
    const real = HTMLImageElement.prototype.decode
    const held = new Promise<void>((ok) => {
      ;(window as unknown as { draw: () => void }).draw = ok
    })
    HTMLImageElement.prototype.decode = async function () {
      await held
      return real.call(this)
    }
  })
  await open(page)
  await box(page).fill("look")
  await expect(sendButton(page)).toBeEnabled()
  await choose(page, pngFile(10, 20))
  await expect(sendButton(page)).toBeDisabled()
  await page.evaluate(() => (window as unknown as { draw: () => void }).draw())
  await expect(inBox(page)).toHaveCount(1)
  await expect(sendButton(page)).toBeEnabled()
})

test("a cross that removes a picture leaves the focus on the next, then on +", async ({
  page,
}) => {
  await open(page)
  await choose(
    page,
    [10, 20, 30].map((w) => pngFile(w, 20))
  )
  await expect(inBox(page)).toHaveCount(3)
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement!
      const crosses = [...document.querySelectorAll("[data-slot=chat-remove]")]
      const at = crosses.indexOf(el)
      return at < 0 ? el.getAttribute("aria-label") : `cross ${at}`
    })
  await removeButtons(page).nth(1).focus()
  await page.keyboard.press("Enter")
  await expect(inBox(page)).toHaveCount(2)
  // The one that came after it.
  expect(await focused()).toBe("cross 1")
  await page.keyboard.press("Enter")
  await expect(inBox(page)).toHaveCount(1)
  expect(await focused()).toBe("cross 0")
  await page.keyboard.press("Enter")
  await expect(inBox(page)).toHaveCount(0)
  expect(await focused()).toBe("Add pictures")
})

test("copied words that carry a picture of themselves are pasted as words, and a copied file as a picture @webkit", async ({
  page,
}) => {
  await open(page)
  const file = png(60, 40).toString("base64")
  // True: the browser goes on and pastes the words itself.
  expect(
    await paste(page, [
      { type: "text/plain", text: "a\tb" },
      { type: "text/html", text: "<table><td>a</td><td>b</td></table>" },
      { type: "image/png", file },
    ])
  ).toBe(true)
  expect(await paste(page, [{ type: "text/plain", text: "words" }])).toBe(true)
  await page.waitForTimeout(500)
  await expect(inBox(page)).toHaveCount(0)
  expect(
    await paste(page, [
      { type: "text/plain", text: "shot.png" },
      { type: "image/png", file },
    ])
  ).toBe(false)
  await expect(inBox(page)).toHaveCount(1)
  // A picture copied from a page can bring its address too.
  expect(
    await paste(page, [
      { type: "text/plain", text: "https://example.com/a.png" },
      {
        type: "text/html",
        text: '<meta><img src="https://example.com/a.png">',
      },
      { type: "image/png", file },
    ])
  ).toBe(false)
  await expect(inBox(page)).toHaveCount(2)
  await expect(box(page)).toHaveValue("")
})

test("large and wide pictures arrive small enough, the right way up, and with nothing of the file @webkit", async ({
  page,
}) => {
  server.world.script(answers(2))
  await open(page)
  const photo = turned(await drawn(page, 4032, 3024, { red: true }))
  const shot = await drawn(page, 2000, 2000, { type: "image/png", noise: 255 })
  expect(shot.length).toBeGreaterThan(5 * 1024 * 1024)
  await choose(page, [
    { name: "photo.jpg", mimeType: "image/jpeg", buffer: photo },
    { name: "shot.png", mimeType: "image/png", buffer: shot },
    pngFile(3000, 300),
    pngFile(5000, 1000),
  ])
  await expect(inBox(page)).toHaveCount(4, { timeout: 20_000 })
  await expect(sendButton(page)).toBeEnabled()
  await expect(refused(page)).toHaveCount(0)
  await sendButton(page).click()
  await idle(page, 1)
  const given = givenTo(0)
  // Turned: what was its left half is now its top.
  expect([given[0].width, given[0].height]).toEqual([1500, 2000])
  expect([given[2].width, given[2].height]).toEqual([2000, 200])
  expect([given[3].width, given[3].height]).toEqual([2000, 400])
  for (const p of given) {
    expect(p.data.length).toBeLessThanOrEqual(1024 * 1024)
    expect(Math.max(p.width, p.height)).toBeLessThanOrEqual(2000)
    expect(p.data.includes("PLANTED-PLACE")).toBe(false)
  }
  // Noise is larger than any real screenshot: it lost size, and kept its shape.
  expect(given[1].type).toBe("image/jpeg")
  expect(given[1].width).toBe(given[1].height)
  expect(given[1].width).toBeLessThan(2000)
  const colours = await page.evaluate(async (b64) => {
    const image = new Image()
    image.src = `data:image/jpeg;base64,${b64}`
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = image.width
    canvas.height = image.height
    const c = canvas.getContext("2d")!
    c.drawImage(image, 0, 0)
    return [500, 1500].map((y) => c.getImageData(1200, y, 1, 1).data[0] > 220)
  }, given[0].data.toString("base64"))
  expect(colours).toEqual([true, false])
})

test("see-through parts of a picture are white, and a small one is not made larger", async ({
  page,
}) => {
  server.world.script(answers(1))
  await open(page)
  const clear = await page.evaluate(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 50
    canvas.height = 20
    return canvas.toDataURL("image/png").split(",")[1]
  })
  await choose(page, {
    name: "clear.png",
    mimeType: "image/png",
    buffer: Buffer.from(clear, "base64"),
  })
  await expect(inBox(page)).toHaveCount(1)
  await sendButton(page).click()
  await idle(page, 1)
  const [given] = givenTo(0)
  expect([given.type, given.width, given.height]).toEqual(["image/png", 50, 20])
  expect(
    await page.evaluate(async (b64) => {
      const image = new Image()
      image.src = `data:image/png;base64,${b64}`
      await image.decode()
      const c = document.createElement("canvas").getContext("2d")!
      c.drawImage(image, 0, 0)
      return [...c.getImageData(5, 5, 1, 1).data]
    }, given.data.toString("base64"))
  ).toEqual([255, 255, 255, 255])
})

/**
 * The time in the page from the files' arrival to four pictures in the box and
 * Send on. Playwright's own hand-over of the files is not in it.
 */
async function readyAfter(page: Page, buffer: Buffer) {
  await page.evaluate(() => {
    const at = window as unknown as { ready?: number }
    delete at.ready
    addEventListener(
      "change",
      () => {
        const from = performance.now()
        const look = () => {
          const box = document.querySelector("[data-slot=chat-box-pictures]")
          const send = document.querySelector('button[aria-label="Send"]')
          if (
            box?.querySelectorAll("img").length === 4 &&
            !(send as HTMLButtonElement).disabled
          )
            at.ready = performance.now() - from
          else setTimeout(look, 20)
        }
        setTimeout(look, 20)
      },
      { capture: true, once: true }
    )
  })
  await page.locator("[data-slot=chat-files]").setInputFiles(
    [1, 2, 3, 4].map((n) => ({
      name: `${n}.png`,
      mimeType: "image/png",
      buffer,
    }))
  )
  const ready = () =>
    page.evaluate(() => (window as unknown as { ready?: number }).ready)
  await expect.poll(ready, { timeout: 30_000 }).toBeDefined()
  return (await ready())!
}

test("four pictures are ready soon, also while the page is busy", async ({
  page,
}) => {
  await open(page)
  const buffer = await drawn(page, 1179, 2556, { type: "image/png" })
  const idle = await readyAfter(page, buffer)
  for (let n = 3; n >= 0; n--) {
    await removeButtons(page).first().click()
    await expect(inBox(page)).toHaveCount(n)
  }
  // A page that draws without a pause, as an animation can.
  await page.evaluate(() => {
    const spin = () => {
      const from = performance.now()
      while (performance.now() - from < 14);
      requestAnimationFrame(spin)
    }
    spin()
  })
  const busy = await readyAfter(page, buffer)
  // Against the same machine with nothing to do, so a slow one passes. With
  // `toBlob`, which waits for the page to be idle, busy is 6 times idle.
  expect(busy, `idle ${idle}`).toBeLessThan(idle * 2.5)
})

const TEXT: File = {
  name: "notes.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("words"),
}
const BROKEN: File = {
  name: "broken.png",
  mimeType: "image/png",
  buffer: png(300, 300).subarray(0, 40),
}
const LONG = pngFile(1179, 10_000, "long.png")
const NOT = "Only pictures can be sent."
const UNREAD = "Can’t read this picture. Choose another."
const TOO_LONG = "Picture too long. Send it in parts."
const MANY = "You can send up to 4 pictures at a time."

test("each picture that cannot be sent is refused with its reason, and the rest stays", async ({
  page,
}) => {
  server.world.script(answers(1))
  await open(page)
  await box(page).fill("my words")
  await choose(page, pngFile(200, 100))
  await expect(inBox(page)).toHaveCount(1)
  for (const [file, reason] of [
    [TEXT, NOT],
    [BROKEN, UNREAD],
    [LONG, TOO_LONG],
  ] as const) {
    await choose(page, file)
    await expect(refused(page)).toHaveText(reason)
    await expect(inBox(page)).toHaveCount(1)
    await expect(box(page)).toHaveValue("my words")
    // It goes at the next change to the box.
    await box(page).press("End")
    await expect(refused(page)).toHaveText(reason)
    await box(page).pressSequentially("!")
    await expect(refused(page)).toHaveCount(0)
    await box(page).press("Backspace")
  }
  // 4 times as high as wide is not too long; nor is a wide one.
  await choose(page, [pngFile(1100, 4400), pngFile(900, 4000)])
  await expect(inBox(page)).toHaveCount(3, { timeout: 15_000 })
  await expect(refused(page)).toHaveCount(0)
  await choose(page, [pngFile(20, 20), pngFile(30, 30), pngFile(40, 40)])
  await expect(refused(page)).toHaveText(MANY)
  await expect(inBox(page)).toHaveCount(4)
  await removeButtons(page).last().click()
  await expect(refused(page)).toHaveCount(0)
  await expect(inBox(page)).toHaveCount(3)
  // Sending changes the box too.
  await choose(page, TEXT)
  await expect(refused(page)).toHaveText(NOT)
  await sendButton(page).click()
  await expect(refused(page)).toHaveCount(0)
  await idle(page, 1)
  expect(givenTo(0)).toHaveLength(3)
})

test("of several reasons the first shows, also for a picture after the 4th", async ({
  page,
}) => {
  await open(page)
  const four = [1, 2, 3, 4].map((n) => pngFile(n * 10, 20))
  for (const [more, reason] of [
    [[pngFile(5, 5), LONG, BROKEN, TEXT], NOT],
    [[pngFile(5, 5), LONG, BROKEN], UNREAD],
    [[pngFile(5, 5), LONG], TOO_LONG],
    [[pngFile(5, 5)], MANY],
  ] as const) {
    await choose(page, [...four, ...more])
    await expect(refused(page)).toHaveText(reason)
    await expect(inBox(page)).toHaveCount(4)
    for (let left = 4; left > 0; left--) {
      await removeButtons(page).first().click()
      await expect(inBox(page)).toHaveCount(left - 1)
    }
  }
})

test("pictures not sent are still there, in order, after the page is closed @webkit", async ({
  page,
  context,
}) => {
  server.world.script(answers(1))
  const { url, id } = await open(page)
  await box(page).fill("later")
  await choose(page, [pngFile(10, 20), pngFile(30, 20)])
  await expect(inBox(page)).toHaveCount(2)
  await choose(page, pngFile(50, 20))
  await expect(inBox(page)).toHaveCount(3)
  await removeButtons(page).nth(1).click()
  await expect(inBox(page)).toHaveCount(2)
  await expect.poll(() => keptFor(page)).toHaveLength(2)
  await page.close()

  const again = await context.newPage()
  await again.goto(`${url}/chat/${id}`)
  await expect(inBox(again)).toHaveCount(2)
  await choose(again, pngFile(70, 20))
  await expect(inBox(again)).toHaveCount(3)
  await expect.poll(() => keptFor(again)).toHaveLength(3)
  await again.reload()
  await expect(inBox(again)).toHaveCount(3)
  await sendButton(again).click()
  await idle(again, 1)
  expect(givenTo(0).map((p) => p.width)).toEqual([10, 50, 70])
  // Sent: nothing is left on the device.
  await expect.poll(() => keptFor(again)).toEqual([])
  await again.reload()
  await expect(sent(again)).toHaveCount(3)
  await expect(inBox(again)).toHaveCount(0)
})

for (const how of ["refuses", "never answers"] as const)
  test(`a browser whose storage ${how} keeps nothing and still sends the pictures of the open page`, async ({
    page,
  }) => {
    server.world.script(answers(1))
    await page.addInitScript((how) => {
      IDBFactory.prototype.open = () => {
        if (how === "refuses") throw new DOMException("no", "SecurityError")
        return {} as IDBOpenDBRequest
      }
    }, how)
    await open(page)
    await choose(page, pngFile(10, 20))
    await expect(inBox(page)).toHaveCount(1, { timeout: 15_000 })
    // The page is shown again: it still has what it was given.
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange"))
    )
    await choose(page, pngFile(30, 20))
    await expect(inBox(page)).toHaveCount(2, { timeout: 15_000 })
    await sendButton(page).click()
    await idle(page, 1)
    expect(givenTo(0).map((p) => p.width)).toEqual([10, 30])
    await expect(inBox(page)).toHaveCount(0)
  })

test("storage that never answers is waited for once, not for each picture", async ({
  page,
}) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest
  })
  await open(page)
  // One wait of 3 s. One for each picture would make it 15.
  await choose(
    page,
    [10, 20, 30, 40].map((w) => pngFile(w, 20))
  )
  await expect(inBox(page)).toHaveCount(4, { timeout: 6_000 })
  await expect(sendButton(page)).toBeEnabled()
})

test("storage that answers late keeps what is added after", async ({
  page,
}) => {
  // The first open is answered after 4 s, the others at once.
  await page.addInitScript(() => {
    const real = IDBFactory.prototype.open
    let first = true
    IDBFactory.prototype.open = function (name, version) {
      const asked = real.call(this, name, version)
      const late = first ? 4_000 : 0
      first = false
      const seen = {} as IDBOpenDBRequest
      const give = () =>
        Object.defineProperty(seen, "result", {
          value: asked.result,
          configurable: true,
        })
      asked.onupgradeneeded = (e) => {
        give()
        seen.onupgradeneeded?.(e)
      }
      asked.onsuccess = (e) =>
        setTimeout(() => {
          give()
          seen.onsuccess?.(e)
        }, late)
      return seen
    }
  })
  await open(page)
  await page.waitForTimeout(5_000)
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  await expect.poll(() => keptFor(page)).toHaveLength(1)
})

/** The chats this device keeps pictures for. */
const keptFor = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((ok) => {
        const asked = indexedDB.open("plato.pictures", 1)
        asked.onsuccess = () => {
          const all = asked.result
            .transaction("unsent")
            .objectStore("unsent")
            .getAll()
          all.onsuccess = () => {
            asked.result.close()
            ok(all.result.map((r) => r.chatId))
          }
        }
      })
  )

for (const way of ["shown again", "loaded"] as const)
  test(`the pictures of a subject deleted elsewhere go when Plato is ${way}, and no other's`, async ({
    page,
  }) => {
    const { url, id } = await open(page)
    // Pictures alone: no text says that this chat has something unsent.
    await choose(page, pngFile(10, 20))
    await expect(inBox(page)).toHaveCount(1)
    const other = await newChat(url, "page-subject-2")
    await page.goto(`${url}/chat/${other}`)
    await choose(page, pngFile(30, 20))
    await expect(inBox(page)).toHaveCount(1)
    await expect.poll(() => keptFor(page)).toHaveLength(2)
    expect(
      (await post(`${url}/api/subjects/page-subject-1/delete`, {})).status
    ).toBe(200)
    expect((await keptFor(page)).sort()).toEqual([id, other].sort())
    if (way === "loaded") await page.reload()
    else
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange"))
      )
    await expect.poll(() => keptFor(page), { timeout: 5_000 }).toEqual([other])
    await expect(inBox(page)).toHaveCount(1)
  })

test("a chat deleted elsewhere and loaded again keeps no picture", async ({
  page,
}) => {
  const { url, id } = await open(page)
  await choose(page, pngFile(10, 20))
  await expect.poll(() => keptFor(page)).toHaveLength(1)
  // Away from it, so that no open page is there to notice.
  await page.goto("about:blank")
  expect(
    (await post(`${url}/api/subjects/page-subject-1/delete`, {})).status
  ).toBe(200)
  await page.goto(`${url}/chat/${id}`)
  await expect.poll(() => keptFor(page), { timeout: 5_000 }).toEqual([])
})

test("Subjects says Picture for a last message of pictures alone", async ({
  page,
}) => {
  // No answer yet: the learner's message stays the last one.
  server.world.script([{ steps: [{ wait: 30_000 }] }])
  const { url } = await open(page)
  await choose(page, pngFile(10, 20))
  await sendButton(page).click()
  await expect(sent(page)).toHaveCount(1)
  await page.goto(`${url}/`)
  await expect(page.getByText("You: Picture", { exact: true })).toBeVisible()
})

test("a subject deleted while its page is open leaves no picture on the device", async ({
  page,
}) => {
  const { url } = await open(page)
  await choose(page, pngFile(10, 20))
  await expect.poll(() => keptFor(page)).toHaveLength(1)
  await post(`${url}/api/subjects/page-subject-1/delete`, {})
  await page.waitForURL(`${url}/`)
  await page.goto(`${url}/unlock`)
  await expect.poll(() => keptFor(page), { timeout: 5_000 }).toEqual([])
})

// --- A slow and a broken line ------------------------------------------------

let lines: { server: Server; sockets: Set<Socket> }[] = []
test.afterEach(() => {
  for (const l of lines) {
    for (const s of l.sockets) s.destroy()
    l.server.close()
  }
  lines = []
})

/** A line to Plato that carries `rate` bytes a second up, and can lose its answers. */
async function lineTo(url: string) {
  const line = { rate: Infinity, swallow: false, hold: 0, up: 0, url: "" }
  const sockets = new Set<Socket>()
  const s = createServer((from) => {
    const to = connect(Number(new URL(url).port), "127.0.0.1")
    let dead = false
    for (const one of [from, to]) {
      sockets.add(one)
      one.on("error", () => {})
    }
    from.on("close", () => to.destroy())
    // After what is still held: Node closes an idle connection after 6 s.
    to.on("close", () => setTimeout(() => from.destroy(), line.hold))
    from.on("data", (d: Buffer) => {
      line.up += d.length
      if (line.rate === Infinity) return void to.write(d)
      from.pause()
      const next = () => {
        if (line.rate === 0) return void setTimeout(next, 50)
        to.write(d)
        setTimeout(() => from.resume(), (d.length / line.rate) * 1000)
      }
      next()
    })
    to.on("data", (d) => {
      dead ||= line.swallow
      if (dead) return
      if (line.hold) setTimeout(() => from.write(d), line.hold)
      else from.write(d)
    })
  })
  lines.push({ server: s, sockets })
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r))
  line.url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  return line
}

test("4 pictures of 1 MB at 5 Mbit/s arrive, with no line about the connection @webkit", async ({
  page,
}) => {
  test.setTimeout(90_000)
  server.world.script(answers(1))
  let line!: Awaited<ReturnType<typeof lineTo>>
  await open(page, async (url) => (line = await lineTo(url)).url)
  const buffer = await drawn(page, 1900, 1500, { noise: 255, quality: 1 })
  await choose(
    page,
    [1, 2, 3, 4].map((n) => ({
      name: `${n}.jpg`,
      mimeType: "image/jpeg",
      buffer,
    }))
  )
  await expect(inBox(page)).toHaveCount(4, { timeout: 40_000 })
  await expect(sendButton(page)).toBeEnabled()
  await page.evaluate(() => {
    const w = window as unknown as { lost: number }
    w.lost = 0
    new MutationObserver(() => {
      if (document.body.innerText.includes("Can’t reach")) w.lost++
    }).observe(document.body, { subtree: true, childList: true })
  })
  line.up = 0
  line.rate = 5_000_000 / 8
  const from = Date.now()
  await sendButton(page).click()
  await expect(learner(page)).toHaveCount(1, { timeout: 40_000 })
  const took = Date.now() - from
  test.info().annotations.push({ type: "upload", description: `${took} ms` })
  // The premise: it took longer than an answer may.
  expect(line.up).toBeGreaterThan(3.5 * 1024 * 1024)
  expect(took).toBeGreaterThan(5_500)
  expect(
    await page.evaluate(() => (window as unknown as { lost: number }).lost)
  ).toBe(0)
  await idle(page, 1)
  expect(givenTo(0)).toHaveLength(4)
})

test("an upload that stops moving shows the line after 5 s, and the picture stays", async ({
  page,
}) => {
  test.setTimeout(60_000)
  let line!: Awaited<ReturnType<typeof lineTo>>
  await open(page, async (url) => (line = await lineTo(url)).url)
  await box(page).fill("look")
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  line.rate = 0
  const from = Date.now()
  await sendButton(page).click()
  await expect(lost(page)).toBeVisible({ timeout: 9_000 })
  expect(Date.now() - from).toBeGreaterThan(4_000)
  await expect(inBox(page)).toHaveCount(1)
  await expect(box(page)).toHaveValue("look")
})

test("an upload that never begins to move shows the line after 5 s", async ({
  page,
}) => {
  test.setTimeout(60_000)
  await open(page)
  // Held before anything leaves: the upload reports nothing at all.
  await page.route("**/say", () => {})
  await box(page).fill("look")
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  // The page's own clock, from the press to the line.
  await page.evaluate(() => {
    const seen = window as unknown as { pressed: number; lined: number }
    addEventListener("click", () => (seen.pressed = performance.now()), true)
    new MutationObserver(() => {
      if (document.body.innerText.includes("Can’t reach Plato"))
        seen.lined ||= performance.now()
    }).observe(document.body, { subtree: true, childList: true })
  })
  await sendButton(page).click()
  await expect(lost(page)).toBeVisible({ timeout: 12_000 })
  const waited = await page.evaluate(() => {
    const seen = window as unknown as { pressed: number; lined: number }
    return seen.lined - seen.pressed
  })
  expect(waited).toBeGreaterThan(4_500)
  await expect(inBox(page)).toHaveCount(1)
})

for (const run of [1, 2, 3, 4, 5]) test(`probe ${run}: when the upload is done and when the line shows`, async ({
  page,
}) => {
  test.setTimeout(90_000)
  let line!: Awaited<ReturnType<typeof lineTo>>
  await open(page, async (url) => (line = await lineTo(url)).url)
  const buffer = await drawn(page, 1900, 1500, { noise: 255, quality: 1 })
  await choose(page, [
    { name: "1.jpg", mimeType: "image/jpeg", buffer },
    { name: "2.jpg", mimeType: "image/jpeg", buffer },
    { name: "3.jpg", mimeType: "image/jpeg", buffer },
    { name: "4.jpg", mimeType: "image/jpeg", buffer },
  ])
  await expect(inBox(page)).toHaveCount(4, { timeout: 40_000 })
  await expect(sendButton(page)).toBeEnabled()
  line.up = 0
  line.rate = 1_000_000 / 8
  await page.evaluate(() => {
    const seen = { sendAt: 0, movedAt: 0, loaded: 0, total: 0, doneAt: 0, abortedAt: 0, linedAt: 0 }
    Object.assign(window, { seen })
    const send = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send = function (body) {
      seen.sendAt = performance.now()
      this.upload.addEventListener("progress", (e) => {
        seen.movedAt = performance.now()
        seen.loaded = e.loaded
        seen.total = e.total
      })
      this.upload.addEventListener("load", () => (seen.doneAt = performance.now()))
      this.addEventListener("abort", () => (seen.abortedAt = performance.now()))
      send.call(this, body)
    }
    new MutationObserver(() => {
      if (document.body.innerText.includes("Can’t reach Plato"))
        seen.linedAt ||= performance.now()
    }).observe(document.body, { subtree: true, childList: true })
  })
  await sendButton(page).click()
  // Slow, and longer than the 5 s: it still moves.
  await page.waitForTimeout(7_000)
  await expect(lost(page)).toHaveCount(0)
  expect(line.up).toBeLessThan(2 * 1024 * 1024)
  const stoppedAt = await page.evaluate(() => performance.now())
  const relayed = line.up
  line.rate = 0
  const from = Date.now()
  await expect(lost(page)).toBeVisible({ timeout: 40_000 }).catch(() => {})
  const seen = await page.evaluate(
    () => (window as unknown as { seen: Record<string, number> }).seen
  )
  const ms = (at: number) => (at ? Math.round(at - seen.sendAt) : null)
  console.log(
    "PROBE",
    JSON.stringify({
      total: seen.total,
      loaded: seen.loaded,
      relayedWhenStopped: relayed,
      stoppedMs: ms(stoppedAt),
      lastProgressMs: ms(seen.movedAt),
      uploadDoneMs: ms(seen.doneAt),
      abortedMs: ms(seen.abortedAt),
      lineMs: ms(seen.linedAt),
    })
  )
  expect(Date.now() - from).toBeGreaterThan(3_000)
  await expect(inBox(page)).toHaveCount(4)
})

test("an answer may take longer after a large message than after a small one", async ({
  page,
}) => {
  test.setTimeout(90_000)
  server.world.script(answers(2))
  let line!: Awaited<ReturnType<typeof lineTo>>
  await open(page, async (url) => (line = await lineTo(url)).url)
  const buffer = await drawn(page, 1900, 1500, { noise: 255, quality: 1 })
  await choose(
    page,
    [1, 2, 3, 4].map((n) => ({
      name: `${n}.jpg`,
      mimeType: "image/jpeg",
      buffer,
    }))
  )
  await expect(inBox(page)).toHaveCount(4, { timeout: 40_000 })
  await expect(sendButton(page)).toBeEnabled()
  await page.evaluate(() => {
    const w = window as unknown as { lost: number }
    w.lost = 0
    new MutationObserver(() => {
      if (document.body.innerText.includes("Can’t reach")) w.lost++
    }).observe(document.body, { subtree: true, childList: true })
  })
  const seen = () =>
    page.evaluate(() => (window as unknown as { lost: number }).lost)
  // What comes back is held: the system may have all of it still to send.
  line.hold = 8_000
  line.up = 0
  const answered = page.waitForResponse(/\/say$/, { timeout: 20_000 })
  await sendButton(page).click()
  expect((await answered).status()).toBe(200)
  await expect(learner(page)).toHaveCount(1, { timeout: 20_000 })
  await expect(inBox(page)).toHaveCount(0)
  expect(line.up).toBeGreaterThan(3.5 * 1024 * 1024)
  expect(await seen()).toBe(0)
  line.hold = 0
  await idle(page, 1)
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  line.hold = 8_000
  const from = Date.now()
  await sendButton(page).click()
  await expect(lost(page)).toBeVisible({ timeout: 7_500 })
  expect(Date.now() - from).toBeGreaterThan(4_500)
})

test("a message with a picture that fails counts as one without", async ({
  page,
}) => {
  const { url, id } = await open(page)
  await box(page).fill("look")
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  for (const status of [0, 502]) {
    await page.route("**/say", (route) =>
      status ? route.fulfill({ status }) : route.abort()
    )
    await sendButton(page).click()
    await expect(lost(page)).toBeVisible({ timeout: 2_000 })
    await expect(inBox(page)).toHaveCount(1)
    await expect(lost(page)).toHaveCount(0, { timeout: 10_000 })
    await page.unroute("**/say")
  }
  // The passcode has run out; both are still there after.
  await page.route("**/say", (route) => route.fulfill({ status: 401 }))
  // The test's own key opens Plato, so /unlock leads straight back.
  const asks = page.waitForRequest(/\/unlock\?next=/)
  await sendButton(page).click()
  await asks
  await page.unroute("**/say")
  await page.goto(`${url}/chat/${id}`)
  await expect(inBox(page)).toHaveCount(1)
  await expect(box(page)).toHaveValue("look")
  // Deleted elsewhere, and this answer is the first to say so.
  await page.route("**/say", (route) =>
    route.fulfill({ status: 404, json: { error: "No such chat" } })
  )
  await sendButton(page).click()
  await page.waitForURL(`${url}/`)
})

test("a lost answer: the same message is there once, and the box is emptied", async ({
  page,
}) => {
  test.setTimeout(60_000)
  server.world.script(answers(1))
  let line!: Awaited<ReturnType<typeof lineTo>>
  await open(page, async (url) => (line = await lineTo(url)).url)
  await box(page).fill("look")
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  line.swallow = true
  await sendButton(page).click()
  await expect(lost(page)).toBeVisible({ timeout: 9_000 })
  await expect(inBox(page)).toHaveCount(1)
  line.swallow = false
  // A page loaded again has to read its pictures back before it can tell.
  await page.reload()
  await expect(learner(page)).toHaveCount(1)
  await expect(box(page)).toHaveValue("")
  await expect(inBox(page)).toHaveCount(0)
  await idle(page, 1)
  await expect(learner(page)).toHaveCount(1)
})

test("a lost answer, and a changed picture: both messages are there, each with its own", async ({
  page,
}) => {
  test.setTimeout(60_000)
  server.world.script(answers(2))
  let line!: Awaited<ReturnType<typeof lineTo>>
  await open(page, async (url) => (line = await lineTo(url)).url)
  await box(page).fill("look")
  await choose(page, pngFile(10, 20))
  await expect(inBox(page)).toHaveCount(1)
  line.swallow = true
  await sendButton(page).click()
  await expect(lost(page)).toBeVisible({ timeout: 9_000 })
  await removeButtons(page).click()
  await choose(page, pngFile(30, 20))
  await expect(inBox(page)).toHaveCount(1)
  line.swallow = false
  await expect(lost(page)).toHaveCount(0, { timeout: 20_000 })
  await idle(page, 1)
  // The first arrived; the box holds something else, and keeps it.
  await expect(learner(page)).toHaveCount(1)
  await expect(inBox(page)).toHaveCount(1)
  await expect(box(page)).toHaveValue("look")
  await sendButton(page).click()
  await idle(page, 2)
  await expect(learner(page)).toHaveCount(2)
  expect(givenTo(0).map((p) => p.width)).toEqual([10])
  expect(givenTo(1).map((p) => p.width)).toEqual([30])
  await expect(inBox(page)).toHaveCount(0)
})

// --- A sent picture ----------------------------------------------------------

test("one picture is whole and in its place, several are small, and a press shows one large @phone @webkit", async ({
  page,
}) => {
  server.world.script(answers(2))
  await open(page)
  await choose(page, pngFile(1179, 2556))
  await expect(inBox(page)).toHaveCount(1)
  await sendButton(page).click()
  await idle(page, 1)
  const one = (await sent(page).boundingBox())!
  expect([Math.round(one.width), Math.round(one.height)]).toEqual([148, 320])
  await choose(page, [pngFile(500, 500), pngFile(900, 100)])
  await expect(inBox(page)).toHaveCount(2)
  await sendButton(page).click()
  await idle(page, 2)
  for (const n of [1, 2]) {
    const b = (await sent(page).nth(n).boundingBox())!
    expect([b.width, b.height]).toEqual([96, 64])
  }

  const full: string[] = []
  page.on("request", (r) => {
    if (/\/pictures\/\d+$/.test(r.url())) full.push(r.url())
  })
  await page.waitForTimeout(300)
  expect(full).toHaveLength(0)
  await sent(page).first().click()
  const large = page.locator("[data-slot=chat-picture-large]")
  await expect(large).toBeVisible()
  await expect
    .poll(() => large.evaluate((e: HTMLImageElement) => e.naturalHeight))
    .toBe(2000)
  expect(full).toHaveLength(1)
  const view = page.viewportSize()!
  // In the middle of the screen.
  await expect
    .poll(async () => {
      const at = (await large.boundingBox())!
      return Math.abs(at.x + at.width / 2 - view.width / 2)
    })
    .toBeLessThan(2)
  const tall = Math.min(view.height - 32, ((view.width - 32) * 2000) / 923)
  await expect
    .poll(async () => (await large.boundingBox())!.height)
    .toBeCloseTo(tall, 0)
  const b = (await large.boundingBox())!
  expect(b.y).toBeGreaterThanOrEqual(0)
  expect(b.y + b.height).toBeLessThanOrEqual(view.height)
  expect(b.width / b.height).toBeCloseTo(923 / 2000, 2)
  await page.keyboard.press("Escape")
  await expect(large).toHaveCount(0)
  await expect(sent(page).first()).toBeFocused()
  // A wide one fills the width; none is larger than it is.
  await sent(page).nth(2).click()
  await expect
    .poll(async () => (await large.boundingBox())!.width)
    .toBeCloseTo(Math.min(900, view.width - 32), 0)
  await page.getByRole("button", { name: "Close" }).click()
  await expect(large).toHaveCount(0)
})

test("a picture far from the screen is not fetched until the learner comes near it @webkit", async ({
  page,
}) => {
  const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n\n")
  server.world.script(
    Array.from({ length: 3 }, (_, i) => ({
      steps: [write(long), write(`Answer ${i + 1}`)],
    }))
  )
  await open(page)
  for (const n of [1, 2, 3]) {
    await choose(page, pngFile(n * 100, 100))
    await expect(inBox(page)).toHaveCount(1)
    await sendButton(page).click()
    await idle(page, n)
  }
  const asked: string[] = []
  page.on("request", (r) => {
    const m = /\/pictures\/(\d+)\?small$/.exec(r.url())
    if (m) asked.push(m[1])
  })
  await page.reload()
  await idle(page, 3)
  await page.waitForTimeout(1_000)
  expect(asked).toEqual([])
  const entries = page.locator("[data-slot=chat-entries]")
  await entries.evaluate((e) => (e.scrollTop = 0))
  await expect.poll(() => asked.length).toBe(1)
  expect(asked[0]).toBe("1")
  await expect
    .poll(() =>
      sent(page)
        .first()
        .locator("img")
        .evaluate((e: HTMLImageElement) => e.naturalWidth)
    )
    .toBe(100)
})

test("a picture that could not be fetched comes when Plato is back", async ({
  page,
}) => {
  test.setTimeout(60_000)
  server.world.script(answers(1))
  await open(page)
  await choose(page, pngFile(100, 100))
  await expect(inBox(page)).toHaveCount(1)
  await page.route("**/pictures/*", (r) => r.abort())
  await sendButton(page).click()
  await idle(page, 1)
  await expect(sent(page).locator("img")).toHaveCount(0)
  await page.unroute("**/pictures/*")
  await page.route("**/say", (r) => r.abort())
  await box(page).fill("again")
  await sendButton(page).click()
  await expect(lost(page)).toBeVisible()
  await expect(lost(page)).toHaveCount(0, { timeout: 20_000 })
  await expect
    .poll(() =>
      sent(page)
        .locator("img")
        .evaluate((e: HTMLImageElement) => e.naturalWidth)
    )
    .toBe(100)
})

/** Top to bottom: the pictures, the text, then the two buttons. */
const layout = (page: Page) =>
  page.locator("[data-slot=chat-box]").evaluate((b) => {
    const of = (s: string) => b.querySelector(s)!.getBoundingClientRect()
    const text = of("textarea")
    const add = of("[aria-label='Add pictures']")
    const thumb = b.querySelector("[data-slot=chat-box-pictures] img")
    const inset = parseFloat(
      getComputedStyle(b.querySelector("textarea")!).paddingLeft
    )
    const rows = add.top >= text.bottom - 5 ? 2 : 1
    return {
      // Nothing of the box cuts off a button's focus ring.
      overflow: getComputedStyle(b).overflow,
      rows,
      // Where the words start: after + in one row, from the box's edge in two.
      start: Math.round(
        text.left + inset - (rows === 1 ? add.right : add.left)
      ),
      pictured: thumb
        ? thumb.getBoundingClientRect().bottom <= text.top + 1
        : null,
    }
  })

for (const phone of [false, true])
  test.describe(phone ? "on a phone" : "on a computer", () => {
    if (phone)
      test.use({
        viewport: { width: 320, height: 700 },
        hasTouch: true,
        isMobile: true,
      })

    test("a picture makes the box two rows, above the text, and no longer once it is gone @webkit", async ({
      page,
    }) => {
      await open(page)
      expect(await layout(page)).toEqual({
        overflow: "visible",
        rows: 1,
        start: 0,
        pictured: null,
      })
      await choose(page, pngFile(200, 100))
      await expect(inBox(page)).toHaveCount(1)
      // No cursor in the box, and no words.
      await expect(box(page)).not.toBeFocused()
      expect(await layout(page)).toEqual({
        overflow: "visible",
        rows: 2,
        start: 16,
        pictured: true,
      })
      await removeButtons(page).click()
      await expect(inBox(page)).toHaveCount(0)
      expect(await layout(page)).toEqual({
        overflow: "visible",
        rows: 1,
        start: 0,
        pictured: null,
      })

      // Words that fit: a picture still makes two rows.
      await box(page).fill("short")
      await box(page).blur()
      await choose(page, pngFile(200, 100))
      await expect(inBox(page)).toHaveCount(1)
      expect(await layout(page)).toEqual({
        overflow: "visible",
        rows: 2,
        start: 16,
        pictured: true,
      })
      await removeButtons(page).click()
      await expect(inBox(page)).toHaveCount(0)
      // A phone holds two rows for the words. A computer's fit in one.
      expect(await layout(page)).toEqual({
        overflow: "visible",
        rows: phone ? 2 : 1,
        start: phone ? 16 : 0,
        pictured: null,
      })
    })
  })
