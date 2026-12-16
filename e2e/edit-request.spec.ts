import { randomUUID } from "node:crypto"

import { expect, test, type Locator, type Page } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { ENC, Seed } from "./seed"

// Edit request… and its dialog (v1.5 T006; FR-005, FR-006; wireframes
// B1–B6, table B; decisions D41–D47, D51–D60). A running build uses the
// server's fixture builder, whose model calls the test holds or fails
// through the builder gate (lib/builds/builder-gate.ts).

const GATE = "/api/test/builder-gate"
const CHANGED = "This build changed, so nothing was saved."
const PLAN = "This uses your ChatGPT plan again."
const SHORT = "Describe what you want to learn in at least 10 characters."
const LONG = "Keep it under 2,000 characters."
const NO_CONNECTION =
  "Nothing was saved. Fix your ChatGPT connection in Settings, then try again."
/** Made-up request texts, with none of the step names in them. */
const VOLC = "Why volcanoes erupt, for a trip to Iceland."
const TIDES = "How tides turn, for sailing a small boat."
/** Words the dialog never says: it names no step (FR-006, B2). */
const STEPS = [
  "Key questions",
  "Scope",
  "Research",
  "Write",
  "Check",
  "Publish",
]

let seed: Seed
test.beforeEach(async ({ page }) => {
  seed = new Seed().reset()
  await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
  await gate(page, { hold: null, fail: false, release: true })
})
test.afterEach(async ({ page }) => {
  await gate(page, { hold: null, fail: false, release: true })
  seed.reset().close()
})

async function gate(
  page: Page,
  body: { hold?: string | null; fail?: boolean; release?: true }
) {
  const res = await page.request.post(GATE, { data: body })
  expect(res.ok()).toBe(true)
}

const held = async (page: Page) =>
  ((await (await page.request.get(GATE)).json()) as { held: number }).held

async function connect(page: Page) {
  seed.chatgpt({ offerSeen: true })
  await page.goto("/settings")
  await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
  await page
    .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
    .getByRole("button", { name: "Got it" })
    .click()
}

const dialog = (page: Page) =>
  page.getByRole("alertdialog", { name: "Edit request" })
const box = (page: Page) => dialog(page).getByRole("textbox")
const status = (page: Page) =>
  page.locator("[data-slot=build-status] > span").first()
/** The page's title and its full request text (Your request). */
async function expectRequest(page: Page, text: string) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    text.length > 60 ? new RegExp(`^${text.slice(0, 30)}.*…$`) : text
  )
  const details = page.locator("details").filter({ hasText: "Your request" })
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open)))
    await details.locator("summary").click()
  await expect(details.locator("p").first()).toHaveText(text)
}

/**
 * The most red-leaning colour in a computed style, as OKLab's `a` (lab's
 * `a` scaled to it): above 0.1 is red, near 0 is grey.
 */
function reddest(style: string): number {
  let most = 0
  for (const m of style.matchAll(/(ok)?lab\(([-\d.]+) ([-\d.]+) ([-\d.]+)/g))
    most = Math.max(most, Number(m[3]) / (m[1] ? 1 : 250))
  return most
}

/** Waits for the dialog's open animation, which scales it, to end. */
const settled = (page: Page) =>
  dialog(page).evaluate((e) =>
    Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished))
  )

const tile = (page: Page, text: string) =>
  page.locator("[data-slot=request-tile]").filter({ hasText: text })

/**
 * The open menu as drawn, top to bottom: each item's name, and "—" for a
 * divider that is drawn (a visible line at least 1 px tall).
 */
