import { expect, test, type Locator, type Page } from "@playwright/test"

import { serveV2 } from "./v2-harness"

// On a phone, at 390 and 320 px: Today's **Notes** link and the link that ends
// a failure sentence stay on one line, and a question keeps 16 px on each side.

test.setTimeout(120_000)
const s = serveV2(24)

const WORDS = {
  en: {
    name: "A very long subject name about service meshes, gateways and certificates",
    title: "How the proxy next to each program handles retries",
    notes: "Notes",
    links: ["Manage usage", "Open Settings"],
    actions: "ChatGPT actions",
    disconnect: "Disconnect",
    subjectActions: "Subject actions",
    deleteSubject: "Delete subject…",
  },
  zh: {
    name: "服务网格、网关和证书在一家大公司里从头到尾怎么用的入门课程以及常见问题",
    title: "边车代理怎样在每个程序旁边转发请求",
    notes: "笔记",
    links: ["管理用量", "去设置"],
    actions: "ChatGPT 操作",
    disconnect: "断开连接",
    subjectActions: "课程操作",
    deleteSubject: "删除课程…",
  },
} as const
type Lang = keyof typeof WORDS

/** How many lines the element's own first text is drawn on. */
const linesOf = (link: Locator) =>
  link.evaluate((el) => {
    const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!
    const r = document.createRange()
    r.selectNodeContents(text)
    return new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size
  })

/** Every failure that ends in a link: the note and the next lesson, or the next lesson alone. */
const subjects = (lang: Lang) =>
  (["usage_limit", "cannot_use"] as const).flatMap((failure) =>
    ["both", "next"].map((kind) => {
      const id = `${kind}-${failure}`
      const { name, title } = WORDS[lang]
      const ended = { id: `${id}-1`, number: 1, started: true, ended: true }
      return {
        id,
        name,
        points: [
          { id: `${id}-p1`, text: title, taughtDay: "2026-12-01" },
          { id: `${id}-p2`, text: title },
        ],
        lessons:
          kind === "both"
            ? [{ ...ended, title, afterFailure: failure }]
            : [
                { ...ended, title, note: "{}" },
                {
                  id: `${id}-2`,
                  number: 2,
                  title,
                  prepared: false,
                  prepareFailure: failure,
                },
              ],
      }
    })
  )

const setLanguage = (lang: Lang) =>
  s.write("UPDATE settings SET language = ?", lang)

for (const lang of ["en", "zh"] as const)
  test(`Notes and the links in Today's sentences stay on one line, ${lang} @phone`, async ({
    page,
  }) => {
    await s.start()
    await s.connect(page)
    s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = 1")
    const seeded = await s.seed({
      reset: true,
      seed: { subjects: subjects(lang) },
    })
    expect(seeded.status).toBe(200)
    setLanguage(lang)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(`${s.BASE}/`)
      const blocks = page.locator('[data-slot="subject-block"]')
      await expect(blocks).toHaveCount(4)
      for (const block of await blocks.all()) {
        // The name is cut, so it takes all the room it is given.
        expect(
          await block
            .getByRole("heading", { level: 2 })
            .evaluate((e) => e.scrollWidth > e.clientWidth)
        ).toBe(true)
        const notes = block.getByRole("link", { name: WORDS[lang].notes })
        expect(await linesOf(notes), `${width}: Notes`).toBe(1)
        expect((await notes.locator("svg").boundingBox())!.width).toBe(16)
        const right = (await notes.boundingBox())!
        expect(right.x + right.width).toBeLessThanOrEqual(width - 16 + 0.5)

        const sentence = block.locator('[data-slot="block-words"]')
        const link = sentence.getByRole("link")
        expect(WORDS[lang].links).toContain(
          await link.evaluate((e) => e.firstChild!.textContent)
        )
        expect(await linesOf(link), `${width}: the link`).toBe(1)
        // At every width of the sentence too, so it holds with any font: the
        // link moves as the sentence wraps, and is never on two lines.
        const places = new Set<string>()
        for (let w = 358; w >= 200; w -= 4) {
          await sentence.evaluate((e, px) => {
            e.style.width = `${px}px`
          }, w)
          expect(await linesOf(link), `sentence of ${w} px`).toBe(1)
          const b = (await link.boundingBox())!
          places.add(`${Math.round(b.x)} ${Math.round(b.y)}`)
        }
        expect(places.size).toBeGreaterThan(1)
      }
    }
  })

/** The open question keeps 16 px on each side, and is never wider than 320 px. */
async function keepsItsSides(page: Page) {
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toBeVisible()
  for (const [width, x, w] of [
    [390, 35, 320],
    [320, 16, 288],
  ]) {
    await page.setViewportSize({ width, height: 700 })
    await expect
      .poll(async () => {
        const b = (await dialog.boundingBox())!
        return [b.x, b.width]
      })
      .toEqual([x, w])
  }
}

for (const lang of ["en", "zh"] as const)
  test(`every question keeps its sides on a phone, ${lang} @phone`, async ({
    page,
  }) => {
    await s.start()
    setLanguage(lang)
    // The first visit's offer.
    await page.goto(`${s.BASE}/`)
    await keepsItsSides(page)

    // The plan's one-time notice.
    setLanguage("en")
    await s.connect(page)
    setLanguage(lang)
    await page.goto(`${s.BASE}/`)
    await keepsItsSides(page)
    s.write("UPDATE chatgpt_connection SET plan_notice_dismissed_at = 1")

    // Disconnect.
    await page.goto(`${s.BASE}/settings/connections`)
    await page.getByRole("button", { name: WORDS[lang].actions }).click()
    await page
      .getByRole("menuitem", { name: WORDS[lang].disconnect, exact: true })
      .click()
    await keepsItsSides(page)

    // Delete subject, with a name of several lines.
    const seeded = await s.seed({
      reset: true,
      seed: { subjects: subjects(lang) },
    })
    expect(seeded.status).toBe(200)
    setLanguage(lang)
    await page.goto(`${s.BASE}/subject/next-usage_limit`)
    await page.getByRole("button", { name: WORDS[lang].subjectActions }).click()
    await page
      .getByRole("menuitem", { name: WORDS[lang].deleteSubject })
      .click()
    await expect(page.getByRole("alertdialog")).toContainText(WORDS[lang].name)
    await keepsItsSides(page)

    // Fix your ChatGPT connection.
    const { status } = await s.seed(s.lessonSeed())
    expect(status).toBe(200)
    s.write("UPDATE chatgpt_connection SET active_registration_id = NULL")
    await page.goto(`${s.BASE}/`)
    await page
      .locator('[data-slot="subject-block"]')
      .getByRole("button")
      .click()
    await keepsItsSides(page)
  })
