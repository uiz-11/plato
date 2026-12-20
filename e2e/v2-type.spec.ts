import { expect, test, type Locator } from "@playwright/test"

import { serveV2 } from "./v2-harness"

// The lesson's text at v1.6's Read size, on the lesson, the note and the
// whole page alike, and Today's lesson title one step down (the maintainer's
// pick, 2026-12-19): text 14 px on 22.75 px lines, bold and questions at 600,
// the box still 16 px (an iPhone zooms the page for anything smaller),
// Today's title 16 px on 24 px lines.

test.setTimeout(120_000)
const s = serveV2(13)

const said = [
  {
    who: "tutor",
    kind: "text",
    text: "Istio puts a small **proxy** next to every service.",
  },
  { who: "tutor", kind: "question", text: "Where does a request go first?" },
  { who: "learner", text: "To the proxy" },
]

const type = (l: Locator) =>
  l.evaluate((e) => {
    const c = getComputedStyle(e)
    return { size: c.fontSize, line: c.lineHeight, weight: c.fontWeight }
  })

test("the lesson's text is 14 px with bold at 600, the box stays 16 px, and Today's lesson title is 16 px @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  expect(
    (await s.seed(s.lessonSeed({ title: "Proxies", entries: said }))).status
  ).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  const text = { size: "14px", line: "22.75px", weight: "400" }
  expect(await type(entries.nth(0).locator("p"))).toEqual(text)
  expect(await type(entries.nth(0).locator("strong"))).toEqual({
    ...text,
    weight: "600",
  })
  expect(await type(entries.nth(1).locator("p"))).toEqual({
    ...text,
    weight: "600",
  })
  expect(await type(entries.nth(2).getByText("To the proxy"))).toEqual(text)
  const box = page.getByRole("textbox", { name: "Your message" })
  expect((await type(box)).size).toBe("16px")

  await page.goto(`${s.BASE}/`)
  // The first visit after connecting says the plan is in use; close it first.
  const plan = page.getByRole("button", { name: "Got it" })
  await plan.click()
  await expect(plan).toBeHidden()
  const title = page.getByRole("heading", { level: 3, name: "Proxies" })
  await expect(title).toBeVisible()
  expect(await type(title)).toEqual({
    size: "16px",
    line: "24px",
    weight: "600",
  })
})

test("the note and the whole page draw the lesson's text the same: 14 px, bold and questions at 600 @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const note = JSON.stringify({
    explanation: "A **proxy** sits between two programs.",
    said: [3],
    question: "Where would a middleman hurt?",
  })
  expect(
    (
      await s.seed(
        s.lessonSeed({ title: "Proxies", ended: true, entries: said, note })
      )
    ).status
  ).toBe(200)
  const text = { size: "14px", line: "22.75px", weight: "400" }
  const bold = { ...text, weight: "600" }

  await page.goto(`${s.BASE}/subject/s1/note/l1`)
  const plan = page.getByRole("button", { name: "Got it" })
  await plan.click()
  await expect(plan).toBeHidden()
  const view = page.locator("[data-slot=note]")
  const explanation = view.locator("p", { hasText: "sits between" })
  await expect(explanation).toBeVisible()
  expect(await type(explanation)).toEqual(text)
  expect(await type(explanation.locator("strong"))).toEqual(bold)
  expect(
    await type(view.locator("p", { hasText: "Where would a middleman hurt?" }))
  ).toEqual(bold)
  await page.getByRole("button", { name: "What you said" }).click()
  const mine = view.locator("[data-entry=learner]").getByText("To the proxy")
  await expect(mine).toBeVisible()
  expect(await type(mine)).toEqual(text)

  await page.goto(`${s.BASE}/subject/s1/page/l1`)
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  expect(await type(entries.nth(0).locator("p"))).toEqual(text)
  expect(await type(entries.nth(0).locator("strong"))).toEqual(bold)
  expect(await type(entries.nth(1).locator("p"))).toEqual(bold)
  expect(await type(entries.nth(2).getByText("To the proxy"))).toEqual(text)
})

