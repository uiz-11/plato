import { GLYPH_PX } from "./glyphs"

// v2 T003, D25 and D26: how wide a diagram's words are, by the characters a
// reader sees. Settings' 2,000 characters are counted elsewhere (countChars),
// by code point.

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" })

/** The characters a reader sees (grapheme clusters). */
export function characters(text: string): string[] {
  return Array.from(segmenter.segment(text), (s) => s.segment)
}

const WIDE_SCRIPT =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Script=Bopomofo}/u
// Full-width marks: CJK symbols and punctuation, and the full-width forms.
const FULL_WIDTH = /[\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u
const EMOJI = /\p{Emoji_Presentation}|\ufe0f|\u20e3/u

type Kind = "wide" | "emoji" | "other"

function kindOf(ch: string): Kind {
  if (EMOJI.test(ch)) return "emoji"
  if (WIDE_SCRIPT.test(ch) || FULL_WIDTH.test(ch)) return "wide"
  return "other"
}

/**
 * D25: 2 for a Chinese, Japanese or Korean character, a full-width mark or an
 * emoji, whatever it is made of; 1 for every other character.
 */
export function widthOf(text: string): number {
  let n = 0
  for (const ch of characters(text)) n += kindOf(ch) === "other" ? 1 : 2
  return n
}

/** The widest words a box (16) and a small box (8) may have (plan, Diagrams). */
export const BOX_WORDS = 16
export const SMALL_WORDS = 8

/** D26: px for characters Plato has no number for, emoji included. */
export const OTHER_PX = 19
/** D26: px for a Chinese, Japanese or Korean character or a full-width mark. */
export const WIDE_PX = 14

function asciiPx(ch: string): number | undefined {
  const code = ch.length === 1 ? ch.charCodeAt(0) : -1
  if (code >= 0x20 && code <= 0x7e) return GLYPH_PX[code - 0x20]
  return undefined
}

/**
 * D26: the room the words take, in px of 14 px Geist, from the table and never
 * from the browser, so the server and every browser lay out alike. A letter
 * with an accent counts as its letter.
 */
export function pxOf(text: string): number {
  let px = 0
  for (const ch of characters(text)) {
    const kind = kindOf(ch)
    if (kind === "wide") px += WIDE_PX
    else if (kind === "emoji") px += OTHER_PX
    else
      px +=
        asciiPx(ch) ??
        asciiPx(ch.normalize("NFD").replace(/\p{M}/gu, "")) ??
        OTHER_PX
  }
  return Math.round(px * 10) / 10
}
