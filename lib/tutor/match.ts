// Whether a kept passage answers a query of `look_in_kept` (v2.4 decisions
// D20): every word of the query is in it, function words aside.

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー"
/** A letter or digit of a script that puts spaces between words. */
const WORD = `(?:(?![${CJK}])[\\p{L}\\p{N}])`

const SPACE_IN_CJK = new RegExp(`(?<=[${CJK}]) (?=[${CJK}])`, "gu")
const CJK_RUN = new RegExp(`[${CJK}]+`, "gu")
const LATIN_TERM = new RegExp(`${WORD}+(?:'\\p{L}+)?(?:\\+\\+|#)?`, "gu")

const FUNCTION_WORDS = new Set(
  [
    "a an the of in on at to for from by with and or but not no is are was were",
    "be been being am do does did how what why when where which who whom this",
    "that these those it its they them their there here as if then than so we",
    "you i he she his her our your my me us can could will would shall should",
    "may might must have has had about into over under between",
    "的 了 是 在 和 与 及 或 也 就 都 而 着 过 吗 呢 吧 啊 呀 么 之 其 这 那 个",
    "一 有 没 不 我 你 他 她 它 我们 你们 他们 这个 那个 什么 怎么 为什么 为何",
    "如何 哪 哪些 一个 一些 可以 会 能 要 把 被 对 于 从 到 向 跟 让 给 地 得 等",
  ]
    .join(" ")
    .split(" ")
)

const words = new Intl.Segmenter("zh", { granularity: "word" })

/** A query and a passage as they are compared. */
export function normalize(text: string): string {
  return (
    text
      .normalize("NFKC")
      .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "")
      .toLowerCase()
      // Accents of Latin letters only: folding every script turns ガ into カ.
      .normalize("NFD")
      .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
      .normalize("NFC")
      .replace(/[‘’‚‛ʼ′]/g, "'")
      .replace(/[‐‑‒–—−]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .replace(SPACE_IN_CJK, "")
  )
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** A whole word, or its -s or -es plural either way. */
function latin(term: string): (passage: string) => boolean {
  // `-es` only where English adds it: else "notes" would be a plural of "not".
  const takesEs = (stem: string) => /(?:s|x|z|ch|sh|o)$/.test(stem)
  const forms = [term, `${term}s`]
  if (takesEs(term)) forms.push(`${term}es`)
  const stems = [
    term.endsWith("s") ? term.slice(0, -1) : "",
    term.endsWith("es") && takesEs(term.slice(0, -2)) ? term.slice(0, -2) : "",
  ]
  forms.push(...stems.filter((s) => s && !FUNCTION_WORDS.has(s)))
  const found = new RegExp(
    `(?<!${WORD})(?:${forms.map(escaped).join("|")})(?!${WORD})`,
    "u"
  )
  return (passage) => found.test(passage)
}

/** The test of one query, or null when no word of it is left to look for. */
export function matcher(query: string) {
  const q = normalize(query)
  const terms: ((passage: string) => boolean)[] = []
  for (const [run] of q.matchAll(CJK_RUN))
    for (const { segment, isWordLike } of words.segment(run))
      if (isWordLike && !FUNCTION_WORDS.has(segment))
        terms.push((passage) => passage.includes(segment))
  for (const [word] of q.matchAll(LATIN_TERM)) {
    const term = word.replace(/'s$/, "")
    if (!FUNCTION_WORDS.has(term)) terms.push(latin(term))
  }
  if (!terms.length) return null
  return (text: string) => {
    const passage = normalize(text)
    if (!terms.every((has) => has(passage))) return null
    /** It holds the whole query as written. */
    return { whole: passage.includes(q) }
  }
}
