import { expect, test, type Page } from "@playwright/test"
import { axe } from "./audit"
import Database from "better-sqlite3"

import { newChat } from "./v3-harness"
import { AUTH, seed, startPlato } from "./v3-subjects-server"

// v3 T008: the Subjects page (wireframes B; D105 to D107, D111).

const at = (iso: string) => Date.parse(iso)
const NOW = at("2026-12-24T15:00:00Z")
const LONG = "Reading the wiring diagram of my home and changing a switch"

let plato: Awaited<ReturnType<typeof startPlato>>

test.beforeEach(async () => {
  plato = await startPlato()
})
test.afterEach(() => plato.close())

const freeze = async (time: number) => {
  const r = await fetch(`${plato.url}/api/test/clock`, {
    method: "POST",
    headers: AUTH,
    body: JSON.stringify({ freeze: time }),
  })
  expect(r.status).toBe(200)
}

const rows = (page: Page) => page.locator("main li")

/** Each row as [name, time, line]. */
const read = (page: Page) =>
  rows(page).evaluateAll((items) =>
    items.map((li) => {
      const [head, line] = li.querySelector("a")!.children
      return [
        head.children[0].textContent,
        head.children[1].textContent,
        line.textContent,
      ]
    })
  )

function fill() {
  seed(plato.db, "rust", "Rust", at("2026-12-01T10:00:00Z"), [
    { who: "learner", words: "go", at: at("2026-12-24T14:30:00Z") },
    {
      who: "tutor",
      words: "What **pattern** do you see in `Vec`?",
      at: at("2026-12-24T14:36:00Z"),
    },
  ])
  seed(plato.db, "new", null, at("2026-12-24T14:35:00Z"))
  seed(plato.db, "es", "Spanish", at("2026-12-01T10:00:00Z"), [
    {
      who: "learner",
      words: "is `Vec<T>`\nhere?",
      at: at("2026-12-24T03:59:00Z"),
    },
  ])
  seed(plato.db, "wire", LONG, at("2026-12-01T10:00:00Z"), [
    {
      who: "tutor",
      words:
        "Leave the one on the wall alone. Where is the main switch? ".repeat(3),
      at: at("2026-12-24T04:01:00Z"),
    },
  ])
  seed(plato.db, "music", "Music", at("2026-12-01T10:00:00Z"), [
    {
      who: "tutor",
      kind: "diagram",
      words: "two boxes",
      at: at("2026-12-21T09:00:00Z"),
    },
  ])
}

test("the order, the last message and the time of each kind of row", async ({
  page,
}) => {
  await freeze(NOW)
  fill()
  await page.goto(`${plato.url}/chat`)
  await expect(
    page.getByRole("heading", { level: 1, name: "Subjects" })
  ).toBeVisible()
  // A day starts at 04:00 (v2.1 FR-008): 03:59 is still the day before.
  expect(await read(page)).toEqual([
    ["Rust", "14:36", "What pattern do you see in Vec?"],
    ["New subject", "14:35", ""],
    [LONG, "04:01", expect.stringContaining("Leave the one on the wall")],
    ["Spanish", "Yesterday", "You: is `Vec<T>` here?"],
    ["Music", "Dec 21", "Diagram"],
  ])
  // A row with no message is as high as the others.
  const heights = await rows(page)
    .locator("a")
    .evaluateAll((all) => all.map((a) => a.getBoundingClientRect().height))
  expect(new Set(heights.map(Math.round)).size).toBe(1)
  expect(heights[0]).toBeGreaterThanOrEqual(44)
  await expect(rows(page).first().getByRole("link")).toHaveAttribute(
    "href",
    "/chat/chat-rust"
  )
})