test("code in the tutor's text is Geist Mono on the muted ground: 0.85 of the text in a sentence, 12 px on its own @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const entries = [
    {
      who: "tutor",
      kind: "text",
      text: "Run `terraform plan` first.\n\n```\nterraform plan\n```",
    },
  ]
  expect(
    (await s.seed(s.lessonSeed({ title: "Terraform", entries }))).status
  ).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const look = (l: Locator) =>
    l.evaluate((e) => {
      const c = getComputedStyle(e)
      const probe = document.createElement("div")
      probe.className = "bg-muted"
      document.body.append(probe)
      const muted = getComputedStyle(probe).backgroundColor
      probe.remove()
      return {
        mono: /Geist Mono/.test(c.fontFamily),
        size: c.fontSize,
        line: c.lineHeight,
        pad: c.padding,
        muted: c.backgroundColor === muted,
      }
    })
  const inline = page.locator("[data-entry] p code")
  const block = page.locator("[data-entry] pre")
  await expect(block).toBeVisible()
  const grounds = new Set<string>()
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    if (scheme === "dark")
      await expect(page.locator("html")).toHaveClass(/\bdark\b/)
    else await expect(page.locator("html")).not.toHaveClass(/\bdark\b/)
    expect(await look(inline)).toMatchObject({
      mono: true,
      size: "11.9px",
      muted: true,
    })
    expect(await look(block)).toEqual({
      mono: true,
      size: "12px",
      line: "19.5px",
      pad: "12px",
      muted: true,
    })
    expect((await look(block.locator("code"))).size).toBe("12px")
    grounds.add(
      await block.evaluate((e) => getComputedStyle(e).backgroundColor)
    )
  }
  // The muted ground follows the theme: light and dark are not the same grey.
  expect(grounds.size).toBe(2)
})

test("paragraphs and lists in the tutor's text keep v1's room and numbers, and pieces stay 16 px apart @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const entries = [
    {
      who: "tutor",
      kind: "text",
      text: "First paragraph.\n\nSecond paragraph.\n\n1. Plan\n2. Apply\n\n- state\n- lock\n\n```\nterraform plan\n```\n\nLast paragraph.",
    },
    { who: "tutor", kind: "text", text: "Next piece." },
  ]
  expect(
    (await s.seed(s.lessonSeed({ title: "Terraform", entries }))).status
  ).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const prose = page.locator("[data-entry] .plato-prose")
  await expect(prose).toHaveCount(2)
  const box = async (l: Locator) => (await l.boundingBox())!
  const one = prose.nth(0)
  const gap = async (a: Locator, b: Locator) =>
    Math.round((await box(b)).y - ((await box(a)).y + (await box(a)).height))

  // 12 px between paragraphs, 16 px around a code block.
  const ps = one.locator(":scope > p")
  expect(await gap(ps.nth(0), ps.nth(1))).toBe(12)
  expect(await gap(one.locator("ul"), one.locator("pre"))).toBe(16)
  expect(await gap(one.locator("pre"), ps.nth(2))).toBe(16)

  // Lists show their numbers and bullets, 24 px in, 4 px between items.
  const list = (l: Locator) =>
    l.evaluate((e) => {
      const c = getComputedStyle(e)
      return { type: c.listStyleType, left: c.paddingLeft }
    })
  expect(await list(one.locator("ol"))).toEqual({
    type: "decimal",
    left: "24px",
  })
  expect(await list(one.locator("ul"))).toEqual({ type: "disc", left: "24px" })
  const items = one.locator("ol > li")
  expect(await gap(items.nth(0), items.nth(1))).toBe(4)

  // A piece's first and last blocks add nothing at its edges.
  const [b1, first, last, b2] = await Promise.all([
    box(one),
    box(ps.nth(0)),
    box(ps.nth(2)),
    box(prose.nth(1)),
  ])
  expect(Math.round(first.y - b1.y)).toBe(0)
  expect(Math.round(b1.y + b1.height - (last.y + last.height))).toBe(0)
  expect(Math.round(b2.y - (b1.y + b1.height))).toBe(16)
})

/** Where an element's box starts and ends, in CSS px. */
const box = (l: Locator) =>
  l.evaluate((e) => {
    const r = e.getBoundingClientRect()
    return { left: r.left, top: r.top, bottom: r.bottom, height: r.height }
  })

/** How tall a link is to press: the rows above and below its 24 px line that still land on it. */
const reach = (l: Locator) =>
  l.evaluate((e) => {
    const r = e.getBoundingClientRect()
    const x = r.left + r.width / 2
    const on = (y: number) => e.contains(document.elementFromPoint(x, y))
    let top = r.top
    while (on(top - 1)) top--
    let bottom = r.bottom
    while (on(bottom)) bottom++
    return bottom - top
  })

