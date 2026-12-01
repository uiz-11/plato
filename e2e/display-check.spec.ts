import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test } from "@playwright/test"

import { displayCheck, startApp } from "../scripts/lib/display-check"
import { E2E_PASSCODE, locked } from "./auth"

// T21 (§11.4): the display check passes on the fixture courses, and fails on
// a copy of one whose brief has an inline formula too wide for the column.

const FIXTURES = join(import.meta.dirname, "fixtures/content")

let out: string
test.beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), "plato-e2e-screens-"))
})
test.afterEach(() => rmSync(out, { recursive: true, force: true }))

for (const courseId of ["how-encryption-works", "leap-years"])
  test(`the display check passes on ${courseId}`, async ({
    baseURL,
    browser,
  }) => {
    test.setTimeout(60_000)
    const result = await displayCheck({
      app: {
        baseURL: baseURL!,
        headers: { authorization: `Bearer ${E2E_PASSCODE}` },
      },
      courseId,
      outDir: out,
      browser,
    })
    expect(result.failures).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.items).toBeGreaterThan(0)
  })

// Display isolation (T009; plan: In-app publication).
test("without test hooks, the preview shows nothing but a granted draft", async () => {
  test.setTimeout(90_000)
  const app = await startApp({ contentDir: FIXTURES, testHooks: false })
  try {
    for (const query of ["", "?grant=guessed"]) {
      const res = await fetch(`${app.baseURL}/dev/preview/leap-years${query}`, {
        headers: app.headers,
        redirect: "manual",
      })
      expect(res.status).toBe(404)
    }
  } finally {
    await app.stop()
  }
})

test("the preview may load nothing from outside the app", async ({
  request,
}) => {
  const res = await request.get("/dev/preview/leap-years")
  expect(res.status()).toBe(200)
  const policy = res.headers()["content-security-policy"]
  expect(policy).toContain("default-src 'self'")
  expect(policy).toContain("connect-src 'self'")
  expect(policy).not.toContain("unsafe-eval")
})

test("the display check refuses and reports requests outside the app", async ({
  browser,
}) => {
  // A stand-in preview on one port asking for an image on another: a
  // different origin, so the browser must not fetch it.
  let fetched = 0
  const outside = createServer((_, res) => {
    fetched++
    res.writeHead(200, { "content-type": "image/png" }).end()
  }).listen(0, "127.0.0.1")
  const preview = createServer((_, res) => {
    const port = (outside.address() as AddressInfo).port
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<!doctype html><main><article data-display-item="l1/brief" data-display-label="Lesson 1 brief"><p>Text</p><img alt="" width="1" height="1" src="http://127.0.0.1:${port}/a.png"></article></main>`
      )
  }).listen(0, "127.0.0.1")
  try {
    await new Promise((r) => setTimeout(r, 50))
    const port = (preview.address() as AddressInfo).port
    const result = await displayCheck({
      app: { baseURL: `http://127.0.0.1:${port}`, headers: {} },
      courseId: "leap-years",
      outDir: null,
      browser,
    })
    expect(fetched).toBe(0)
    expect(
      result.failures
        .filter((f) => f.kind === "external")
        .map((f) => f.viewport)
    ).toEqual(["desktop", "phone"])
  } finally {
    outside.close()
    preview.close()
  }
})

test.describe("locked", () => {
  test.use(locked)
  test("the preview route is behind the passcode", async ({ page }) => {
    await page.goto("/dev/preview/leap-years")
    await expect(page).toHaveURL(/\/unlock\?next=/)
  })
})

test("the display check fails on an overflowing formula", async ({
  browser,
}) => {
  test.setTimeout(120_000)
  // A draft copy: the preview loads drafts with test hooks on.
  const content = mkdtempSync(join(tmpdir(), "plato-e2e-content-"))
  try {
    cpSync(
      join(FIXTURES, "courses/leap-years"),
      join(content, "courses/leap-years"),
      { recursive: true }
    )
    writeFileSync(join(content, "published.json"), '{ "courses": [] }\n')
    writeFileSync(join(content, "not-built.json"), "[]\n")
    // `\mathrm` has no break points, so the formula cannot wrap. The same
    // formula as display math scrolls inside its block, which is allowed:
    // only the inline one may be reported.
    const word = `\\mathrm{${"divisiblebyfourbutnotbyonehundred".repeat(4)}}`
    appendFileSync(
      join(content, "courses/leap-years/lessons/leap-rule.md"),
      `\nThe rule as one word: $${word}$.\n\n$$\n${word}\n$$\n`
    )

    const app = await startApp({ contentDir: content })
    try {
      const result = await displayCheck({
        app,
        courseId: "leap-years",
        outDir: out,
        browser,
      })
      expect(result.ok).toBe(false)
      for (const viewport of ["desktop", "phone"]) {
        const math = result.failures.filter(
          (f) => f.viewport === viewport && f.kind === "math"
        )
        expect(math).toHaveLength(1)
        expect(math[0]).toMatchObject({
          item: "leap-rule/brief",
          label: "Lesson 1 brief",
          detail: expect.stringContaining("sticks out"),
        })
        expect(existsSync(math[0].screenshot!)).toBe(true)
      }
      // Nothing else in the course is reported.
      expect(
        result.failures.every((f) => ["math", "page-scroll"].includes(f.kind))
      ).toBe(true)

      // Display math takes focus only while it scrolls: the wide formula
      // does, the fixture's own (which fits) does not.
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        extraHTTPHeaders: app.headers,
      })
      try {
        const page = await context.newPage()
        await page.goto(`${app.baseURL}/dev/preview/leap-years`)
        const brief = page.locator('[data-display-item="leap-rule/brief"]')
        const blocks = brief.locator(".katex-display")
        await expect(blocks.last()).toHaveAttribute("tabindex", "0")
        await expect(blocks.first()).not.toHaveAttribute("tabindex")
        // Each guess is shown as the Guess step shows it, too.
        await expect(
          page.locator('[data-display-item^="leap-rule/guess/"]')
        ).not.toHaveCount(0)
      } finally {
        await context.close()
      }
    } finally {
      await app.stop()
    }
  } finally {
    rmSync(content, { recursive: true, force: true })
  }
})
