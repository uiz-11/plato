// What Check's last attempt publishes unresolved (spec FR-017): instead of
// ending the build, code marks what the fixes could not clear. Pure edits of
// the draft's text, so the stage decides from them before it commits.

import { isMap, isScalar, isSeq, parseDocument, visit } from "yaml"

import { cites } from "./evidence"

/** The label code adds to a line whose source does not confirm it. */
export const UNCONFIRMED = " :uncertain[not confirmed by the cited source]"

/**
 * Labels every brief line citing `source` as uncertain: paragraph and list
 * lines, not headings, directives, table rows or code. `count` is 0 when no
 * line could carry the label (the source is cited only elsewhere).
 */
export function labelUncertain(
  md: string,
  source: string
): { md: string; count: number } {
  let count = 0
  let code = false
  const lines = md.split("\n").map((line) => {
    const t = line.trim()
    if (/^(```|~~~)/.test(t)) code = !code
    if (code || !cites(line, source) || /^(#|::|\||```|~~~)/.test(t))
      return line
    count++
    return line.includes(UNCONFIRMED) ? line : `${line.trimEnd()}${UNCONFIRMED}`
  })
  return { md: lines.join("\n"), count }
}

/**
 * Labels every lesson YAML text field citing `source` as uncertain, the
 * inline-field half of `labelUncertain`.
 */
export function labelUncertainYaml(
  yaml: string,
  source: string
): { yaml: string; count: number } {
  const doc = parseDocument(yaml)
  let count = 0
  visit(doc, {
    Scalar(_key, node) {
      if (
        !isScalar(node) ||
        typeof node.value !== "string" ||
        !cites(node.value, source)
      )
        return
      count++
      if (!node.value.includes(UNCONFIRMED))
        node.value = `${node.value.trimEnd()}${UNCONFIRMED}`
    },
  })
  return { yaml: count ? doc.toString() : yaml, count }
}

/** Sets `unresolved: true` on exercise `id` of a lesson YAML; null if absent. */
export function markUnresolved(yaml: string, id: string): string | null {
  const doc = parseDocument(yaml)
  const list = doc.get("exercises")
  if (!isSeq(list)) return null
  const item = list.items.find((x) => isMap(x) && x.get("id") === id)
  if (!isMap(item)) return null
  item.set("unresolved", true)
  return doc.toString()
}