for (const width of [1280, 390, 320])
  test(`a long name and message are cut and the time is not, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await freeze(NOW)
    fill()
    await page.goto(`${plato.url}/chat`)
    const cells = await rows(page)
      .nth(2)
      .locator("a span span, a > span:last-child")
      .evaluateAll((all) =>
        all.map((e) => ({
          cut: e.scrollWidth > e.clientWidth,
          right: e.getBoundingClientRect().right,
          dots: getComputedStyle(e).textOverflow,
        }))
      )
    const [name, time, line] = cells
    // At 1280 px the name fits.
    expect(name.cut).toBe(width < 1280)
    expect(time.cut).toBe(false)
    expect(time.right).toBeLessThanOrEqual(width)
    expect(line.cut).toBe(true)
    expect([name.dots, line.dots]).toEqual(["ellipsis", "ellipsis"])
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
    ).toBeLessThanOrEqual(0)
  })

for (const [width, hint, other] of [
  [1280, "Press New subject on the left to add one.", "Press + at"],
  [767, "Press + at the top right to add one.", "on the left"],
  [320, "Press + at the top right to add one.", "on the left"],
] as const)
  test(`with no subject the page says where to make one, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${plato.url}/chat`)
    const main = page.locator("main")
    await expect(main.getByText("No subjects yet.")).toBeVisible()
    await expect(main.getByText(hint)).toBeVisible()
    await expect(main.getByText(other)).toBeHidden()
    await expect(main.locator("a, button")).toHaveCount(0)
    // The wireframes' B1: 16 under the title, then 4 between the lines.
    const box = async (text: string) =>
      (await main.getByText(text).boundingBox())!
    const title = (await main.getByRole("heading").boundingBox())!
    const first = await box("No subjects yet.")
    expect(first.y - (title.y + title.height)).toBeCloseTo(16, 0)
    expect((await box(hint)).y - (first.y + first.height)).toBeCloseTo(4, 0)
  })

test("a subject with no name is 新课程, and the button 新建课程", async ({
  page,
}) => {
  seed(plato.db, "new", null, Date.now())
  await page.goto(`${plato.url}/chat/settings`)
  await page.getByRole("combobox").selectOption("zh")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("设置")
  await page.goto(`${plato.url}/chat`)
  await expect(rows(page).locator("span span").first()).toHaveText("新课程")
  await expect(page.getByRole("button", { name: "新建课程" })).toBeVisible()
})

test("+ makes an empty chat, which Subjects then lists without a reload @phone", async ({
  page,
  context,
}) => {
  await page.goto(`${plato.url}/chat`)
  await expect(rows(page)).toHaveCount(0)
  const other = await context.newPage()
  await other.setViewportSize(page.viewportSize()!)
  await other.goto(`${plato.url}/chat`)
  const made = other.waitForResponse(`${plato.url}/api/chat`)
  await other.getByRole("button", { name: "New subject" }).click()
  const { lessonId } = await (await made).json()
  await other.waitForURL(`${plato.url}/chat/${lessonId}`)
  // The first page was open all along: the change reaches it.
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).getByRole("link")).toHaveAttribute(
    "href",
    `/chat/${lessonId}`
  )
  await expect(rows(page)).toContainText("New subject")
})

test("a second press while the chat is still opening makes no second subject", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${plato.url}/chat`)
  // The chat's page is slow to come: Subjects stays on the screen.
  await page.route(/\/chat\/[\w-]{8,}/, async (route) => {
    await new Promise((done) => setTimeout(done, 2000))
    await route.continue()
  })
  let asked = 0
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url() === `${plato.url}/api/chat`) asked++
  })
  const press = page.getByRole("button", { name: "New subject" })
  const answered = page.waitForResponse(`${plato.url}/api/chat`)
  await press.click()
  await answered
  await page.waitForTimeout(300)
  expect(page.url()).toBe(`${plato.url}/chat`)
  await press.click()
  // A turned phone: the sidebar's button takes the header's place.
  await page.setViewportSize({ width: 1280, height: 800 })
  await press.click()
  await page.waitForURL(/\/chat\/[\w-]{8,}/)
  expect(asked).toBe(1)
})

test("a press after a lost answer asks for the same subject", async ({
  page,
}) => {
  await page.goto(`${plato.url}/chat`)
  const asked: (string | null)[] = []
  await page.route(`${plato.url}/api/chat`, async (route) => {
    asked.push(route.request().postData())
    if (asked.length > 1) return route.continue()
    // Plato makes the subject, and the page never hears of it.
    await route.fetch()
    await route.abort()
  })
  const press = page.getByRole("button", { name: "New subject" })
  await press.click()
  await expect(rows(page)).toHaveCount(1)
  await press.click()
  await page.waitForURL(/\/chat\/[\w-]{8,}/)
  expect(asked[1]).toBe(asked[0])
  await page.goto(`${plato.url}/chat`)
  await expect(rows(page)).toHaveCount(1)
})

