// What the tutor may put on the page (v2 plan: A turn; decisions D4–D7).
// Framework-free: a piece is checked here and nowhere else.

export const MAX_TEXT = 4000
export const MAX_POINTS = 40
export const MAX_POINT_TEXT = 300
export const MAX_BOXES = 6
export const BOX_WIDTH = 16
export const SMALL_BOX_WIDTH = 8

export type Look = "focus" | "quiet"

export interface Box {
  id: string
  words: string
  look?: Look
  small?: { words: string; look?: Look }
}
export interface Arrow {
  from: string
  to: string
  words?: string
}

export type Piece =
  | { type: "text"; text: string; point?: string }
  | { type: "question"; text: string; point?: string }
  | {
      type: "diagram"
      boxes: Box[]
      arrows: Arrow[]
      description: string
      point?: string
    }
  | {
      type: "outline"
      points: string[]
      left_out: string
      minutes: number
      point?: string
    }

export type Checked = { ok: true; piece: Piece } | { ok: false; reason: string }

/**
 * Length as Settings counts it (D5): Unicode code points, a line break
 * (`\r\n`, `\r` or `\n`) as one.
 */
export function countChars(text: string): number {
  let n = 0
  for (const _ of text.replace(/\r\n|\r/g, "\n")) n++
  return n
}

