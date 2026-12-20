import { describe, expect, it } from "vitest"

import { htmlToText, passageFound, quoteFound } from "./quotes"

// A page's text and quote matching, kept by the plan (What stays of the courses' code).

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