async function drawnMenu(page: Page): Promise<string[]> {
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem").first()).toBeVisible()
  // The open animation scales the menu; read it once it has settled.
  await expect
    .poll(() => menu.evaluate((m) => m.getAnimations().length))
    .toBe(0)
  return menu.evaluate((m) =>
    [...m.querySelectorAll("[role=menuitem], [role=separator]")].map((e) => {
      const el = e as HTMLElement
      if (el.getAttribute("role") === "menuitem")
        return (el.textContent ?? "").trim()
      const r = el.getBoundingClientRect()
      const bg = getComputedStyle(el).backgroundColor
      const seen = r.height >= 1 && r.width > 0 && bg !== "rgba(0, 0, 0, 0)"
      return seen ? "—" : "(hidden divider)"
    })
  )
}

async function buildMenu(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "Build actions" }).click()
  const items = await drawnMenu(page)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  return items
}

async function openFromBuild(page: Page) {
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Edit request…" }).click()
  await expect(dialog(page)).toBeVisible()
  await expect(box(page)).toBeFocused()
  await settled(page)
}

async function openFromTile(page: Page, text: string) {
  await tile(page, text)
    .getByRole("button", { name: "Request actions" })
    .click()
  await page.getByRole("menuitem", { name: "Edit request…" }).click()
  await expect(dialog(page)).toBeVisible()
  await expect(box(page)).toBeFocused()
  await settled(page)
}

/** The dialog's buttons by name, in DOM order. */
const buttons = async (page: Page) =>
  (await dialog(page).getByRole("button").allInnerTexts()).map((t) => t.trim())

/** What the dialog shows for its state: its button and plan line (table B). */
async function expectDialogFor(page: Page, offer: "Save" | "Save and rebuild") {
  expect(await buttons(page)).toEqual(["Not now", offer])
  if (offer === "Save and rebuild")
    await expect(dialog(page).getByText(PLAN, { exact: true })).toBeVisible()
  else await expect(dialog(page).getByText(PLAN)).toHaveCount(0)
  const words = await dialog(page).innerText()
  for (const w of STEPS) expect(words).not.toContain(w)
  // Focus starts at the end of the text (B2).
  const caret = await box(page).evaluate((b) => {
    const t = b as HTMLTextAreaElement
    return [t.selectionStart, t.selectionEnd, t.value.length]
  })
  expect(caret[0]).toBe(caret[2])
  expect(caret[1]).toBe(caret[2])
}

/** A paused outline build of `TIDES` with no step started, or one started. */
function seedTides(
  opts: {
    state: "paused" | "queued" | "not_built"
    pauseReason?: string
    started: boolean
  },
  id = "b-tides"
) {
  seed.request("r-tides", TIDES, 30)
  if (opts.state === "queued" && !opts.started)
    seed.build(id, "r-tides", { state: "queued", targetKind: "outline" })
  else {
    seed.build(id, "r-tides", {
      state: opts.state === "queued" ? "paused" : opts.state,
      targetKind: "outline",
      pauseReason:
        opts.state === "queued" ? "learner" : (opts.pauseReason ?? undefined),
      notBuiltReason:
        opts.state === "not_built" ? "3 claims didn't match" : undefined,
      stage: opts.started ? "research" : "key_questions",
      ...(opts.started ? {} : { stageStatus: "waiting", attempts: 0 }),
    })
    if (opts.state === "queued") seed.requeue(id)
  }
  seed.noticesShown()
}

type Row = {
  name: string
  seed: () => void
  menu: string[]
  offer: "Save" | "Save and rebuild" | null
}

