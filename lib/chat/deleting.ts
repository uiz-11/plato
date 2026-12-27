// Deleting a subject from its page (v2.3 decisions D24 to D27). Client-side; no
// server imports.

/** The body of the 404 that `deleteSubject` answers for a missing subject. */
const NO_SUBJECT = "No such subject"

/**
 * Asks Plato to delete the subject: the ids of its lessons when it is deleted,
 * none when it was already gone, null when it failed. The body is checked, so
 * a bare 404 from a server mid-update is a failure (D24, D25).
 */
export async function requestDelete(
  subjectId: string
): Promise<string[] | null> {
  try {
    const res = await fetch(
      `/api/subjects/${encodeURIComponent(subjectId)}/delete`,
      { method: "POST" }
    )
    const body = (await res.json()) as {
      deleted?: unknown
      lessonIds?: string[]
      error?: unknown
    }
    if (res.status === 200 && body.deleted === true) return body.lessonIds ?? []
    if (res.status === 404 && body.error === NO_SUBJECT) return []
    return null
  } catch {
    return null
  }
}

// While the subject's page deletes, it does not refresh itself: the delete
// wakes it, and it would draw the not-found page before it leaves (D26).
let holding = false
let skipped = false

export function holdRefreshes(): void {
  holding = true
}

/** Refreshes run again; true when one was skipped meanwhile. */
export function releaseRefreshes(): boolean {
  const missed = holding && skipped
  holding = false
  skipped = false
  return missed
}

/** Whether to skip a refresh now; the skip is remembered. */
export function skipRefresh(): boolean {
  if (holding) skipped = true
  return holding
}
