import { readFileSync } from "node:fs"
import { join } from "node:path"

// v2.1 B of the wireframes' details page, read the same way by every test that
// checks words against it (T001's list test, T004's phone words test). Later
// releases' word lists are read by `rowsOfWordLists`, for the list test.

const PAGE = join(process.cwd(), "docs/v2.1/wireframes/details.html")

/**
 * The word lists of later releases, each a table under its own heading on its
 * details page, named here one by one (a new release adds a line). Each table
 * has the columns English, 中文 and Kind, as B does.
 */
const LATER_LISTS = [
  {
    section: "v2.3 D",
    page: "docs/v2.3/wireframes/details.html",
    heading: "<h2>D. Words",
  },
]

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

/** The rows of one release's word list: the first table after its heading. */
function rowsOfList(l: (typeof LATER_LISTS)[number]): Row[] {
  const html = readFileSync(join(process.cwd(), l.page), "utf8")
  const at = html.indexOf(l.heading)
  if (at < 0) throw new Error(`${l.page}: no ${l.heading}`)
  const part = html.slice(at + l.heading.length).split(/<h[23]/)[0]
  const table = part.slice(part.indexOf("<table"), part.indexOf("</table>"))
  const rows: Row[] = []
  for (const tr of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(
      (c) => strip(c[1])
    )
    if (cells[0] === "English") continue
    rows.push({
      section: l.section,
      en: cells[0],
      zh: cells[1],
      kind: cells[2] ?? "",
    })
  }
  if (rows.length === 0)
    throw new Error(`${l.page}: no rows under ${l.heading}`)
  return rows
}

/** B, then every later release's word list. */
export function rowsOfWordLists(): Row[] {
  return [...rowsOfB(), ...LATER_LISTS.flatMap(rowsOfList)]
}