// Table B's rows, on the build page. The queue is held in front so a queued
// build stays queued; nothing is connected, so Plato's pauses stay paused.
const ROWS: Row[] = [
  {
    name: "Queued, no step started",
    seed: () => seedTides({ state: "queued", started: false }),
    menu: [
      "Pause build",
      "—",
      "Edit request…",
      "—",
      "Cancel build",
      "Delete request…",
    ],
    offer: "Save",
  },
  {
    name: "Paused by you, no step started",
    seed: () =>
      seedTides({ state: "paused", pauseReason: "learner", started: false }),
    menu: [
      "Continue build",
      "—",
      "Edit request…",
      "—",
      "Cancel build",
      "Delete request…",
    ],
    offer: "Save",
  },
  {
    name: "Paused by Plato, no step started",
    seed: () =>
      seedTides({
        state: "paused",
        pauseReason: "interrupted",
        started: false,
      }),
    // The first group is empty: no divider above Edit request….
    menu: ["Edit request…", "—", "Cancel build", "Delete request…"],
    offer: "Save",
  },
  {
    name: "Queued, a step started",
    seed: () => seedTides({ state: "queued", started: true }),
    menu: [
      "Pause build",
      "—",
      "Edit request…",
      "—",
      "Cancel build",
      "Delete request…",
    ],
    offer: "Save and rebuild",
  },
  {
    name: "Paused by you, a step started",
    seed: () =>
      seedTides({ state: "paused", pauseReason: "learner", started: true }),
    menu: [
      "Continue build",
      "—",
      "Edit request…",
      "Rebuild from a step…",
      "—",
      "Cancel build",
      "Delete request…",
    ],
    offer: "Save and rebuild",
  },
  {
    name: "Paused by Plato, a step started",
    seed: () =>
      seedTides({
        state: "paused",
        pauseReason: "usage_limit",
        started: true,
      }),
    menu: [
      "Edit request…",
      "Rebuild from a step…",
      "—",
      "Cancel build",
      "Delete request…",
    ],
    offer: "Save and rebuild",
  },
  {
    name: "Not built",
    seed: () => seedTides({ state: "not_built", started: true }),
    menu: ["Edit request…", "Rebuild from a step…", "—", "Delete request…"],
    offer: "Save and rebuild",
  },
  {
    name: "Building",
    seed: () => {
      seedTides({ state: "queued", started: false })
      seed.setBuildState("b-tides", "building")
    },
    menu: ["Pause build", "—", "Cancel build", "Delete request…"],
    offer: null,
  },
  {
    name: "Not built, replaced by a later build",
    seed: () => {
      seedTides({ state: "not_built", started: true }, "b-old")
      seed.build("b-tides", "r-tides", {
        state: "not_built",
        targetKind: "outline",
        stage: "scope",
        notBuiltReason: "2 claims didn't match",
        startOverOf: "b-old",
      })
    },
    menu: ["Delete request…"],
    offer: null,
  },
]

test("Edit request… is in the build page's ⋯ for exactly table B's states, in three groups with dividers, and its dialog's button and plan line follow the row (B1, B2) @phone", async ({
  page,
}) => {
  test.setTimeout(90_000)
  for (const row of ROWS) {
    await test.step(row.name, async () => {
      seed.reset()
      seed.holdQueue()
      row.seed()
      const id = row.name.startsWith("Not built, replaced")
        ? "b-old"
        : "b-tides"
      await page.goto(`/builds/${id}`)
      expect(await buildMenu(page)).toEqual(row.menu)
      if (!row.offer) return
      await openFromBuild(page)
      await expectDialogFor(page, row.offer)
      await page.keyboard.press("Escape")
      await expect(dialog(page)).toHaveCount(0)
    })
  }
})

