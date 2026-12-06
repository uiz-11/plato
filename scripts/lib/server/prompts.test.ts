import { PassThrough } from "node:stream"

import { describe, expect, it } from "vitest"

import { askTimeZone, lineReader, type ReadLine } from "./prompts"

// The first deploy's time zone question (tasks T007; spec FR-014).

/** A reader that answers from `lines`, recording each prompt. */
function answers(lines: (string | null)[]) {
  const prompts: string[] = []
  const read: ReadLine = async (prompt) => {
    prompts.push(prompt)
    return lines.length ? lines.shift()! : null
  }
  return { read, prompts }
}

describe("askTimeZone", () => {
  it("takes a zone the app knows", async () => {
    const { read, prompts } = answers([" Europe/Berlin "])
    expect(await askTimeZone(read, "UTC", () => {})).toBe("Europe/Berlin")
    expect(prompts).toEqual(["The learner's time zone [UTC]: "])
  })

  it("takes the suggestion for an empty answer", async () => {
    const { read } = answers([""])
    expect(await askTimeZone(read, "Asia/Tokyo", () => {})).toBe("Asia/Tokyo")
  })

  it("asks again after an unknown zone", async () => {
    const printed: string[] = []
    const { read, prompts } = answers(["Mars/Olympus", "America/New_York"])
    expect(await askTimeZone(read, "UTC", (l) => printed.push(l))).toBe(
      "America/New_York"
    )
    expect(prompts).toHaveLength(2)
    expect(printed).toEqual([
      'Not a known time zone: "Mars/Olympus". Use an IANA name, such as Europe/Berlin.',
    ])
  })

  it("gives up after three unknown zones, or at end of input", async () => {
    const three = answers(["a", "b", "c", "UTC"])
    expect(await askTimeZone(three.read, "UTC", () => {})).toBeNull()
    expect(three.prompts).toHaveLength(3)
    expect(await askTimeZone(answers([]).read, "UTC", () => {})).toBeNull()
  })
})

describe("lineReader", () => {
  it("reads piped lines in turn, then null at end of input", async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const read = lineReader(input, output)
    input.end("first\nsecond\n")
    expect(await read("1? ")).toBe("first")
    expect(await read("2? ")).toBe("second")
    expect(await read("3? ")).toBeNull()
    expect(output.read()?.toString()).toBe("1? 2? 3? ")
  })
})
