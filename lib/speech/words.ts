// The words of a chat that go to the speech model (v3.1 FR-004; plan: The
// words). Names from code come first, then other English words, the latest
// first in both.

import type { Nodes, Root } from "mdast"
import remarkMath from "remark-math"
import remarkParse from "remark-parse"
import { unified } from "unified"

import { remarkTables } from "@/lib/words/remark-tables"

export const MAX_WORDS = 50
/** Of them from blocks of code alone, also when places are left free (D26). */
export const MAX_BLOCK_WORDS = 10
/** A longer word is a hash or a key, not one anybody says. */
const MAX_LENGTH = 40

export interface Said {
  who: "tutor" | "learner"
  text: string
}

/** `name` is from code in a sentence, or looks like a name; `block` from a block. */
type Kind = "name" | "block" | "word"
type Found = [word: string, kind: Kind]

// Keywords and built-in words of the languages a teacher shows, which a model
// spells without help.
const KEYWORDS = new Set(
  `abstract and any arguments assert async await base bool boolean break byte
  case catch chan char class const constructor continue crate debugger declare
  def default defer del delete do double echo elif else end enum esac except
  export extends extern false final finally float fn for from func function
  global goto if impl implements import in include instanceof insert int
  interface into is lambda let long loop match mod module mut namespace new nil
  none nonlocal not null number object of or package pass private protected pub
  public raise readonly ref return select self set short signed static str
  string struct super switch symbol table then this throw throws trait true try
  type typeof undefined union unsafe unsigned update use using val values var
  void volatile where while with yield`.split(/\s+/)
)

// Read from the left, so that `//` in a string is no comment and a quote in a
// comment starts no string. In Rust a single quote also marks a lifetime, so
// only one character makes a literal there. `#[…]` and `#include` are code.
const commentsAndStrings = (single: string) =>
  new RegExp(
    [
      String.raw`"""[\s\S]*?"""|\'\'\'[\s\S]*?\'\'\'`,
      String.raw`"(?:\\.|[^"\\\n])*"`,
      single,
      String.raw`\`(?:\\.|[^\`\\])*\``,
      String.raw`\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->`,
      String.raw`(?:\/\/|(?<![^\s])(?:#(?![\[!]|(?:include|define|ifn?def|endif|pragma)\b)|--(?=\s))).*`,
    ].join("|"),
    "g"
  )
const ELSEWHERE = commentsAndStrings(String.raw`'(?:\\.|[^'\\\n])*'`)
const IN_RUST = commentsAndStrings(String.raw`'(?:\\[^'\n]+|[^'\\\n])'`)

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g
// A word, with what joins its parts: `main.rs`, `Vec::new`, `it's`, `e-mail`.
const WORD = String.raw`[A-Za-z0-9_]+(?:(?:::|[.'’-])[A-Za-z0-9_]+)*`
/** Words in a row, with only spaces between them. */
const ROW = new RegExp(`${WORD}(?:[ \\t]+${WORD})*`, "g")

const usable = (word: string) =>
  word.length > 1 && word.length <= MAX_LENGTH && /[A-Za-z]/.test(word)

/** An underscore, `::`, a dot or a capital inside, or a digit. */
const looksLikeName = (word: string) => /_|::|\.|.[A-Z]|[0-9]/.test(word)

const identifiers = (code: string) =>
  (code.match(IDENTIFIER) ?? []).filter(usable)

function ofBlock(code: string, lang: string, out: Found[]) {
  const skipped = /^(rust|rs)\b/i.test(lang) ? IN_RUST : ELSEWHERE
  for (const word of identifiers(code.replace(skipped, " ")))
    if (word.length >= 3 && !KEYWORDS.has(word.toLowerCase()))
      out.push([word, "block"])
}

/** Code inside a sentence: whole when short, such as `git stash`. */
function ofInline(code: string, out: Found[]) {
  const whole = code.trim()
  if (
    /^[^,\n]+$/.test(whole) &&
    whole.split(/\s+/).length <= 3 &&
    usable(whole)
  )
    out.push([whole, "name"])
  else for (const word of identifiers(whole)) out.push([word, "name"])
}

function ofPlain(text: string, who: Said["who"], out: Found[]) {
  for (const [row] of text.replace(/https?:\/\/[!-~]+/g, "；").matchAll(ROW)) {
    const words = row.split(/[ \t]+/)
    // Up to 3 in a row are one word; a longer row is a sentence. In the
    // learner's words a name stands for itself: a pasted error.
    const own = who === "learner" && words.some(looksLikeName)
    if (words.length <= 3 && !own && usable(row)) {
      out.push([row, "word"])
      continue
    }
    for (const word of words)
      if (!usable(word)) continue
      else if (looksLikeName(word))
        out.push([word, who === "learner" ? "name" : "word"])
      else if (words.length <= 3) out.push([word, "word"])
  }
}

const parser = unified().use(remarkParse).use(remarkMath).use(remarkTables)

function walk(node: Nodes, who: Said["who"], out: Found[]) {
  if (node.type === "code") ofBlock(node.value, node.lang ?? "", out)
  else if (node.type === "inlineCode") ofInline(node.value, out)
  else if (node.type === "text") ofPlain(node.value, who, out)
  else if ("children" in node)
    for (const child of node.children as Nodes[]) walk(child, who, out)
}

function found({ who, text }: Said): Found[] {
  const out: Found[] = []
  if (who === "tutor") {
    walk(parser.parse(text) as Root, who, out)
    return out
  }
  // The learner's words are not Markdown (`__init__` stays), but fences and
  // backquotes mark code there too.
  // Split at the fences: words, a fence's language, its code, words, …
  const parts = text.split(/```([^\n]*)\n?([\s\S]*?)```/)
  parts.forEach((part, i) => {
    if (i % 3 === 1) return
    if (i % 3 === 2) return ofBlock(part, parts[i - 1].trim(), out)
    part.split(/`([^`\n]+)`/).forEach((piece, j) => {
      if (j % 2) ofInline(piece, out)
      else ofPlain(piece, who, out)
    })
  })
  return out
}

/** At most 50 words of a chat, whose messages come oldest first. */
export function pickWords(messages: Said[]): string[] {
  // Each word once, spelled as the latest time.
  const spelled = new Map<string, string>()
  const names = new Map<string, "name" | "block">()
  const plain = new Set<string>()
  // Sets and maps keep the order of the first time: the latest comes first.
  for (let i = messages.length - 1; i >= 0; i--)
    for (const [word, kind] of found(messages[i]).reverse()) {
      const key = word.toLowerCase()
      if (!spelled.has(key)) spelled.set(key, word)
      if (kind === "word") plain.add(key)
      else if (kind === "name" || !names.has(key)) names.set(key, kind)
    }
  const chosen = new Set<string>()
  const take = (key: string) => {
    if (chosen.size < MAX_WORDS) chosen.add(key)
  }
  let blocks = 0
  for (const [key, kind] of names) {
    // One that a sentence holds too is not the block's alone.
    if (kind === "name" || plain.has(key)) take(key)
    else if (blocks < MAX_BLOCK_WORDS && chosen.size < MAX_WORDS) {
      blocks++
      take(key)
    }
  }
  for (const key of plain) if (!names.has(key)) take(key)
  return [
    ...[...names.keys()].filter((k) => chosen.has(k)),
    ...[...chosen].filter((k) => !names.has(k)),
  ].map((k) => spelled.get(k)!)
}