/** A Chinese character is 2, a Latin letter, digit, space or mark 1 (plan: Diagrams). */
export function widthOf(words: string): number {
  let w = 0
  for (const ch of words) {
    const c = ch.codePointAt(0)!
    w +=
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      (c >= 0x20000 && c <= 0x3fffd)
        ? 2
        : 1
  }
  return w
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const blank = (s: string) => !/\S/.test(s)

const refuse = (reason: string): Checked => ({ ok: false, reason })

function look(v: unknown): v is Look | undefined {
  return v === undefined || v === "focus" || v === "quiet"
}

/**
 * Returns the piece to save, or why it is refused (D5). `points` are the ids
 * of the subject's points. Fields it does not know are dropped.
 */
export function checkPiece(raw: unknown, points: ReadonlySet<string>): Checked {
  if (!isRecord(raw)) return refuse("A piece must be an object")
  let point: string | undefined
  if (raw.point !== undefined) {
    if (typeof raw.point !== "string" || !points.has(raw.point))
      return refuse("The piece is about a point that is not in the subject")
    point = raw.point
  }
  const about = point === undefined ? {} : { point }
  switch (raw.type) {
    case "text":
    case "question": {
      const text = raw.text
      if (typeof text !== "string" || blank(text))
        return refuse(`A ${raw.type} piece has no words`)
      if (countChars(text) > MAX_TEXT)
        return refuse(`A ${raw.type} piece is over ${MAX_TEXT} characters`)
      return { ok: true, piece: { type: raw.type, text, ...about } }
    }
    case "outline": {
      const list = raw.points
      if (!Array.isArray(list) || list.length < 1 || list.length > MAX_POINTS)
        return refuse(`An outline has 1 to ${MAX_POINTS} points`)
      for (const p of list)
        if (typeof p !== "string" || blank(p) || countChars(p) > MAX_POINT_TEXT)
          return refuse(
            `Each point of an outline is words of at most ${MAX_POINT_TEXT} characters`
          )
      if (typeof raw.left_out !== "string")
        return refuse("An outline says what is left out")
      if (typeof raw.minutes !== "number" || !Number.isFinite(raw.minutes))
        return refuse("An outline gives the lesson's length in minutes")
      return {
        ok: true,
        piece: {
          type: "outline",
          points: list as string[],
          left_out: raw.left_out,
          minutes: raw.minutes,
          ...about,
        },
      }
    }
    case "diagram": {
      if (!Array.isArray(raw.boxes) || raw.boxes.length < 1)
        return refuse("A diagram has 1 to 6 boxes")
      if (raw.boxes.length > MAX_BOXES)
        return refuse("A diagram has 1 to 6 boxes")
      const boxes: Box[] = []
      const ids = new Set<string>()
      for (const b of raw.boxes) {
        if (!isRecord(b) || typeof b.id !== "string" || !b.id)
          return refuse("A box has an id")
        if (ids.has(b.id)) return refuse("Two boxes have the same id")
        ids.add(b.id)
        if (typeof b.words !== "string" || blank(b.words))
          return refuse("A box has no words")
        if (!look(b.look)) return refuse("A box's look is focus or quiet")
        const box: Box = { id: b.id, words: b.words as string }
        if (b.look) box.look = b.look
        if (b.small !== undefined) {
          if (!isRecord(b.small)) return refuse("A small box is an object")
          if (typeof b.small.words !== "string" || blank(b.small.words))
            return refuse("A small box has no words")
          if (!look(b.small.look))
            return refuse("A small box's look is focus or quiet")
          box.small = { words: b.small.words as string }
          if (b.small.look) box.small.look = b.small.look
        }
        boxes.push(box)
      }
      const arrows: Arrow[] = []
      for (const a of Array.isArray(raw.arrows) ? raw.arrows : []) {
        if (
          !isRecord(a) ||
          typeof a.from !== "string" ||
          typeof a.to !== "string" ||
          !ids.has(a.from) ||
          !ids.has(a.to)
        )
          return refuse("An arrow goes between two boxes of the diagram")
        const arrow: Arrow = { from: a.from, to: a.to }
        if (a.words !== undefined) {
          if (typeof a.words !== "string" || blank(a.words))
            return refuse("An arrow's words are words")
          arrow.words = a.words as string
        }
        arrows.push(arrow)
      }
      if (typeof raw.description !== "string" || blank(raw.description))
        return refuse("A diagram has a description")
      return {
        ok: true,
        piece: {
          type: "diagram",
          boxes,
          arrows,
          description: raw.description,
          ...about,
        },
      }
    }
    default:
      return refuse("A piece is text, question, diagram or outline")
  }
}

// ---------------------------------------------------------------------------
// Cutting pieces out of the streamed arguments of the `page` tool (D4).

/**
 * Follows the JSON text of `{"pieces":[ ... ], ...}` as it arrives and
 * returns each element of `pieces` once its closing bracket has come. A piece
 * whose JSON does not parse is returned as `{ unreadable: text }` so that it
 * is refused and the rest goes on.
 */
export class PieceScanner {
  private depth = 0
  private inString = false
  private escaped = false
  private key = "" // the key being read at depth 1, or the last one read
  private keyBuf = ""
  private readingKey = false
  private inPieces = false
  private start = -1
  private text = ""

  /** Feeds more arguments text; returns the pieces that this chunk finished. */
  push(chunk: string): unknown[] {
    const out: unknown[] = []
    for (const ch of chunk) {
      const at = this.text.length
      this.text += ch
      if (this.inString) {
        if (this.escaped) this.escaped = false
        else if (ch === "\\") this.escaped = true
        else if (ch === '"') {
          this.inString = false
          if (this.readingKey) {
            this.readingKey = false
            this.key = this.keyBuf
          }
        } else if (this.readingKey) this.keyBuf += ch
        continue
      }
      if (ch === '"') {
        this.inString = true
        if (this.depth === 1) {
          this.readingKey = true
          this.keyBuf = ""
        }
        continue
      }
      if (ch === "{" || ch === "[") {
        this.depth++
        if (ch === "[" && this.depth === 2 && this.key === "pieces")
          this.inPieces = true
        else if (this.inPieces && this.depth === 3) this.start = at
        continue
      }
      if (ch === "}" || ch === "]") {
        if (this.inPieces && this.depth === 3 && this.start >= 0) {
          const piece = this.text.slice(this.start, at + 1)
          this.start = -1
          try {
            out.push(JSON.parse(piece))
          } catch {
            out.push({ unreadable: piece })
          }
        }
        if (ch === "]" && this.depth === 2) this.inPieces = false
        this.depth--
      }
    }
    return out
  }

  /** The whole text so far, for reading the other fields once it is done. */
  all(): string {
    return this.text
  }
}
