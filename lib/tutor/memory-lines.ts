// Which of the tutor's lines survive a save by the learner (v2 D58, D100). The
// tutor may replace only the lines it wrote; one the learner changed or
// removed is theirs or gone, and one left as it was stays the tutor's.

/**
 * The entries of `lines` that are still whole lines of `text`, in their order.
 * Each line of the text matches one entry at most, so a line the tutor wrote
 * twice stays twice only if it is in the text twice. A blank line is nothing.
 */
export function keepTutorLines(lines: string[], text: string): string[] {
  const left = new Map<string, number>()
  for (const line of text.split("\n"))
    if (line.trim() !== "") left.set(line, (left.get(line) ?? 0) + 1)
  return lines.filter((line) => {
    const n = left.get(line) ?? 0
    if (n === 0) return false
    left.set(line, n - 1)
    return true
  })
}
