import { createServer } from "node:http"

import { expect, test } from "@playwright/test"

import { serveV2, tutor } from "./v2-harness"

// v2 T007: a source number and its panel (wireframes E), and preparing through
// the built server (plan: Preparing; D113 to D128). The cases of the steps
// themselves are in lib/tutor/prepare.test.ts.

test.setTimeout(120_000)
const s = serveV2(11)

const withSource = (extra: object = {}) =>
  s.lessonSeed({
    entries: [
      {
        who: "tutor",
        kind: "text",
        text: "A proxy sits between two programs [f1]. Nothing here is from a made-up id [f9].",
      },
      { who: "tutor", kind: "question", text: "Ready?" },
    ],
    material: "A proxy passes traffic between programs.",
    ...extra,
  })

test("a source number opens its panel; closing it keeps the page where it was and puts focus back on the number @phone", async ({
  page,
  isMobile,
}) => {
  await s.start()
  await s.connect(page)
  expect((await s.seed(withSource())).status).toBe(200)
  await page.goto(`${s.BASE}/lesson/l1`)
  const mark = page.getByRole("button", { name: "Source 1" })
  await expect(mark).toBeVisible()
  // The id that is not in the material is gone, and so is the bracket text.
  await expect(page.getByText("f9")).toHaveCount(0)
  await expect(page.getByText("[f1]")).toHaveCount(0)
  const scrolled = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("*")].map((e) => e.scrollTop).join(",")
    )
  const before = await scrolled()
  await mark.click()
  const panel = page.getByRole("dialog")
  await expect(panel).toBeVisible()
  await expect(panel).toContainText("Source 1")
  await expect(panel).toContainText("Source of l1")
  await expect(panel).toContainText(
    "Quote of A proxy passes traffic between programs."
  )
  const link = panel.getByRole("link", { name: "Open example.test" })
  await expect(link).toHaveAttribute("href", "https://example.test/l1")
  await expect(link).toHaveAttribute("target", "_blank")
  await expect(link).toHaveAttribute("rel", /noopener/)
  if (isMobile) {
    // A sheet, at most 70% of the screen high.
    const box = (await panel.boundingBox())!
    const height = page.viewportSize()!.height
    expect(box.height).toBeLessThanOrEqual(height * 0.7 + 1)
  } else {
    // Measured when its opening animation is over.
    await expect
      .poll(async () => Math.round((await panel.boundingBox())!.width))
      .toBe(360)
  }
  await page.keyboard.press("Escape")
  await expect(panel).toBeHidden()
  await expect(mark).toBeFocused()
  expect(await scrolled()).toBe(before)
  // The close button does the same.
  await mark.click()
  await panel.getByRole("button", { name: "Close" }).click()
  await expect(panel).toBeHidden()
  await expect(mark).toBeFocused()
})

test("preparing: a page at a private address is not fetched, and the lesson goes on with no source number, the tutor told so @phone", async ({
  page,
}) => {
  let hits = 0
  const local = createServer((_req, res) => {
    hits += 1
    res.end("A proxy sits between two programs and passes their traffic along.")
  })
  await new Promise<void>((r) => local.listen(0, "127.0.0.1", r))
  try {
    const port = (local.address() as { port: number }).port
    await s.start({ PLATO_NO_PREPARE: "0" })
    await s.connect(page)
    expect(
      (
        await s.seed(
          s.lessonSeed({
            prepared: false,
            entries: [{ who: "tutor", kind: "text", text: "Hello" }],
          })
        )
      ).status
    ).toBe(200)
    s.fake().respondWith({
      text: JSON.stringify({
        pages: [{ url: `http://127.0.0.1:${port}/page`, title: "Local" }],
      }),
    })
    await s.post("/api/test/worker")
    await expect.poll(() => s.rows().lesson[0].prepared_at).not.toBeNull()
    expect(hits).toBe(0)
    expect(s.rows().lesson[0].material).toBeNull()
    expect(s.prepareCalls("find_pages")).toBe(1)
    expect(s.prepareCalls("facts_from_pages")).toBe(0)
    // The tutor is told, in the lesson's next call.
    s.fake().respondWith(tutor({ pieces: [{ type: "question", text: "ok?" }] }))
    await page.goto(`${s.BASE}/lesson/l1`)
    await page.getByRole("textbox", { name: "Your message" }).fill("hi")
    await page.getByRole("button", { name: "Send" }).click()
    await expect.poll(() => s.calls()).toBe(1)
    expect(
      JSON.stringify(s.fake().requestsTo("/v1/responses").at(-1)!.body)
    ).toContain("This lesson has no sources")
    await expect(page.getByRole("button", { name: /^Source / })).toHaveCount(0)
  } finally {
    await new Promise((r) => local.close(r))
  }
})
