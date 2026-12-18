// Which of the tutor's lines survive a save by the learner (v2 D58). The
// tutor may replace only the lines it wrote; one the learner changed or
// removed is theirs or gone, and one left as it was stays the tutor's. T006
// settles how the two are told apart in general: if it differs, this changes.

/** The entries of `lines` that are still whole lines of `text`, in their order. */
export function keepTutorLines(lines: string[], text: string): string[] {
  const present = new Set(text.split("\n"))
  return lines.filter((line) => present.has(line))
}
