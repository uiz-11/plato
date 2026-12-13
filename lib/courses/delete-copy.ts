// The words of the delete dialogs (v1.4 wireframes C2–C5, C8, C9; D50–D53).
// Pure, so the dialog and its tests share them.

/** What the course dialog lists (D50), read with the page. */
export interface CourseDeletion {
  /** The request the course was built for; the delete acts on it (T011). */
  requestId: string
  /** The course's lessons in the catalog. */
  lessons: number
  /** Lessons the learner completed. */
  completed: number
  /** Whether the learner answered anything in the course. */
  answered: boolean
  /** The learner's notes on the course's answers. */
  notes: number
  /** Concepts with a review schedule. */
  concepts: number
  /** A build of the course is _Queued_, _Building_ or _Paused_. */
  building: boolean
}

/** What the request dialog says (D51). */
export interface RequestDeletion {
  requestId: string
  /** The request's full text, quoted under the title. */
  text: string
  /** The request has a build (any state); a _Not started_ one has none. */
  hasBuild: boolean
  /** Its build is _Queued_, _Building_ or _Paused_. */
  building: boolean
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`

export const COURSE_BUILD_LINE =
  "The build in progress is cancelled; usage already spent still counts."
export const REQUEST_BUILD_LINE =
  "The build is cancelled; usage already spent still counts."

/** C2's list, a zero line left out (C2 note 2). */
export function courseLines(d: CourseDeletion): string[] {
  const lines = [`Its ${count(d.lessons, "lesson")} and sources`]
  if (d.completed > 0)
    lines.push(
      `Your progress: ${d.completed} of ${d.lessons} lessons completed`
    )
  if (d.answered && d.notes > 0)
    lines.push(`Your answers and ${count(d.notes, "note")}`)
  else if (d.answered) lines.push("Your answers")
  else if (d.notes === 1) lines.push("Your note")
  else if (d.notes > 0) lines.push(`Your ${d.notes} notes`)
  if (d.concepts > 0)
    lines.push(`Reviews for its ${count(d.concepts, "concept")}`)
  return lines
}

export function courseTitle(title: string): string {
  return `Delete “${title}”?`
}

export const COURSE_LEAD =
  "The course and everything you've done in it will be deleted:"
export const COURSE_LAST =
  "This can't be undone. Building it again would use your ChatGPT plan."

export const REQUEST_TITLE = "Delete this request?"

/** C8's body, or the designer's for a request with no build (D51). */
export function requestBody(d: RequestDeletion): string {
  return d.hasBuild
    ? "The request and its build will be deleted. This can't be undone."
    : "The request will be deleted. This can't be undone."
}

export const COURSE_FAILED =
  "Couldn't delete the course. Check your connection to Plato and try again."
export const REQUEST_FAILED =
  "Couldn't delete the request. Check your connection to Plato and try again."

export function courseToast(title: string): string {
  return `Deleted “${title}”.`
}
export const REQUEST_TOAST = "Deleted the request."

/**
 * Removes this tab's draft and short-check keys for [courseId] (D53): keys
 * `plato:draft:<kind>:<courseId>:…` and `plato:short-check:<kind>:<courseId>:…`.
 * The course id must be the whole second part, so `<courseId>x` is kept.
 */
export function clearCourseKeys(storage: Storage, courseId: string): void {
  const doomed: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && namesCourse(key, courseId)) doomed.push(key)
  }
  for (const key of doomed) storage.removeItem(key)
}

export function namesCourse(key: string, courseId: string): boolean {
  for (const prefix of ["plato:draft:", "plato:short-check:"]) {
    if (!key.startsWith(prefix)) continue
    const parts = key.slice(prefix.length).split(":")
    return parts.length >= 3 && parts[1] === courseId
  }
  return false
}

/**
 * What a delete dialog does with the action's result (D52): `done` lands on
 * Library with the toast, also when it was gone already (`unavailable`, as
 * after another tab deleted it); anything else keeps the dialog open with the
 * error line and **Try again**. A thrown action is `failed` too.
 */
export function afterDelete(
  result: { ok: true } | { ok: false; reason: string } | "threw"
): "done" | "failed" {
  if (result === "threw") return "failed"
  return result.ok || result.reason === "unavailable" ? "done" : "failed"
}