test("not while pausing, nor once the outline published, nor on a lesson build (table B) @phone", async ({
  page,
}) => {
  test.setTimeout(60_000)
  await connect(page)
  await gate(page, { hold: "*" })
  seed.request("r-tides", TIDES, 5)
  await page.goto("/library")
  await openTileMenuAndBuild(page, TIDES)
  const b = seed.builds().find((x) => x.text === TIDES)!.id
  await page.goto(`/builds/${b}`)
  await expect.poll(() => held(page)).toBe(1)
  // The page shows it Building, in Key questions' first call.
  await expect(
    page.locator("[data-slot=build-stages] > li[data-stage=key_questions]")
  ).toHaveAttribute("data-status", "running")
  expect(await buildMenu(page)).toEqual([
    "Pause build",
    "—",
    "Cancel build",
    "Delete request…",
  ])
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Pause build" }).click()
  await expect(status(page).locator("[data-slot=pausing-ring]")).toBeVisible()
  expect(await buildMenu(page)).toEqual(["Cancel build", "Delete request…"])
  await gate(page, { hold: null, release: true })
  await expect(status(page)).toHaveText(/^Paused by you/)
  // Once paused, a step has started: Save and rebuild.
  await openFromBuild(page)
  await expectDialogFor(page, "Save and rebuild")
  await page.keyboard.press("Escape")

  // Once the outline published (the course exists): a real fixture build.
  // A real build writes the request's id into course.yaml: a UUID.
  seed.cancelBuild(b).request(randomUUID(), VOLC, 5)
  await page.goto("/library")
  await openTileMenuAndBuild(page, VOLC)
  const done = seed.builds().find((x) => x.text === VOLC)!.id
  await page.goto(`/builds/${done}`)
  await expect(
    page.locator("main [data-slot=build-alert]").getByRole("heading")
  ).toHaveText(/is ready$/, { timeout: 30_000 })
  await expect(page.getByRole("button", { name: "Build actions" })).toHaveCount(
    0
  )
  await expect(page.getByText("Edit request…")).toHaveCount(0)
  await page.goto("/library")
  await expect(tile(page, VOLC)).toHaveCount(0)

  // A lesson build of a course.
  seed.reset().holdQueue()
  seed
    .request("r-part", "Lesson of a course", 10)
    .partBuild("b-part", "r-part", ENC.id, "lesson", ENC.lessons[1])
    .noticesShown()
  await page.goto("/builds/b-part")
  expect(await buildMenu(page)).toEqual(["Pause build", "—", "Cancel build"])
})

async function openTileMenuAndBuild(page: Page, text: string) {
  await tile(page, text)
    .getByRole("button", { name: "Request actions" })
    .click()
  await page.getByRole("menuitem", { name: "Build course" }).click()
  await expect(tile(page, text).getByRole("button")).toHaveCount(0)
}

test("the Not started tile's ⋯ has Build course | Edit request… | Delete request…, on Library and Today; its dialog saves only (B4) @phone", async ({
  page,
}) => {
  seed.request("r-volc", VOLC, 5).chatgpt({ offerSeen: true })
  for (const path of ["/library", "/"]) {
    await page.goto(path)
    await tile(page, VOLC)
      .getByRole("button", { name: "Request actions" })
      .click()
    expect(await drawnMenu(page)).toEqual([
      "Build course",
      "—",
      "Edit request…",
      "—",
      "Delete request…",
    ])
    await page.getByRole("menuitem", { name: "Edit request…" }).click()
    await expect(box(page)).toBeFocused()
    await expect(box(page)).toHaveValue(VOLC)
    await expectDialogFor(page, "Save")
    await page.keyboard.press("Escape")
    await expect(dialog(page)).toHaveCount(0)
  }
})

