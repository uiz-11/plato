// The one count of a text's length for what the tutor knows (v2 D53): the
// page, the server and the worker all run this file, so a text that fits in
// one fits in the others. A line break of any kind is one character, and a
// character is a code point, so 懂 and 𠮷 are one each and an emoji made of
// several code points is several. No import: the page loads it too.

/** What each of the two texts may hold. */
export const MEMORY_LIMIT = 2000

/** The text with every line break as `\n`, which is how it is stored. */
export function storedText(text: string): string {
  return text.replace(/\r\n?/g, "\n")
}

/** How many characters `text` counts as. */
export function countText(text: string): number {
  return Array.from(storedText(text)).length
}
