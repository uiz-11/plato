// The checkpoint result's grouping (v1.3 D54, WF-K1): pure, so the rule that
// decides where an exercise is listed has a unit test of its own.

/**
 * The lesson an exercise is listed under: the later, in the module's order,
 * of the lessons that teach the concepts it tests (K-a). `fallback` is the
 * lesson the exercise is filed on, used when no concept is found.
 */
export function laterLesson(
  moduleLessons: readonly string[],
  lessonOfConcept: ReadonlyMap<string, string>,
  concepts: readonly string[],
  fallback: string
): string {
  let at = -1
  for (const c of concepts) {
    const lesson = lessonOfConcept.get(c)
    if (lesson === undefined) continue
    at = Math.max(at, moduleLessons.indexOf(lesson))
  }
  return at < 0 ? fallback : moduleLessons[at]!
}

export interface ResultGroup<T> {
  lessonId: string
  rows: T[]
  right: number
}

/**
 * `rows` (in the order asked) grouped by lesson in the module's order, wrong
 * ones first and each part in the order asked (K1 note 1). A lesson with no
 * row is not listed.
 */
export function groupByLesson<T extends { lessonId: string; right: boolean }>(
  moduleLessons: readonly string[],
  rows: readonly T[]
): ResultGroup<T>[] {
  return moduleLessons.flatMap((lessonId) => {
    const own = rows.filter((r) => r.lessonId === lessonId)
    if (own.length === 0) return []
    return [
      {
        lessonId,
        rows: [...own.filter((r) => !r.right), ...own.filter((r) => r.right)],
        right: own.filter((r) => r.right).length,
      },
    ]
  })
}

/** "three" for 3, up to ten, then the digits (D57). */
export function countWord(n: number): string {
  return (
    [
      "no",
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
      "nine",
      "ten",
    ][n] ?? String(n)
  )
}

/** The line under a result with a miss (K1 note 3); null when all were right. */
export function nextLine(misses: number): string | null {
  if (misses <= 0) return null
  return misses === 1
    ? "The idea behind the one you missed comes back in your reviews."
    : `The ideas behind the ${countWord(misses)} you missed come back in your reviews.`
}
