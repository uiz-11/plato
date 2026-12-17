import { expect, test } from "@playwright/test"

import { question, text, tutor, useV2Server } from "./v2-harness"

// v2 T002: the lesson's page, through the built server and the scripted tutor
// (plan: A turn, Text, code and formulas; wireframes A and B; D15 to D24).

test.setTimeout(120_000)
const s = useV2Server(7)

test("a turn on the page: the learner's words, the tutor's pieces, the question in bold @phone", async ({
  page,
  isMobile,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(s.lessonSeed())).status).toBe(200)
  s.fake().respondWith(
    tutor({
      pieces: [text("A proxy **passes** messages on."), question("Why?")],
      holdMs: 100,
    })
  )
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await expect(box).toHaveAttribute("placeholder", "Say it or type it…")
  await box.fill("hello there")
  if (isMobile) await page.getByRole("button", { name: "Send" }).click()
  else await box.press("Enter")
  await expect(box).toHaveValue("")
  const entries = page.locator("[data-entry]")
  await expect(entries).toHaveCount(3)
  await expect(entries.nth(0)).toContainText("You")
  await expect(entries.nth(0)).toContainText("hello there")
  await expect(entries.nth(1)).toContainText("A proxy passes messages on.")
  await expect(entries.nth(1).locator("strong")).toHaveText("passes")
  await expect(entries.nth(2)).toHaveText("Why?")
  await expect(entries.nth(2).locator(".font-bold")).toBeVisible()
  await expect(page.getByText("Using ChatGPT plan")).toBeVisible()
  expect(s.calls()).toBe(1)
})

const LIMIT = "subscription_sharing_usage_limit_exceeded"
const NOT_ELIGIBLE = "subscription_sharing_user_not_eligible"

test("the box does not move between the rows of the table, also at 320 px @phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  const box = page.getByRole("textbox", { name: "Your message" })
  const line = page.locator("[data-slot=lesson-box] > div:last-child")
  const where = async () => {
    const b = (await box.boundingBox())!
    const l = (await line.boundingBox())!
    return { box: b, line: { y: l.y, height: l.height } }
  }
  const seen: Record<string, unknown> = {}
  const mark = async (name: string, words: string | RegExp) => {
    await expect(line, name).toContainText(words)
    seen[name] = await where()
  }
  await page.goto(`${s.BASE}/lesson/l1`)
  await mark("empty", "Using ChatGPT plan")
  await box.fill("x")
  await mark("text", "Using ChatGPT plan")
  // The tutor writing: the box says so and cannot be edited.
  s.fake().respondWith(
    tutor({ pieces: [text("one"), question("two?")], holdMs: 600 })
  )
  await box.fill("go")
  await page.getByRole("button", { name: "Send" }).click()
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible()
  await expect(box).toHaveAttribute("placeholder", "Writing…")
  await expect(box).toHaveJSProperty("readOnly", true)
  await mark("writing", "Using ChatGPT plan")
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  // Each way it can fail, with the line it says. ChatGPT refusing goes last:
  // after it the connection is no longer usable, so Try again fails the same way.
  for (const [name, code, words] of [
    ["usage", LIMIT, "Usage limit reached"],
    ["unfinished", "something_else", "Your tutor couldn’t finish"],
    ["cannot", NOT_ELIGIBLE, "Can’t use ChatGPT"],
  ] as const) {
    s.fake().respondWith(
      tutor({
        pieces: [text("kept " + name), text("lost")],
        failAfter: { pieces: 1, code },
      })
    )
    if (name === "usage") {
      await box.fill("again")
      await page.getByRole("button", { name: "Send" }).click()
    } else {
      await page.getByRole("button", { name: "Try again" }).click()
    }
    await mark(name, words)
    expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
      true
    )
  }
  const first = seen.empty
  for (const [name, w] of Object.entries(seen))
    expect(w, `the box at "${name}"`).toEqual(first)
})

// D18: the id of a send belongs to the page and is used again only for the
// same words.
const learnerEntries = () =>
  (s.rows().entry as { who: string; body: string }[]).filter(
    (e) => e.who === "learner"
  )

test("a send whose answer is lost goes again with the same id and is saved once", async ({
  page,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [question("Why?")], holdMs: 100 }))
  const ids: string[] = []
  let lost = true
  await page.route("**/api/lessons/l1/say", async (route) => {
    ids.push(JSON.parse(route.request().postData()!).id)
    if (lost) {
      lost = false
      await route.fetch() // the server has it, the page never hears
      await route.abort()
    } else await route.continue()
  })
  await page.goto(`${s.BASE}/lesson/l1`)
  const box = page.getByRole("textbox", { name: "Your message" })
  await box.fill("lost answer")
  await page.getByRole("button", { name: "Send" }).click()
  await expect.poll(() => ids.length).toBe(1)
  // The words stay in the box: the page does not know it was saved.
  await expect(page.locator("[data-entry]").first()).toContainText(
    "lost answer"
  )
  await expect(box).toHaveValue("lost answer")
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({
    timeout: 10_000,
  })
  await page.getByRole("button", { name: "Send" }).click()
  await expect(box).toHaveValue("")
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe(ids[0])
  expect(learnerEntries()).toHaveLength(1)
})

test("the same words from another page, and other words from this one, are new sends", async ({
  page,
  context,
}) => {
  await s.start()
  await s.connect(page)
  await s.seed(s.lessonSeed())
  s.fake().respondWith(tutor({ pieces: [text("ok")], holdMs: 50 }))
  const sendFrom = async (p: typeof page, words: string) => {
    const ids: string[] = []
    await p.route("**/api/lessons/l1/say", async (route) => {
      ids.push(JSON.parse(route.request().postData()!).id)
      await route.continue()
    })
    const box = p.getByRole("textbox", { name: "Your message" })
    await box.fill(words)
    await p.getByRole("button", { name: "Send" }).click()
    await expect(box).toHaveValue("")
    await expect(p.getByRole("button", { name: "Send" })).toBeVisible({
      timeout: 10_000,
    })
    return ids
  }
  await page.goto(`${s.BASE}/lesson/l1`)
  const first = await sendFrom(page, "same words")
  const other = await sendFrom(page, "other words")
  const second = await context.newPage()
  await second.goto(`${s.BASE}/lesson/l1`)
  const again = await sendFrom(second, "same words")
  expect(new Set([first[0], other[0], again[0]]).size).toBe(3)
  expect(
    learnerEntries().map((e) => (JSON.parse(e.body) as { text: string }).text)
  ).toEqual(["same words", "other words", "same words"])
})