test("without the gate's setting there is no Subjects and no chat Settings", async ({
  page,
}) => {
  const closed = await startPlato({ hooks: false })
  try {
    for (const path of ["/chat", "/chat/settings"]) {
      const answer = await page.goto(`${closed.url}${path}`)
      expect(answer!.status(), path).toBe(404)
      // Today's shell, with its offer of ChatGPT on a fresh server.
      const offer = page.getByRole("button", { name: "Not now" })
      if (path === "/chat") await offer.click()
      await expect(
        page.getByRole("link", { name: "Back to Today" })
      ).toBeVisible()
      await expect(page.getByText("Back to Subjects")).toHaveCount(0)
      await expect(page.locator('a[href^="/chat"]')).toHaveCount(0)
      // As any address that is not there: no title of the chat's pages.
      await expect(page).not.toHaveTitle(/Settings/)
    }
  } finally {
    await closed.close()
  }
})

// Deleting, from the chat's ⋯ (wireframes G; D109, D111, D112).

const toasts = (page: Page) => page.locator("[data-sonner-toast]")

const openMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Subject actions" }).click()
  await page.getByRole("menuitem", { name: "Delete subject…" }).click()
  return page.getByRole("alertdialog")
}

const count = () => {
  const db = new Database(plato.db, { readonly: true })
  const n = db.prepare("select count(*) from subject").pluck().get()
  db.close()
  return n
}

