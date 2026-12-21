// A sentence of the list that holds a link (v2.1 D24, D29): the page draws the
// link itself, so the sentence is cut around the link's own words from the
// list. A sentence that does not hold them is refused: it would lose its link.

/** The text before and after the link's words in `sentence`. */
export function aroundLink(
  sentence: string,
  link: string
): [before: string, after: string] {
  const at = sentence.indexOf(link)
  if (at < 0) throw new Error(`"${sentence}" has no "${link}"`)
  return [sentence.slice(0, at), sentence.slice(at + link.length)]
}

/** A sentence that ends with the link's words, without them (and the space before). */
export function beforeEndLink(sentence: string, link: string): string {
  if (!sentence.endsWith(link))
    throw new Error(`"${sentence}" does not end with "${link}"`)
  return sentence.slice(0, -link.length)
}