test("the button is disabled until the text changes after trimming; Not now and Esc keep nothing typed (B2) @phone", async ({
  page,
}) => {
  seedTides({ state: "paused", pauseReason: "learner", started: true })
  seed.request("r-volc", VOLC, 5)
  const rows = seed.buildRows()
  await page.goto("/builds/b-tides")
  await openFromBuild(page)
  const action = dialog(page).getByRole("button", { name: "Save and rebuild" })
  const looks = () =>
    action.evaluate((b) => ({
      disabled: (b as HTMLButtonElement).disabled,
      opacity: getComputedStyle(b).opacity,
    }))
  await expect.poll(looks).toEqual({ disabled: true, opacity: "0.5" })
  // Spaces around the same text are the same text (FR-006).
  await box(page).press("End")
  await box(page).pressSequentially("   ")
  await box(page).press("Home")
  await box(page).pressSequentially("  ")
  await expect.poll(looks).toEqual({ disabled: true, opacity: "0.5" })
  await box(page).fill(`${TIDES} Skip the astronomy maths.`)
  await expect.poll(looks).toEqual({ disabled: false, opacity: "1" })
  await box(page).fill(TIDES)
  await expect.poll(looks).toEqual({ disabled: true, opacity: "0.5" })

  // Not now closes and keeps nothing.
  await box(page).fill(`${TIDES} Skip the astronomy maths.`)
  await dialog(page).getByRole("button", { name: "Not now" }).click()
  await expect(dialog(page)).toHaveCount(0)
  // Esc too.
  await openFromBuild(page)
  await expect(box(page)).toHaveValue(TIDES)
  await box(page).fill("Something else entirely to learn about.")
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toHaveCount(0)
  await openFromBuild(page)
  await expect(box(page)).toHaveValue(TIDES)
  await page.keyboard.press("Escape")
  expect(seed.requestText("r-tides")).toBe(TIDES)
  expect(seed.buildRows()).toBe(rows)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TIDES)

  // The same on the tile.
  await page.goto("/library")
  await openFromTile(page, VOLC)
  await box(page).fill("Something else entirely to learn about.")
  await dialog(page).getByRole("button", { name: "Not now" }).click()
  await openFromTile(page, VOLC)
  await expect(box(page)).toHaveValue(VOLC)
  await page.keyboard.press("Escape")
  expect(seed.requestText("r-volc")).toBe(VOLC)
})

test("B5: 9 and 2,001 characters keep the dialog open with New request's messages under the box; nothing is saved @phone", async ({
  page,
}) => {
  seed.request("r-volc", VOLC, 5)
  await page.goto("/library")
  await openFromTile(page, VOLC)
  const save = dialog(page).getByRole("button", { name: "Save" })
  const message = dialog(page).locator("[data-slot=edit-request-message]")

  for (const [text, words] of [
    ["  Volcanoes  ", SHORT],
    ["v".repeat(2001), LONG],
  ] as const) {
    await box(page).fill(text)
    await save.click()
    await expect(message).toHaveText(words)
    await expect(dialog(page)).toBeVisible()
    // Under the box, in red, and the box's line is red.
    const [b, m] = [
      (await box(page).boundingBox())!,
      (await message.boundingBox())!,
    ]
    expect(m.y).toBeGreaterThanOrEqual(b.y + b.height)
    const red = await message.evaluate((e) => getComputedStyle(e).color)
    expect(reddest(red)).toBeGreaterThan(0.1)
    // Its line, or its ring while it has focus, is red, as on New request;
    // with the message gone it is not.
    const drawn = () =>
      box(page).evaluate((e) => {
        const st = getComputedStyle(e)
        return `${st.borderTopColor} ${st.boxShadow}`
      })
    expect(reddest(await drawn())).toBeGreaterThan(0.1)
    await expect(box(page)).toHaveValue(text)
    expect(seed.requestText("r-volc")).toBe(VOLC)
    // Gone on the next keystroke.
    await box(page).press("End")
    await box(page).pressSequentially("x")
    await expect(message).toHaveCount(0)
    await expect.poll(async () => reddest(await drawn())).toBeLessThan(0.05)
  }
  // 2,000 after trimming saves.
  await box(page).fill(` ${"v".repeat(2000)} `)
  await save.click()
  await expect(dialog(page)).toHaveCount(0)
  expect(seed.requestText("r-volc")).toBe("v".repeat(2000))
})

