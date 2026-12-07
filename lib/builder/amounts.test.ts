import { describe, expect, it } from "vitest"

import { runFixtureBuild } from "@/scripts/lib/builder-eval"

import { unescapedAmounts } from "./amounts"
import { writeGate } from "./gates"

// Unescaped amounts (T015; decisions D6, D8).

const quoted = (markdown: string) =>
  unescapedAmounts(markdown).map((a) => a.text)

describe("unescapedAmounts", () => {
  it.each([
    "5% of $100 is $5",
    "It costs $100.",
    "$5 and $10",
    "$5-$10",
    "costs $100-$200",
    "($5)/($10)",
    "**$5** and **$6**",
    "US$5 and US$10",
    "$.50 and $.75",
    "$-5 and $-10",
    "$$5 and $$10",
    "\\\\$5 and \\\\$6",
    "$100 is\n$5",
    "pay $5, then $x$",
    ":general[5% of $100 is $5]",
    "| $1 | $2 |\n|---|---|\n| a | b |",
    "Priced in US$ or $.50 each.",
    "The US$ fell by $-5 today.",
    // GFM leaves the text around a bare URL without positions.
    "The fee is $5 [or see http://example.com] now.",
    "[See $5 and www.irs.gov]",
    "A coin is worth $.05/$.10.",
    "US$ 100 today is US$ 163 later.",
    "R$\u00a050 or R$ 80.",
    "swings of $-5/$-10 a day",
    "$5-$-10",
    "Buy at $5/$.50 each",
    "Intro.\n\n$$5 off today.\n\n:general[Then it costs $10 and $20.]",
    ":general[The fee [is $5, per www.irs.gov] now.]",
  ])("refuses %j", (markdown) => {
    expect(quoted(markdown)).not.toEqual([])
  })

  it.each([
    "5% of \\$100 is \\$5",
    ":general[It costs \\$100.]",
    "$2^{128}$",
    "$30 / 0.2422$",
    "$-5$ and $.5x$",
    "$n$-1 of $x$ 5 tries",
    "$n$ 2 of them",
    "`$5 and $10`",
    "```\n$5\n```",
    "$$\n100 \\times 1.05\n$$",
    "A dollar sign: $.",
    "[a page](https://example.com/?price=$5)",
    '::figure{src="x.svg" alt="A $5 note"}',
  ])("accepts %j", (markdown) => {
    expect(quoted(markdown)).toEqual([])
  })

  it("lets no way of pairing two amounts through", () => {
    const amounts = ["$5", "$.50", "$-5", "$1,000", "US$5"]
    const joins = ["/", "-", " - ", "–", " and ", " to ", ", ", ")(", "\n"]
    const missed = amounts.flatMap((a) =>
      amounts.flatMap((b) =>
        joins
          .map((join) => `Pay ${a}${join}${b} now.`)
          .filter((s) => !unescapedAmounts(s).length)
      )
    )
    expect(missed).toEqual([])
  })

  it("reports both amounts that pair into one span", () => {
    expect(quoted("pay $100 a year and only $5 monthly")).toEqual([
      "$100 a year and only $5 ",
      "$5 monthly",
    ])
  })

  it("quotes from the dollar that precedes the number", () => {
    expect(quoted("The US$ fell by $-5 today.")).toEqual(["$-5 today."])
  })

  it("names the line and quotes the passage", () => {
    expect(unescapedAmounts("One.\n\nTwo costs $5.")).toEqual([
      { line: 3, text: "$5." },
    ])
  })
})

describe("writeGate and amounts", () => {
  it("reports every amount, also beside a file that fails validation", async () => {
    const r = await runFixtureBuild("leap-years")
    try {
      const { ws } = r
      const json = (name: string) => JSON.parse(ws.read(`stages/${name}.json`))
      const { courseId } = json("course")
      const expectations = {
        courseId,
        requestId: "unused",
        kq: json("key-questions"),
        scope: json("scope"),
        sources: json("sources"),
      }
      const base = `courses/${courseId}`
      const append = (path: string, text: string) =>
        ws.write(`${base}/${path}`, `${ws.read(`${base}/${path}`)}${text}`)
      const replace = (path: string, from: RegExp, to: string) =>
        ws.write(
          `${base}/${path}`,
          ws.read(`${base}/${path}`).replace(from, to)
        )

      append("lessons/leap-rule.md", "\n:general[It costs $5.]\n")
      replace(
        "lessons/leap-rule.yaml",
        /^whyThisMatters:/m,
        "whyThisMatters: It is worth $5.\nunused:"
      )
      const broken = writeGate(ws, expectations).map((p) => p.message)
      // The lesson YAML no longer parses, so only its brief is read.
      expect(broken.some((m) => m.startsWith("lessons/leap-rule.md"))).toBe(
        true
      )
      expect(broken.filter((m) => m.includes("unescaped amount"))).toHaveLength(
        1
      )
      expect(broken.length).toBeGreaterThan(1)

      replace("lessons/leap-rule.yaml", /^unused:[^\n]*(\n {2}[^\n]*)*\n/m, "")
      replace("course.yaml", /^title: .*$/m, "title: What $5 buys")
      const problems = writeGate(ws, expectations).filter((p) =>
        p.message.includes("unescaped amount")
      )
      // The brief and the field; the plain-text title keeps its `$`.
      expect(problems.map((p) => p.files)).toEqual([
        [`${base}/lessons/leap-rule.md`],
        [`${base}/lessons/leap-rule.yaml`],
      ])
      expect(problems[1]!.message).toContain("whyThisMatters")
      expect(problems[1]!.message).toContain("\\$100")

      // Inside `$…$` the dollar of `\$` closes the formula (D7). With no
      // number after it, the validator is what refuses it.
      append("lessons/leap-rule.md", "\n:general[So $x = \\$y$ holds.]\n")
      expect(unescapedAmounts("So $x = \\$y$ holds.")).toEqual([])
      expect(
        writeGate(ws, expectations).some((p) =>
          p.message.includes("math does not render")
        )
      ).toBe(true)
    } finally {
      r.close()
    }
  }, 60_000)
})
