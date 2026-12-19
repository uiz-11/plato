// v2 T003, D26: measures each printable ASCII character in the page's Geist at
// 14 px, in Chromium and in WebKit, and writes
//   lib/diagram/glyphs-webkit.json  WebKit's widths, which a unit test compares with the table
//   lib/diagram/glyphs.ts           the table: the largest of the three, rounded up to 0.1
// The third is Linux's Chromium, which CI runs and which gives each character a
// whole px: lib/diagram/glyphs-linux.json, written by this script with --linux.
//
// Run it again when the font changes, first in Linux, then on a Mac:
//   npm run build
//   PLATO_TEST_HOOKS=1 PLATO_PASSCODE=<20+ chars> HOSTNAME=0.0.0.0 PORT=<a free port> ... node .next/standalone/server.js
//   docker run --rm --ipc=host -v "$PWD":/plato -w /tmp -e PLATO_PASSCODE \
//     mcr.microsoft.com/playwright:v<the @playwright/test version>-noble sh -c \
//     'node /plato/scripts/diagram-glyphs-proxy.mjs <the port> & cp -r /plato/scripts /plato/package.json . &&
//      npm i -s @playwright/test@<the same> tsx &&
//      npx tsx scripts/diagram-glyphs.ts http://127.0.0.1:<the port> --linux /plato'
// (The proxy serves the Mac's Plato at 127.0.0.1 in the container, as the
// sign-in cookie is Secure and Chromium keeps it over http only for localhost.)
//   PLATO_PASSCODE=<the same> npx tsx scripts/diagram-glyphs.ts http://127.0.0.1:<the port>

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { chromium, webkit, type BrowserType } from "@playwright/test"

const base = process.argv[2]
// --linux <the repository>: measure Chromium only, for glyphs-linux.json.
const linux = process.argv[3] === "--linux" ? process.argv[4] : undefined
const passcode = process.env.PLATO_PASSCODE
if (!base || !passcode) {
  console.error(
    "Usage: PLATO_PASSCODE=<passcode> npx tsx scripts/diagram-glyphs.ts <Plato's address>"
  )
  process.exit(2)
}

/** Each character's advance between two n's, so that its kerning with letters counts. */
export async function measure(
  type: BrowserType
): Promise<{ version: string; px: number[] }> {
  const browser = await type.launch()
  try {
    const page = await browser.newPage()
    await page.goto(new URL("/unlock", base).href)
    await page.getByLabel("Passcode").fill(passcode!)
    await page.getByRole("button", { name: "Unlock" }).click()
    await page.waitForURL((u) => !u.pathname.startsWith("/unlock"))
    await page.goto(new URL("/test/diagrams", base).href)
    await page.locator("svg[data-diagram]").first().waitFor()
    // A string, so that nothing the TypeScript runner adds reaches the page.
    const px = (await page.evaluate(`(async () => {
      await document.fonts.ready
      const svg = document.querySelector("svg[data-diagram]")
      const text = document.createElementNS("http://www.w3.org/2000/svg", "text")
      svg.append(text)
      const width = function (s) {
        text.textContent = s
        return text.getComputedTextLength()
      }
      const out = []
      for (let c = 0x20; c <= 0x7e; c++) out.push(width("n" + String.fromCharCode(c) + "n") - width("nn"))
      text.remove()
      return out
    })()`)) as number[]
    return { version: browser.version(), px }
  } finally {
    await browser.close()
  }
}

async function main() {
  if (linux !== undefined) {
    const l = await measure(chromium)
    writeFileSync(
      join(linux, "lib", "diagram", "glyphs-linux.json"),
      JSON.stringify(
        {
          about:
            "D26: Linux Chromium's px for U+0020 to U+007E in Geist at 14 px. Written by scripts/diagram-glyphs.ts --linux, which says how to run it again.",
          chromium: l.version,
          px: l.px.map((v) => Math.round(v * 100) / 100),
        },
        null,
        2
      ) + "\n"
    )
    console.log(`Linux Chromium ${l.version}: wrote glyphs-linux.json`)
    return
  }
  const c = await measure(chromium)
  const w = await measure(webkit)
  const dir = join(import.meta.dirname, "..", "lib", "diagram")
  const l = JSON.parse(
    readFileSync(join(dir, "glyphs-linux.json"), "utf8")
  ) as { px: number[] }
  writeFileSync(
    join(dir, "glyphs-webkit.json"),
    JSON.stringify(
      {
        about:
          "D26: WebKit's px for U+0020 to U+007E in Geist at 14 px. Written by scripts/diagram-glyphs.ts, which says how to run it again.",
        webkit: w.version,
        px: w.px.map((v) => Math.round(v * 100) / 100),
      },
      null,
      2
    ) + "\n"
  )
  const table = c.px.map(
    (v, i) => Math.ceil(Math.max(v, w.px[i], l.px[i]) * 10 - 1e-9) / 10
  )
  const rows: string[] = []
  for (let i = 0; i < table.length; i += 8)
    rows.push(`  ${table.slice(i, i + 8).join(", ")},`)
  writeFileSync(
    join(dir, "glyphs.ts"),
    `// v2 T003, D26: px of each printable ASCII character (U+0020 to U+007E) in
// Geist at 14 px, the largest of Chromium's, WebKit's and Linux Chromium's,
// rounded up to 0.1. Written by scripts/diagram-glyphs.ts; do not edit by hand.
export const GLYPH_PX: readonly number[] = [
${rows.join("\n")}
]
`
  )
  console.log(
    `Chromium ${c.version}, WebKit ${w.version}: wrote glyphs.ts and glyphs-webkit.json`
  )
}

await main()