test("Save on a Not started tile shows the new text on the tile and Today; Save on a queued build keeps its place and status (table B) @phone", async ({
  page,
}) => {
  seed.request("r-volc", VOLC, 5)
  const edited = "Why volcanoes erupt, for a week walking in Iceland."
  await page.goto("/library")
  await openFromTile(page, VOLC)
  await box(page).fill(edited)
  await dialog(page).getByRole("button", { name: "Save" }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(tile(page, edited)).toBeVisible()
  await expect(tile(page, VOLC)).toHaveCount(0)
  await page.goto("/")
  await expect(tile(page, edited)).toBeVisible()
  expect(seed.requestText("r-volc")).toBe(edited)

  seed.reset().holdQueue()
  seedTides({ state: "queued", started: false })
  const before = seed.buildRows()
  await page.goto("/builds/b-tides")
  await openFromBuild(page)
  await box(page).fill(`${TIDES} Mostly the Solent.`)
  await dialog(page).getByRole("button", { name: "Save" }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/builds\/b-tides$/)
  await expectRequest(page, `${TIDES} Mostly the Solent.`)
  await expect(status(page)).toHaveText(/^Queued/)
  expect(seed.buildRows()).toBe(before)
})

test("Save and rebuild on a paused build rebuilds from the start with the new text and opens the new build (B2) @phone", async ({
  page,
}) => {
  await connect(page)
  seedTides({ state: "paused", pauseReason: "learner", started: true })
  await gate(page, { hold: "*" })
  await page.goto("/builds/b-tides")
  await openFromBuild(page)
  const edited = `${TIDES} Skip the astronomy maths.`
  await box(page).fill(edited)
  await dialog(page).getByRole("button", { name: "Save and rebuild" }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/\/builds\/b-tides$/)
  await expectRequest(page, edited)
  const builds = seed.builds()
  expect(builds.map((b) => [b.id === "b-tides", b.state])).toEqual([
    [true, "cancelled"],
    [false, expect.stringMatching(/^(queued|building)$/)],
  ])
  await page.getByRole("button", { name: "Build actions" }).click()
  await page.getByRole("menuitem", { name: "Cancel build" }).click()
  await page
    .getByRole("alertdialog", { name: "Cancel this build?" })
    .getByRole("button", { name: "Cancel build" })
    .click()
  await expect(status(page)).toHaveText("Cancelled")
})

test("B6: the build started in a second tab, so Save shows the message, keeps the text, and the button goes with the state @phone", async ({
  page,
}) => {
  test.setTimeout(60_000)
  await connect(page)
  await gate(page, { hold: "*" })
  seed.request("r-volc", VOLC, 5)
  await page.goto("/library")
  await openFromTile(page, VOLC)
  const typed = `${VOLC} And how they are forecast.`
  await box(page).fill(typed)

  const other = await page.context().newPage()
  await other.goto("/library")
  await openTileMenuAndBuild(other, VOLC)
  await expect.poll(() => held(page)).toBe(1)

  // The tile behind the dialog has become a build tile; the dialog stays.
  await expect(tile(page, VOLC).getByRole("button")).toHaveCount(0)
  await dialog(page).getByRole("button", { name: "Save" }).click()
  await expect(
    dialog(page).locator("[data-slot=edit-request-message]")
  ).toHaveText(CHANGED)
  await expect(box(page)).toHaveValue(typed)
  // Building offers no edit: the button is gone and Not now reads Close.
  expect(await buttons(page)).toEqual(["Close"])
  expect(seed.requestText("r-volc")).toBe(VOLC)
  await dialog(page).getByRole("button", { name: "Close" }).click()
  await expect(dialog(page)).toHaveCount(0)
  await other.close()
})

test("B6: another tab started the build and Plato's retries let it pause there, so Save shows the message and becomes Save and rebuild, which rebuilds @phone", async ({
  page,
}) => {
  test.setTimeout(60_000)
  await connect(page)
  seed.request("r-tides", TIDES, 5)
  await page.goto("/library")
  await openFromTile(page, TIDES)
  await expectDialogFor(page, "Save")
  const typed = `${TIDES} Mostly the Solent.`
  await box(page).fill(typed)

  // Another tab builds it; every call fails, so Key questions has started
  // and waits to retry; it pauses there at once.
  const other = await page.context().newPage()
  await gate(other, { fail: true })
  await other.goto("/library")
  await openTileMenuAndBuild(other, TIDES)
  const b = seed.builds().find((x) => x.text === TIDES)!.id
  await other.goto(`/builds/${b}`)
  await expect(
    other.getByText("Retrying after a temporary problem").first()
  ).toBeVisible()
  await other.getByRole("button", { name: "Build actions" }).click()
  await other.getByRole("menuitem", { name: "Pause build" }).click()
  await expect(status(other)).toHaveText(/^Paused by you/)
  await gate(other, { fail: false, hold: "*" })

  // Save never rebuilds: nothing saved, the plan line and the new button.
  await dialog(page).getByRole("button", { name: "Save" }).click()
  await expect(
    dialog(page).locator("[data-slot=edit-request-message]")
  ).toHaveText(CHANGED)
  await expect(box(page)).toHaveValue(typed)
  expect(await buttons(page)).toEqual(["Not now", "Save and rebuild"])
  await expect(dialog(page).getByText(PLAN, { exact: true })).toBeVisible()
  expect(seed.requestText("r-tides")).toBe(TIDES)
  expect(seed.builds().map((x) => x.state)).toEqual(["paused"])

  await dialog(page).getByRole("button", { name: "Save and rebuild" }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/builds\//)
  await expectRequest(page, typed)
  expect(seed.requestText("r-tides")).toBe(typed)
  expect(seed.builds().map((x) => x.state)[0]).toBe("cancelled")
  await other.close()
})

test("with no usable ChatGPT connection, Save and rebuild saves nothing, keeps the dialog and its text, and says how to fix it (D54) @phone", async ({
  page,
}) => {
  // Nothing is connected in this spec unless a test connects.
  seedTides({ state: "paused", pauseReason: "learner", started: true })
  await page.goto("/builds/b-tides")
  await openFromBuild(page)
  const typed = `${TIDES} Skip the astronomy maths.`
  await box(page).fill(typed)
  await dialog(page).getByRole("button", { name: "Save and rebuild" }).click()
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: NO_CONNECTION })
  ).toBeVisible()
  await expect(dialog(page)).toBeVisible()
  await expect(box(page)).toHaveValue(typed)
  expect(seed.requestText("r-tides")).toBe(TIDES)
  expect(seed.builds().map((x) => [x.id, x.state])).toEqual([
    ["b-tides", "paused"],
  ])
})