for (const width of [1280, 390, 320]) {
  test(`the ⋯ asks, then deletes and goes to Subjects, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    seed(plato.db, "rust", "Rust", NOW)
    seed(plato.db, "es", "Spanish", NOW)
    await page.goto(`${plato.url}/chat`)
    await page.locator('main a[href="/chat/chat-rust"]').click()

    const button = page.getByRole("button", { name: "Subject actions" })
    const box = (await button.boundingBox())!
    expect([box.width, box.height]).toEqual([44, 44])
    expect(width - (box.x + box.width)).toBe(8)

    // By keyboard: the menu, the question with Cancel focused, and back.
    await button.press("Enter")
    await expect(
      page.getByRole("menuitem", { name: "Delete subject…" })
    ).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused()
    // Faded in: axe reads a half-drawn dialog as low contrast.
    await expect(page.getByRole("alertdialog")).toHaveCSS("opacity", "1")
    expect(await axe(page)).toEqual([])
    await page.keyboard.press("Escape")
    await expect(button).toBeFocused()

    const dialog = await openMenu(page)
    await expect(dialog.getByRole("heading")).toHaveText("Delete “Rust”?")
    await expect(dialog).toContainText(
      "Its chat and pictures will be deleted. This can’t be undone. Your teacher’s memory is not affected."
    )
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(dialog).toBeHidden()
    expect(count()).toBe(2)

    await (
      await openMenu(page)
    )
      .getByRole("button", { name: "Delete subject" })
      .click()
    await expect(page).toHaveURL(`${plato.url}/chat`)
    // Its own delete, so not the words for one made elsewhere.
    await expect(toasts(page)).toHaveText("Deleted “Rust”.")
    await expect(rows(page)).toHaveCount(1)
    expect(count()).toBe(1)
    // The page of the deleted chat was replaced.
    await page.goBack()
    await expect(page).not.toHaveURL(/chat-rust/)
  })
}

test("the page's own delete is not news of one elsewhere, however late the answer", async ({
  page,
}) => {
  seed(plato.db, "rust", "Rust", NOW)
  await page.route("**/api/subjects/rust/delete", async (route) => {
    const response = await route.fetch()
    // The stream tells the page first.
    await new Promise((ok) => setTimeout(ok, 3000))
    await route.fulfill({ response })
  })
  await page.goto(`${plato.url}/chat/chat-rust`)
  const dialog = await openMenu(page)
  await dialog.getByRole("button", { name: "Delete subject" }).click()
  await expect(dialog).toContainText("Deleting…")
  await expect(page).toHaveURL(`${plato.url}/chat`)
  await expect(toasts(page)).toHaveText("Deleted “Rust”.")
})

test("a delete that fails says so, and the question asks about the name shown", async ({
  page,
}) => {
  // No name yet: asked about as New subject (D109).
  seed(plato.db, "new", null, NOW)
  await page.route("**/api/subjects/new/delete", (route) =>
    route.fulfill({ status: 500, body: "no" })
  )
  await page.goto(`${plato.url}/chat/chat-new`)
  const dialog = await openMenu(page)
  await expect(dialog.getByRole("heading")).toHaveText("Delete “New subject”?")
  await dialog.getByRole("button", { name: "Delete subject" }).click()
  await expect(dialog.getByRole("alert")).toBeVisible()
  await expect(page).toHaveURL(`${plato.url}/chat/chat-new`)
  expect(count()).toBe(1)
})

test("a delete whose answer is lost, then Cancel, goes to Subjects and says so", async ({
  page,
}) => {
  seed(plato.db, "rust", "Rust", NOW)
  await page.route("**/api/subjects/rust/delete", async (route) => {
    await route.fetch()
    // The stream tells the page first.
    await new Promise((ok) => setTimeout(ok, 3000))
    await route.abort()
  })
  await page.goto(`${plato.url}/chat/chat-rust`)
  const dialog = await openMenu(page)
  await dialog.getByRole("button", { name: "Delete subject" }).click()
  await expect(dialog.getByRole("alert")).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(page).toHaveURL(`${plato.url}/chat`)
  await expect(toasts(page)).toContainText("deleted")
})

// v2.3 D46, for a chat: deleted elsewhere while this tab slept.
test("a reload of a chat deleted elsewhere goes to Subjects and says so; a new tab only finds no page", async ({
  page,
  context,
}) => {
  seed(plato.db, "rust", "Rust", NOW)
  await page.goto(`${plato.url}/chat/chat-rust`)
  await page.getByRole("textbox").fill("unsent")
  // Stored first, or finding none later proves nothing.
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("plato.v2.draft.chat-rust"))
    )
    .toBe("unsent")
  // Left first, so no open page hears of it.
  await page.goto("about:blank")
  const db = new Database(plato.db)
  db.prepare("delete from subject where id = ?").run("rust")
  db.close()
  await page.goto(`${plato.url}/chat/chat-rust`)
  await expect(page).toHaveURL(`${plato.url}/chat`)
  await expect(toasts(page)).toHaveText(
    "This subject was deleted on another device or tab."
  )
  expect(
    await page.evaluate(() => localStorage.getItem("plato.v2.draft.chat-rust"))
  ).toBeNull()

  const other = await context.newPage()
  await other.goto(`${plato.url}/chat/chat-rust`)
  await expect(
    other.getByRole("heading", { name: "Page not found" })
  ).toBeVisible()
  await expect(other).toHaveURL(`${plato.url}/chat/chat-rust`)
  await expect(toasts(other)).toHaveCount(0)
})

test("an unknown chat is Page not found, which leads back to Subjects", async ({
  page,
}) => {
  await page.goto(`${plato.url}/chat/none`)
  await expect(
    page.getByRole("heading", { name: "Page not found" })
  ).toBeVisible()
  await page.getByRole("link", { name: "Back to Subjects" }).click()
  await expect(page).toHaveURL(`${plato.url}/chat`)
})

test("a load of Subjects clears the unsent text of chats that are gone", async ({
  page,
}) => {
  const kept = await newChat(plato.url, "kept-subject")
  const gone = "00000000-0000-4000-8000-000000000000"
  // Put there before the app's first script, and only once.
  await page.addInitScript(
    (ids) => {
      if (sessionStorage.getItem("seeded")) return
      sessionStorage.setItem("seeded", "1")
      for (const id of ids)
        localStorage.setItem(`plato.v2.draft.${id}`, "unsent")
    },
    [kept, gone]
  )
  await page.goto(`${plato.url}/chat`)
  const draft = (id: string) =>
    page.evaluate((key) => localStorage.getItem(key), `plato.v2.draft.${id}`)
  await expect.poll(() => draft(gone)).toBeNull()
  expect(await draft(kept)).toBe("unsent")
})
