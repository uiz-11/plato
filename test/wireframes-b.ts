import { readFileSync } from "node:fs"
import { join } from "node:path"

// v2.1 B of the wireframes' details page, read the same way by every test that
// checks words against it (T001's list test, T004's phone words test).

const PAGE = join(process.cwd(), "docs/v2.1/wireframes/details.html")

export type Row = { section: string; kind: string; en: string; zh: string }

const strip = (s: string) =>
  s
    .replace(/<span class="n">[\s\S]*?<\/span>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()

/** Every row of B1 to B15 on the page. */
export function rowsOfB(): Row[] {
  const html = readFileSync(PAGE, "utf8")
  const rows: Row[] = []
  for (const part of html
    .split(/<h3 id="(B\d+)">/)
    .slice(1)
    .reduce<[string, string][]>(
      (acc, x, i, all) => (i % 2 === 0 ? [...acc, [x, all[i + 1]]] : acc),
      []
    )) {
    const [section, body] = part
    const table = body.split(/<h[23]/)[0]
    for (const tr of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(
        (c) => strip(c[1])
      )
      if (cells[0] === "English") continue
      rows.push({ section, en: cells[0], zh: cells[1], kind: cells[2] ?? "" })
    }
  }
  return rows
}