test("on a phone the dialog's buttons stack full width, the action on top, 44 px tall (B3) @phone", async ({
  page,
}, info) => {
  seedTides({ state: "paused", pauseReason: "learner", started: true })
  await page.goto("/builds/b-tides")
  await openFromBuild(page)
  await box(page).fill(`${TIDES} Skip the astronomy maths.`)
  const footer = dialog(page).locator("[data-slot=alert-dialog-footer]")
  const action = dialog(page).getByRole("button", { name: "Save and rebuild" })
  const not = dialog(page).getByRole("button", { name: "Not now" })
  const [f, a, n] = await Promise.all(
    [footer, action, not].map(async (l: Locator) => (await l.boundingBox())!)
  )
  const pad = await footer.evaluate((e) =>
    parseFloat(getComputedStyle(e).paddingLeft)
  )
  if (info.project.name === "phone") {
    for (const b of [a, n]) {
      expect(b.height).toBeCloseTo(44, 0)
      expect(b.width).toBeCloseTo(f.width - 2 * pad, 0)
      expect(b.x).toBeCloseTo(f.x + pad, 0)
    }
    expect(a.y + a.height).toBeLessThanOrEqual(n.y)
  } else {
    // Side by side on desktop, the action on the right.
    expect(a.y).toBeCloseTo(n.y, 0)
    expect(a.x).toBeGreaterThan(n.x + n.width)
  }
  // The box grows with the text up to half the screen, then scrolls (B3).
  await box(page).fill(`${TIDES}\n`.repeat(80))
  const vh = page.viewportSize()!.height
  const tall = (await box(page).boundingBox())!.height
  expect(tall).toBeLessThanOrEqual(vh / 2 + 1)
  expect(await box(page).evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(
    true
  )
  await page.keyboard.press("Escape")
})
