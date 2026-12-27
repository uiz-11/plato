// What the tutor may put on the page (v2 plan: A turn; decisions D4–D7).
// Framework-free: a piece is checked here and nowhere else.

import { countText } from "./text-count"

export const MAX_TEXT = 4000
export const MAX_POINTS = 40
export const MAX_POINT_TEXT = 300
export const MAX_BOXES = 6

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

/**
 * What the `page` tool tells the model about a piece (D151). `checkPiece` is
 * the one that decides, so the two are written side by side and a test reads
 * one against the other: a field is named, typed and required here exactly as
 * it is checked below. The model is given no other name for a field.
 */
const WORDS = { type: "string", description: "Plain words, no markup" }
const LOOK = { type: "string", enum: ["focus", "quiet"] }
const POINT = {
  type: "string",
  description: "The id of the point of the subject this piece is about",
}
export const PIECE_SCHEMAS = [
  {
    type: "object",
    description: "Words to the learner",
    properties: {
      type: { type: "string", enum: ["text"] },
      text: { ...WORDS, description: `At most ${MAX_TEXT} characters` },
      point: POINT,
    },
    required: ["type", "text"],
  },
  {
    type: "object",
    description: "The one question that ends the turn",
    properties: {
      type: { type: "string", enum: ["question"] },
      text: { ...WORDS, description: `At most ${MAX_TEXT} characters` },
      point: POINT,
    },
    required: ["type", "text"],
  },
  {
    type: "object",
    description: "The points to teach, in order, with what is left out",
    properties: {
      type: { type: "string", enum: ["outline"] },
      points: {
        type: "array",
        minItems: 1,
        maxItems: MAX_POINTS,
        items: {
          type: "string",
          description: `One short line, at most ${MAX_POINT_TEXT} characters`,
        },
      },
      left_out: {
        type: "string",
        description: "One string (not a list) saying what is not taught",
      },
      minutes: { type: "number", description: "The lesson's length" },
      point: POINT,
    },
    required: ["type", "points", "left_out", "minutes"],
  },
  {
    type: "object",
    description: "Boxes and arrows",
    properties: {
      type: { type: "string", enum: ["diagram"] },
      boxes: {
        type: "array",
        minItems: 1,
        maxItems: MAX_BOXES,
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "Unique in the diagram" },
            words: WORDS,
            look: LOOK,
            small: {
              type: "object",
              description: "A smaller line under the box's words",
              properties: { words: WORDS, look: LOOK },
              required: ["words"],
            },
          },
          required: ["id", "words"],
        },
      },
      arrows: {
        type: "array",
        items: {
          type: "object",
          properties: {
            from: { type: "string", description: "A box id" },
            to: { type: "string", description: "A box id" },
            words: WORDS,
          },
          required: ["from", "to"],
        },
      },
      description: {
        type: "string",
        description:
          "The diagram told in words, for a reader who cannot see it",
      },
      point: POINT,
    },
    required: ["type", "boxes", "description"],
  },
] as const

export type Checked = { ok: true; piece: Piece } | { ok: false; reason: string }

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
        return refuse(`A ${raw.type} piece needs text (string, not empty)`)
      if (countText(text) > MAX_TEXT)
        return refuse(
          `A ${raw.type} piece's text (string) is over ${MAX_TEXT} characters`
        )
      return { ok: true, piece: { type: raw.type, text, ...about } }
    }
    case "outline": {
      const list = raw.points
      if (!Array.isArray(list) || list.length < 1 || list.length > MAX_POINTS)
        return refuse(
          `An outline needs points (array of 1 to ${MAX_POINTS} strings)`
        )
      for (const p of list)
        if (typeof p !== "string" || blank(p) || countText(p) > MAX_POINT_TEXT)
          return refuse(
            `Each of an outline's points (strings) is words of at most ${MAX_POINT_TEXT} characters`
          )
      if (typeof raw.left_out !== "string")
        return refuse("An outline needs left_out (string)")
      if (typeof raw.minutes !== "number" || !Number.isFinite(raw.minutes))
        return refuse("An outline needs minutes (number)")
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
      if (
        !Array.isArray(raw.boxes) ||
        raw.boxes.length < 1 ||
        raw.boxes.length > MAX_BOXES
      )
        return refuse(`A diagram needs boxes (array of 1 to ${MAX_BOXES})`)
      const boxes: Box[] = []
      const ids = new Set<string>()
      for (const b of raw.boxes) {
        if (!isRecord(b) || typeof b.id !== "string" || !b.id)
          return refuse("A box needs id (string)")
        if (ids.has(b.id)) return refuse("Two boxes have the same id")
        ids.add(b.id)
        if (typeof b.words !== "string" || blank(b.words))
          return refuse("A box needs words (string)")
        if (!look(b.look)) return refuse('A box\'s look is "focus" or "quiet"')
        const box: Box = { id: b.id, words: b.words as string }
        if (b.look) box.look = b.look
        if (b.small !== undefined) {
          if (!isRecord(b.small))
            return refuse("A box's small is an object with words (string)")
          if (typeof b.small.words !== "string" || blank(b.small.words))
            return refuse("A box's small needs words (string)")
          if (!look(b.small.look))
            return refuse('A small box\'s look is "focus" or "quiet"')
          box.small = { words: b.small.words as string }
          if (b.small.look) box.small.look = b.small.look
        }
        boxes.push(box)
      }
      if (raw.arrows !== undefined && !Array.isArray(raw.arrows))
        return refuse("A diagram's arrows is an array")
      const arrows: Arrow[] = []
      for (const a of raw.arrows ?? []) {
        if (
          !isRecord(a) ||
          typeof a.from !== "string" ||
          typeof a.to !== "string" ||
          !ids.has(a.from) ||
          !ids.has(a.to)
        )
          return refuse(
            "An arrow needs from and to (strings): ids of boxes of the diagram"
          )
        const arrow: Arrow = { from: a.from, to: a.to }
        if (a.words !== undefined) {
          if (typeof a.words !== "string" || blank(a.words))
            return refuse("An arrow's words is a string")
          arrow.words = a.words as string
        }
        arrows.push(arrow)
      }
      if (typeof raw.description !== "string" || blank(raw.description))
        return refuse("A diagram needs description (string)")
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
      return refuse(
        'A piece needs type: "text", "question", "outline" or "diagram"'
      )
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
