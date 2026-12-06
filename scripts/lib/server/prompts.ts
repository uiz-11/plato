// The questions `scripts/server/plato.sh` asks the operator (docs/v1.2/plan.md:
// First deploy). Answers go to the server on stdin, never as arguments.

import { createInterface } from "node:readline"

import { isValidTimeZone } from "@/lib/engine/day"

/** Prints `prompt` and resolves with the next line, or null at end of input. */
export type ReadLine = (prompt: string) => Promise<string | null>

/**
 * Reads lines from `input`, printing each prompt to `output`. One reader
 * serves every question, so piped answers are not lost between them.
 */
export function lineReader(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream
): ReadLine {
  let lines: AsyncIterator<string> | undefined
  return async (prompt) => {
    output.write(prompt)
    lines ??= createInterface({ input, terminal: false })[
      Symbol.asyncIterator
    ]()
    const next = await lines.next()
    return next.done ? null : next.value
  }
}

const TRIES = 3

/**
 * The learner's time zone for a first deploy (FR-014), checked as the app
 * checks `PLATO_TIME_ZONE` at start-up. An empty answer takes `suggested`.
 * Null after end of input or three unknown zones, so nothing changes.
 */
export async function askTimeZone(
  read: ReadLine,
  suggested: string,
  print: (line: string) => void
): Promise<string | null> {
  for (let i = 0; i < TRIES; i++) {
    const line = await read(`The learner's time zone [${suggested}]: `)
    if (line === null) return null
    const zone = line.trim() || suggested
    if (isValidTimeZone(zone)) return zone
    print(
      `Not a known time zone: "${zone}". Use an IANA name, such as Europe/Berlin.`
    )
  }
  return null
}

/** This computer's time zone, as the suggestion. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}
