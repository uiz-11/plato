import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  citedBlocks,
  holdPassages,
  htmlToText,
  lessonPassages,
  passageFound,
  PASSAGES_PATH,
  passagesFile,
  quoteFound,
  recordPassages,
  UNCONFIRMED,
} from "./passages"
import { Workspace } from "./workspace"

// The passage record (tasks T016; v1.1 decisions D14–D17).

const PAGE = `<!doctype html><html><head><title>Tides</title>
<meta name="description" content="Most coasts see two high tides every lunar day.">
<meta name="keywords" content="secret keyword words about the tide"></head><body>
<style>.x{content:"a style rule about the tide"}</style>
<script>var s = "a script string about the tide"</script>
<!-- a comment sentence about the tide -->
<p hidden>a hidden paragraph about the tide</p>
<p>The football&rsquo;s pointed ends represent the bulges&mdash;which occur
  <a href="#">twice</a> a day, when the moon appears &quot;half full.&quot;</p>
<p>A lunar day lasts 24&nbsp;hours and 50 minutes.</p><p>The Sun matters too.</p>
<ul><li>First item</li><li>Second item</li></ul><p>the tide<b>-generating</b> force</p>
</body></html>`

describe("htmlToText", () => {
  const text = htmlToText(PAGE)

  it("keeps the readable text and the meta description", () => {
    for (const quote of [
      "The football’s pointed ends represent the bulges",
      "the bulges—which occur twice a day",
      'when the moon appears "half full."',
      "A lunar day lasts 24 hours and 50 minutes. The Sun matters too.",
      "two high tides every lunar day",
    ])
      expect(passageFound(quote, text), quote).toBe(true)
    expect(htmlToText("<pre>def f(x):\n    return x</pre>")).toBe(
      "def f(x):\n    return x"
    )
    // Inline tags do not split a word; block tags separate them.
    expect(text).toContain("the tide-generating force")
    expect(text).not.toContain("itemSecond")
  })

  it("drops what no reader sees", () => {
    for (const hidden of [
      "keyword",
      "style rule",
      "script",
      "comment",
      "hidden",
    ])
      expect(text).not.toContain(hidden)
  })
})

describe("quote matching", () => {
  const page =
    "A lunar day lasts 24 hours and 50 minutes, about 12.5 hours twice."

  it("matches whole words only", () => {
    expect(quoteFound("24 hours and 50 minutes", page)).toBe(true)
    expect(quoteFound("4 hours and 50 minutes", page)).toBe(false)
    expect(quoteFound("5 hours twice.", page)).toBe(false)
    expect(quoteFound("lunar day lasts 24 hours and 50 min", page)).toBe(false)
  })

  it("asks five words of a passage", () => {
    expect(quoteFound("lunar day lasts", page)).toBe(true)
    expect(passageFound("lunar day lasts 24", page)).toBe(false)
    expect(passageFound("A lunar day lasts 24", page)).toBe(true)
  })

  it("refuses a changed number, an ellipsis and joined fragments", () => {
    expect(passageFound("lasts 24 hours and 15 minutes", page)).toBe(false)
    expect(passageFound("A lunar day … and 50 minutes", page)).toBe(false)
    expect(passageFound("A lunar day lasts about 12.5 hours", page)).toBe(false)
  })

  it("ignores compatibility forms and invisible characters", () => {
    expect(
      passageFound("the first tide of the day", "The ﬁrst ti­de of the​ day")
    ).toBe(true)
  })
})

