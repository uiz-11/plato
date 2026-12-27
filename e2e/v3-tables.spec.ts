import { expect, test, type Page } from "@playwright/test"

import { axe } from "./audit"
import { locked } from "./auth"
import { AUTH, chatServer, newChat } from "./v3-harness"

// v3 FR-004, tables in the teacher's answers: the built server, the scripted
// teacher, and the chat page, at the two widths of a phone.

test.use(locked)
test.use({ extraHTTPHeaders: AUTH })

const server = chatServer()

const long =
  "The content is on the heap: push_str adds to its end, and it is freed when the value leaves its scope."
const eight = [1, 2, 3, 4, 5, 6, 7, 8]
const row = (...cells: (string | number)[]) => `| ${cells.join(" | ")} |`
const TWO = [row("Type", "What it is"), row("---", "---")]
  .concat(row("**String**", long), row("Vec", "a row of elements"))
  .join("\n")
const WIDE = [
  row(...eight.map((n) => `Column ${n}`)),
  row(...eight.map(() => "---")),
  row(...eight.map((n) => `internationalization${n}`)),
].join("\n")
const MARKED = [
  row("Code", "Formula"),
  row("---", "---"),
  row("`let a: Vec<u8> = Vec::new();`", "$$O(n \\log n)$$"),
  row("a\\|b", "x", "one cell more"),
].join("\n")

/** A step that hangs is named in the log, long before the test's own limit. */
const step = <T>(name: string, body: () => Promise<T>, timeout = 5_000) =>
  test.step(name, body, { timeout })

/** Sends one message, which the scripted teacher answers with the tables. */
async function answered(page: Page) {
  server.world.script([
    {
      steps: [TWO, WIDE, MARKED].map((text) => ({
        tool: "write_page",
        args: { type: "text", text },
      })),
    },
  ])
  const { url } = await step("start Plato", () => server.start(), 10_000)
  const id = await step("make a chat", () => newChat(url, "table-subject"))
  await step("open the chat", () => page.goto(`${url}/chat/${id}`))
  await step("send a message", async () => {
    const box = page.getByRole("textbox", { name: "Your message" })
    await box.fill("Compare them")
    await page.getByRole("button", { name: "Send" }).click()
  })
  await step("show the answer", async () => {
    await expect(page.locator(".plato-table")).toHaveCount(3)
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
  })
  return { url }
}

const frame = (page: Page, n: number) => page.locator(".plato-table").nth(n)

/** How far a box's content reaches past it, sideways. */
const past = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const el = document.querySelector(s)!
    return el.scrollWidth - el.clientWidth
  }, selector)

for (const width of [320, 392])
  for (const colorScheme of ["light", "dark"] as const)
    test(`tables at ${width} px, ${colorScheme}: every cell whole, the page still @webkit`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme })
      await answered(page)

      await step("measure the page", async () => {
        expect(await past(page, "html")).toBe(0)
        expect(await past(page, "[data-slot=chat-entries]")).toBe(0)
      })

      // Two columns fit, the long sentence on several lines.
      await step("measure two columns", async () => {
        const two = await frame(page, 0).evaluate((el) => {
          const cells = [...el.querySelectorAll("th, td")]
          const edge = el.getBoundingClientRect()
          return {
            scrolls: el.scrollWidth > el.clientWidth,
            focusable: el.getAttribute("tabindex"),
            inside: cells.every((c) => {
              const r = c.getBoundingClientRect()
              return r.left >= edge.left - 1 && r.right <= edge.right + 1
            }),
            narrowest: Math.min(
              ...[...el.querySelectorAll("th > div, td > div")].map(
                (d) => d.getBoundingClientRect().width
              )
            ),
            sentence: cells[3].getBoundingClientRect().height,
          }
        })
        expect(two.scrolls).toBe(false)
        expect(two.focusable).toBeNull()
        expect(two.inside).toBe(true)
        expect(two.narrowest).toBeGreaterThanOrEqual(56)
        expect(two.sentence).toBeGreaterThan(60)
      })

      // Eight columns scroll to the last one, by themselves; no word is broken.
      await step("scroll eight columns", async () => {
        const wide = frame(page, 1)
        await expect(wide).toHaveAttribute("tabindex", "0")
        const last = wide.locator("td").last()
        await expect(last).not.toBeInViewport()
        expect(
          await last
            .locator("div")
            .evaluate((d) => d.getBoundingClientRect().height)
        ).toBeLessThan(30)
        await wide.evaluate((el) => el.scrollTo(el.scrollWidth, 0))
        await expect(last).toBeInViewport({ ratio: 0.99 })
        expect(await past(page, "html")).toBe(0)
      })

      // Code, a formula, \| and a cell more than the header.
      await step("read the marked cells", async () => {
        const marked = frame(page, 2)
        await expect(marked.locator("code")).toHaveText(
          "let a: Vec<u8> = Vec::new();"
        )
        // A short formula is on one line, however narrow its column.
        await expect(marked.locator(".katex")).toBeVisible()
        expect(
          await marked
            .locator(".katex")
            .evaluate((k) => k.closest("div")!.getBoundingClientRect().height)
        ).toBeLessThan(35)
        await expect(marked.locator("tr").last().locator("td")).toHaveText([
          "a|b",
          "x",
          "one cell more",
        ])
      })

      await step("check with axe", async () =>
        expect(await axe(page)).toEqual([])
      )
    })

test("a table that came piece by piece is the one a reload shows", async ({
  page,
}) => {
  await answered(page)
  // A server's HTML and the page's own write a style in different letters:
  // both are read back as the browser writes it.
  const tables = () =>
    page.locator(".plato-table").evaluateAll((all) =>
      all.map((t) => {
        const copy = t.cloneNode(true) as HTMLElement
        for (const el of copy.querySelectorAll<HTMLElement>("[style]"))
          el.setAttribute("style", el.style.cssText)
        return copy.innerHTML
      })
    )
  const streamed = await tables()
  await page.reload()
  await expect(page.locator(".plato-table")).toHaveCount(3)
  await expect.poll(tables).toEqual(streamed)
})
