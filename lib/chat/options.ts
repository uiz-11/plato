// The options a question may come with (v3.2 FR-001, decisions D1 to D3).

import type { EntryKind } from "@/lib/db/schema"
import { widthOf } from "@/lib/diagram/width"

export const MIN_OPTIONS = 2
/** Not sure, which Plato adds, is not one of them. */
export const MAX_OPTIONS = 4
/** A Chinese character, a full-width mark or an emoji is 2 wide. */
export const OPTION_WIDTH = 40
/** What Plato adds after the options, in its two languages. */
export const NOT_SURE = ["Not sure", "不确定"] as const

export type CheckedOptions =
  { ok: true; options: string[] } | { ok: false; reason: string }

const no = (reason: string): CheckedOptions => ({ ok: false, reason })

const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/
/** Nothing a reader would see. */
const BLANK = /^[\s\p{Cc}\p{Cf}]*$/u

/** The options as they are saved, or what the teacher has to change. */
export function checkOptions(given: readonly string[]): CheckedOptions {
  if (given.length < MIN_OPTIONS || given.length > MAX_OPTIONS)
    return no(
      `Give ${MIN_OPTIONS} to ${MAX_OPTIONS} options, not ${given.length}. Plato adds "${NOT_SURE[0]}" itself.`
    )
  const options = given.map((o) => o.trim())
  for (const [i, option] of options.entries()) {
    const which = `Option ${i + 1}`
    if (BLANK.test(option)) return no(`${which} is empty.`)
    if (LINE_BREAK.test(option))
      return no(`${which} has a line break. Make it one line.`)
    const wide = widthOf(option)
    if (wide > OPTION_WIDTH)
      return no(
        `${which} is ${wide} wide, at most ${OPTION_WIDTH}. A Chinese character, a full-width mark or an emoji counts as 2. Make it shorter.`
      )
    if (NOT_SURE.some((n) => n.toLowerCase() === option.toLowerCase()))
      return no(
        `${which} is "${option}", which Plato adds itself. Leave it out.`
      )
    const same = options.indexOf(option)
    if (same < i)
      return no(`Options ${same + 1} and ${i + 1} are the same. Change one.`)
  }
  return { ok: true, options }
}

/**
 * What a chat's row is (D6). A question's options are a row of their own,
 * saved as a `question` whose body holds them, since the database takes no
 * other kind. Every reader of a chat's rows asks here, never the column.
 */
export function entryKind(row: {
  kind: EntryKind
  body: string
}): EntryKind | "options" {
  return row.kind === "question" && "options" in JSON.parse(row.body)
    ? "options"
    : row.kind
}

/** An entry as the page holds it, for what this works out. */
interface Shown {
  id: number
  who: "teacher" | "learner"
  kind: string
  [field: string]: unknown
}

/** How a question's options that were answered are shown. */
export interface Fold {
  /** The option pressed, `null` for Not sure; none after a typed answer. */
  pressed?: number | null
  /** The message's words, when it was a press. */
  said?: string
}

/**
 * For each `options` entry, how it is folded, or `null` while it is open:
 * open until a learner's message follows (v3.2 FR-003). The one pressed is
 * named by the first such message.
 */
export function foldsOf(entries: readonly Shown[]): Map<number, Fold | null> {
  const folds = new Map<number, Fold | null>()
  let next: Shown | null = null
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e.who === "learner") next = e
    if (e.kind !== "options") continue
    const press = next?.option as
      { entry: number; index: number | null } | undefined
    folds.set(
      e.id,
      next &&
        (press?.entry === e.id
          ? { pressed: press.index, said: String(next.text) }
          : {})
    )
  }
  return folds
}