describe("recordPassages", () => {
  const text = "The Moon pulls the near side of the ocean into a bulge."
  const quote = "The Moon pulls the near side of the ocean"
  const sources = (id: string) => (id === "src-a" ? text : "")
  const base = "courses/c/lessons/l"

  let dir: string
  let ws: Workspace
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "plato-passages-"))
    ws = new Workspace(join(dir, "ws"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const put = (md: string, yaml = "id: l\n") => {
    ws.write(`${base}.md`, md)
    ws.write(`${base}.yaml`, yaml)
  }
  const list = (...entries: [at: string, source?: string][]) =>
    ws.write(
      passagesFile("l"),
      JSON.stringify(
        entries.map(([at, source = "src-a"]) => ({ at, source, quote }))
      )
    )
  const run = (start = false) => recordPassages(ws, "c", sources, { start })
  const labelled = () =>
    citedBlocks(ws.read(`${base}.md`), ws.read(`${base}.yaml`))
      .filter((b) => b.text.includes(UNCONFIRMED))
      .map((b) => b.text.replace(UNCONFIRMED, ""))

  it("keeps a found passage and labels only the other block, once", () => {
    put(
      "# T\n\nThe Moon raises a bulge. :cite[src-a]\n\nIt also does more. :cite[src-a]\n"
    )
    list(["The Moon raises a bulge."])
    expect(run(true)).toEqual({ recorded: 1, labelled: 1 })
    const once = ws.read(`${base}.md`)
    expect(labelled()).toEqual(["It also does more. :cite[src-a]"])
    expect(ws.read(passagesFile("l"))).toBe("[]\n")
    expect(run()).toEqual({ recorded: 0, labelled: 1 })
    expect(ws.read(`${base}.md`)).toBe(once)
  })

  it("labels a block missing any one of its sources, keeping both", () => {
    put("# T\n\nThe Moon raises a bulge of water. :cite[src-a,src-b]\n")
    list(
      ["The Moon raises a bulge of water."],
      ["The Moon raises a bulge of water.", "src-b"]
    )
    run(true)
    expect(ws.read(`${base}.md`)).toContain(
      `water. :cite[src-a,src-b]${UNCONFIRMED}`
    )
  })

  it("labels every cited block when nothing was listed", () => {
    put("# T\n\nOne claim. :cite[src-a]\n\nTwo claims. :cite[src-a]\n")
    expect(run(true).labelled).toBe(2)
  })

  it("matches an opening with a list marker and emphasis", () => {
    put(
      "# T\n\n- **Model setup.** Draw its **tide-generating effect** here. :cite[src-a]\n"
    )
    list(["- **Model setup.** Draw its tide-generating"])
    expect(run(true)).toEqual({ recorded: 1, labelled: 0 })
  })

  it("counts an opening of several blocks for none", () => {
    const same = "The Moon raises a bulge of water on"
    put(
      `# T\n\n${same} one side. :cite[src-a]\n\n${same} the other. :cite[src-a]\n`
    )
    list([same])
    expect(run(true)).toEqual({ recorded: 0, labelled: 2 })
  })

  it("forgets a passage when its block changes, until recorded again", () => {
    put("# T\n\nThe Moon raises a bulge of water. :cite[src-a]\n")
    list(["The Moon raises a bulge of water."])
    run(true)
    ws.write(
      `${base}.md`,
      "# T\n\nThe Moon raises two bulges of water. :cite[src-a]\n"
    )
    expect(run().labelled).toBe(1)
    list(["The Moon raises two bulges of water."])
    run()
    expect(ws.read(`${base}.md`)).not.toContain(UNCONFIRMED)
    expect(lessonPassages(ws, "c", "l")).toEqual([
      { at: "The Moon raises two bulges of water.", source: "src-a", quote },
    ])
  })

  it("keeps a passage through a change of citation or label markup", () => {
    put("# T\n\nThe Moon raises a bulge of water. :cite[src-a]\n")
    list(["The Moon raises a bulge of water."])
    run(true)
    ws.write(
      `${base}.md`,
      `# T\n\nThe Moon raises a bulge of water. :cite[src-a]${UNCONFIRMED}\n`
    )
    run()
    expect(ws.read(`${base}.md`)).not.toContain(UNCONFIRMED)
  })

  it("labels table cells and YAML fields, not headings or own labels", () => {
    put(
      [
        "# T",
        "## A heading :cite[src-a]",
        "| a | b |\n| - | - |\n| x | a cell :cite[src-a] |",
        ":uncertain[It may.] Then more. :cite[src-a]",
      ].join("\n\n") + "\n",
      "id: l\nwhyThisMatters: |-\n  Matters. :cite[src-a]\n"
    )
    expect(run(true).labelled).toBe(2)
    expect(ws.read(`${base}.md`)).toContain(
      `| x | a cell :cite[src-a]${UNCONFIRMED} |`
    )
    expect(ws.read(`${base}.md`)).toContain("## A heading :cite[src-a]\n")
    expect(ws.read(`${base}.yaml`)).toContain(
      `Matters. :cite[src-a]${UNCONFIRMED}`
    )
  })

  it("leaves a build without a record as written", () => {
    put("# T\n\nOne claim. :cite[src-a]\n")
    list(["One claim. :cite[src-a]"])
    expect(run()).toEqual({ recorded: 0, labelled: 0 })
    expect(ws.files().has(PASSAGES_PATH)).toBe(false)
    expect(ws.read(`${base}.md`)).not.toContain(UNCONFIRMED)
  })

  it("keeps what a list showed when a fix then rewrites it", () => {
    put(
      "# T\n\nThe Moon raises a bulge of water. :cite[src-a]\n\nA second claim to be rewritten. :cite[src-a]\n"
    )
    list(["The Moon raises a bulge of water."])
    expect(holdPassages(ws, "c", sources, { start: true })).toBe(1)
    expect(lessonPassages(ws, "c", "l")).toHaveLength(1)
    ws.write(passagesFile("l"), "[]")
    expect(run(true).labelled).toBe(1)
    expect(labelled()).toEqual(["A second claim to be rewritten. :cite[src-a]"])
  })

  it("does not give a held passage to a block rewritten past its opening", () => {
    const opening = "The Moon raises a bulge of water"
    put(`# T\n\n${opening} on one side. :cite[src-a]\n`)
    list([opening])
    holdPassages(ws, "c", sources, { start: true })
    // The fix keeps the opening and leaves the list alone.
    ws.write(`${base}.md`, `# T\n\n${opening} on both sides. :cite[src-a]\n`)
    expect(run(true).labelled).toBe(1)
  })

  it("holds nothing outside Write in a build without a record", () => {
    put("# T\n\nThe Moon raises a bulge of water. :cite[src-a]\n")
    list(["The Moon raises a bulge of water."])
    expect(holdPassages(ws, "c", sources)).toBe(0)
    expect(lessonPassages(ws, "c", "l")).toEqual([])
  })

  it("keeps the line break under a heading or directive when a label goes", () => {
    const claim = "The Moon raises a bulge of water. :cite[src-a]"
    for (const above of ["## Head\n\n", "::anchor{#a-x}\n", "A line.\n\n"]) {
      put(`# T\n\n${above}${UNCONFIRMED.trim()} ${claim}\n`)
      list(["The Moon raises a bulge of water."])
      run(true)
      expect(ws.read(`${base}.md`)).toBe(`# T\n\n${above}${claim}\n`)
    }
  })

  it("treats a label with those words on its own line as code's", () => {
    put(
      "# T\n\nThe Moon raises a bulge of water. :cite[src-a]\n:uncertain[not confirmed by the cited source]\n"
    )
    list(["The Moon raises a bulge of water."])
    run(true)
    expect(ws.read(`${base}.md`)).not.toContain("not confirmed")
  })

  it("does not fold the YAML's long lines", () => {
    const long = `${"A long field that goes on. ".repeat(5)}:cite[src-a]`
    put("# T\n", `id: l\nwhy: ${long}\n`)
    run(true)
    expect(ws.read(`${base}.yaml`)).toContain(`why: ${long}${UNCONFIRMED}`)
  })

  it("takes a malformed list as empty", () => {
    put("# T\n\nOne claim. :cite[src-a]\n")
    ws.write(passagesFile("l"), "- at: [unclosed")
    expect(run(true)).toEqual({ recorded: 0, labelled: 1 })
  })
})
