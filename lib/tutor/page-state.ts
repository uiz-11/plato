// What the lesson's page knows, and what its box shows (v2 plan: A turn,
// Failures; wireframes A; decisions D16, D17). No imports from the server's
// side: the page runs in the browser.

export type Failure = "usage_limit" | "cannot_use" | "could_not_finish"

/** A source number of the lesson and what its panel shows (D125). */
export interface Cite {
  /** The number in this lesson, from 1. */
  n: number
  title: string
  site: string
  url: string
  passage: string
}

/** An entry as the stream sends it (`event: entry`). */
export interface EntryView {
  id: number
  who: "tutor" | "learner"
  kind: string
  clientId: string | null
  [field: string]: unknown
}

/** The last `event: state`. */
export interface StateView {
  writing: boolean
  callId: string | null
  failure: Failure | null
  ended: boolean
  closed: boolean
  subjectName: string | null
  number: number
  started: boolean
  /** For each fact id of the material, its source's number and panel (D125). */
  cites: Record<string, Cite>
}

export interface PageState<S = StateView> {
  /** Ordered by id; an id held twice is held once. */
  entries: readonly EntryView[]
  state: S
  /** No stream is open, after one was lost or the first try failed (D16). */
  lost: boolean
}

export type PageAction<S = StateView> =
  | { type: "entry"; entry: EntryView }
  /** A part of the chat from above what is held (v3 D42). */
  | { type: "earlier"; entries: readonly EntryView[] }
  | { type: "state"; state: S }
  | { type: "open" }
  | { type: "lost" }

export function lastEntryId(entries: readonly EntryView[]): number {
  return entries.length ? entries[entries.length - 1].id : 0
}

export function pageReducer<S = StateView>(
  s: PageState<S>,
  a: PageAction<S>
): PageState<S> {
  switch (a.type) {
    case "entry": {
      if (a.entry.id <= lastEntryId(s.entries)) {
        // Held already, or older than the last: ids only grow (D1).
        if (s.entries.some((e) => e.id === a.entry.id)) return s
        const entries = [...s.entries, a.entry].sort((x, y) => x.id - y.id)
        return { ...s, entries }
      }
      return { ...s, entries: [...s.entries, a.entry] }
    }
    case "earlier": {
      const top = s.entries[0]?.id ?? Infinity
      const above = a.entries.filter((e) => e.id < top)
      return above.length ? { ...s, entries: [...above, ...s.entries] } : s
    }
    case "state":
      return { ...s, state: a.state }
    case "open":
      return s.lost ? { ...s, lost: false } : s
    case "lost":
      return s.lost ? s : { ...s, lost: true }
  }
}

// ---------------------------------------------------------------------------
// Wireframes A: "Find the state from the top; the first row that fits holds."

export interface BoxInput {
  state: StateView
  lost: boolean
  /** What is in the box now. Spaces alone are not text. */
  draft: string
  /** A send is waiting for the server's answer. */
  sending: boolean
}

export type Line =
  | "plan"
  | "ended"
  | "unreachable"
  | "usage_limit"
  | "cannot_use"
  | "could_not_finish"

export interface BoxView {
  /** What the box holds: its text, its prompt, or "Writing…". */
  show: "text" | "prompt" | "writing" | "none"
  editable: boolean
  button: "send" | "send-off" | "stop" | "none"
  line: Line
  /** Which row of the table holds. */
  row: Line | "writing" | "text" | "empty"
}

export const hasText = (draft: string) => /\S/.test(draft)

export function boxView(i: BoxInput): BoxView {
  const text = hasText(i.draft)
  // The two rows of the table that the failures say "as in".
  const plain = (line: Line, row: BoxView["row"]): BoxView => ({
    show: text ? "text" : "prompt",
    editable: true,
    button: text && !i.sending ? "send" : "send-off",
    line,
    row,
  })
  if (i.state.ended)
    return {
      show: text ? "text" : "none",
      editable: false,
      button: text ? "send-off" : "none",
      line: "ended",
      row: "ended",
    }
  if (i.lost)
    return {
      show: text ? "text" : "prompt",
      editable: true,
      button: "send-off",
      line: "unreachable",
      row: "unreachable",
    }
  if (i.state.writing)
    return {
      show: text ? "text" : "writing",
      editable: false,
      button: "stop",
      line: "plan",
      row: "writing",
    }
  if (i.state.failure) return plain(i.state.failure, i.state.failure)
  return plain("plan", text ? "text" : "empty")
}