test("the subject's page is a step down too: title 18, headings and outline 14, grey lines 13, and its way back sits above the title at the text's edge @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const note = JSON.stringify({
    explanation: "A proxy sits between two programs.",
  })
  expect(
    (
      await s.seed(
        s.lessonSeed(
          { title: "Proxies", ended: true, entries: said, note },
          {
            leftOut: "Writing your own proxy.",
            points: [
              { id: "p1", text: "Proxies", taughtDay: "2026-12-01" },
              { id: "p2", text: "Rules" },
            ],
          }
        )
      )
    ).status
  ).toBe(200)
  await page.goto(`${s.BASE}/subject/s1`)
  const plan = page.getByRole("button", { name: "Got it" })
  await plan.click()
  await expect(plan).toBeHidden()

  const main = page.locator("main")
  const title = main.getByRole("heading", { level: 1, name: "Istio" })
  await expect(title).toBeVisible()
  expect(await type(title)).toEqual({
    size: "18px",
    line: "28px",
    weight: "600",
  })
  for (const name of ["Outline", "Notes"])
    expect(await type(main.getByRole("heading", { level: 2, name }))).toEqual({
      size: "14px",
      line: "20px",
      weight: "600",
    })
  const point = main.locator("[data-slot=outline] li").first()
  expect(await type(point)).toEqual({
    size: "14px",
    line: "22.75px",
    weight: "400",
  })
  // The tick sits on the first line's middle: 22.75 / 2 from the item's top.
  const tick = await box(point.getByLabel("Taught"))
  const item = await box(point)
  expect(
    Math.abs(tick.top + tick.height / 2 - (item.top + 22.75 / 2))
  ).toBeLessThanOrEqual(0.5)
  expect(await type(main.getByText("Leaving out:"))).toEqual({
    size: "13px",
    line: "20px",
    weight: "400",
  })
  const row = main.locator("[data-slot=notes] a")
  expect(await type(row.getByText("Proxies"))).toEqual({
    size: "14px",
    line: "22.75px",
    weight: "600",
  })
  expect(await type(row.getByText(/^Lesson 1 · /))).toEqual({
    size: "13px",
    line: "20px",
    weight: "400",
  })

  // The way back: grey 14 px words on a 24 px line above the title, starting
  // where the title and the outline start, 44 px tall to press; its focus
  // ring keeps to the line and stays off the title.
  const back = main.getByRole("link", { name: "Today", exact: true })
  expect((await type(back)).size).toBe("14px")
  const b = await box(back)
  expect(b.height).toBe(24)
  expect(await reach(back)).toBe(44)
  expect(b.left).toBe((await box(title)).left)
  expect(b.left).toBe(
    (await box(main.getByRole("heading", { name: "Outline" }))).left
  )
  // Its 24 px line ends 2 px above the title.
  expect((await box(title)).top - b.bottom).toBe(2)
  await back.click()
  await expect(page).toHaveURL(`${s.BASE}/`)
})

test("the note and the whole page have the same way back above the title: the subject's name, then Note @phone", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  const note = JSON.stringify({
    explanation: "A proxy sits between two programs.",
  })
  expect(
    (
      await s.seed(
        s.lessonSeed({ title: "Proxies", ended: true, entries: said, note })
      )
    ).status
  ).toBe(200)
  await page.goto(`${s.BASE}/subject/s1/page/l1`)
  const plan = page.getByRole("button", { name: "Got it" })
  await plan.click()
  await expect(plan).toBeHidden()
  const main = page.locator("main")
  for (const [name, next] of [
    ["Note", "/subject/s1/note/l1"],
    ["Istio", "/subject/s1"],
  ]) {
    const back = main.getByRole("link", { name, exact: true })
    const title = main.getByRole("heading", { level: 1, name: "Proxies" })
    await expect(title).toBeVisible()
    const b = await box(back)
    expect(b.height).toBe(24)
    expect(await reach(back)).toBe(44)
    expect(b.left).toBe((await box(title)).left)
    expect((await box(title)).top - b.bottom).toBe(2)
    await back.click()
    await expect(page).toHaveURL(`${s.BASE}${next}`)
  }
})
