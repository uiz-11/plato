import { readFileSync } from "node:fs"
import { join } from "node:path"

// v2.1 B of the wireframes' details page, read the same way by every test that
// checks words against it (T001's list test, T004's phone words test). Later
// releases' word lists are read by `rowsOfWordLists`, for the list test. The
// pages are kept in test/fixtures/wireframes as they were when each was built.

const PAGE = join(process.cwd(), "test/fixtures/wireframes/v2.1.html")

/**
 * The word lists of later releases, each a table under its own heading on its
 * details page, named here one by one (a new release adds a line). Each table
 * has the columns English, 中文 and Kind, as B does.
 */
const LATER_LISTS: {
  section: string
  page: string
  heading: string
  /**
   * The list has a second table, of names a screen reader says, with no Kind
   * column: its rows that are not "As today" are buttons (v3 D60).
   */
  names?: boolean
}[] = [
  {
    section: "v2.3 D",
    page: "test/fixtures/wireframes/v2.3.html",
    heading: "<h2>D. Words",
  },
  {
    section: "v3 F",
    page: "test/fixtures/wireframes/v3.html",
    heading: "<h2>F. Words",
    names: true,
  },
  {
    section: "v3.1 F",
    page: "test/fixtures/wireframes/v3.1.html",
    heading: "<h2>F. Words",
    names: true,
  },
  {
    section: "v3.2 F",
    page: "test/fixtures/wireframes/v3.2.html",
    heading: "<h2>F. Words",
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
    // v3.1 F: the time stands beside the word, not in the line.
    .replace(/ \(then the time, 0:08\)$/, "")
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

/** The cells of each row of a table, the header row left out. */
function cellsOf(table: string): string[][] {
  return [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map((tr) =>
      [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) =>
        strip(c[1])
      )
    )
    .filter((cells) => cells[0] !== "English")
}

/** The rows of one release's word list: the tables after its heading. */
function rowsOfList(l: (typeof LATER_LISTS)[number]): Row[] {
  const html = readFileSync(join(process.cwd(), l.page), "utf8")
  const at = html.indexOf(l.heading)
  if (at < 0) throw new Error(`${l.page}: no ${l.heading}`)
  // The names' table has a heading of its own, one level down.
  const part = html
    .slice(at + l.heading.length)
    .split(l.names ? /<h2/ : /<h[23]/)[0]
  const tables = part.match(/<table[\s\S]*?<\/table>/g) ?? []
  const row = ([en, zh]: string[], kind: string) => ({
    section: l.section,
    en,
    zh,
    kind,
  })
  const rows = cellsOf(tables[0] ?? "").map((c) => row(c, c[2] ?? ""))
  if (rows.length === 0)
    throw new Error(`${l.page}: no rows under ${l.heading}`)
  if (!l.names) return rows
  const names = cellsOf(tables[1] ?? "")
    .filter((c) => c[2] !== "As today")
    .map((c) => row(c, "Button"))
  if (names.length === 0)
    throw new Error(`${l.page}: no names under ${l.heading}`)
  return [...rows, ...names]
}

/** B, then every later release's word list. */
export function rowsOfWordLists(): Row[] {
  return [...rowsOfB(), ...LATER_LISTS.flatMap(rowsOfList)]
}
