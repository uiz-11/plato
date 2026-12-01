import { randomBytes } from "node:crypto"
import { join } from "node:path"

// Preview grants (plan: In-app publication). The display check opens a
// build's draft through the preview route, which shows only a course a grant
// names, from the workspace the grant names: the URL never picks a folder.
// Grants live in this process's memory, so only its own runner can make one,
// and each ends with its check.

/** A grant outlives its check by no more than this, should `end` be missed. */
export const GRANT_MS = 10 * 60 * 1000

type Grant = {
  root: string
  courseId: string
  expiresAt: number
  /** What the preview derived from the draft, which holds still for a check. */
  memo: Map<string, unknown>
}

// On globalThis: the runner and the preview route are bundled separately.
const g = globalThis as { __platoPreviewGrants?: Map<string, Grant> }
const grants = (g.__platoPreviewGrants ??= new Map())

/** Lets the preview route show `courseId` from the content root `root`. */
export function grantPreview(
  root: string,
  courseId: string,
  now: number = Date.now()
): { token: string; end: () => void } {
  for (const [token, grant] of grants)
    if (grant.expiresAt <= now) grants.delete(token)
  const token = randomBytes(32).toString("base64url")
  grants.set(token, {
    root,
    courseId,
    expiresAt: now + GRANT_MS,
    memo: new Map(),
  })
  return { token, end: () => grants.delete(token) }
}

/**
 * The course folder a live grant shows, or null. `memo` keeps values for the
 * life of the grant: the draft does not change while it is checked, and
 * rendering it once spares the server's event loop on each later viewport.
 */
export function grantedCourseDir(
  token: string | undefined,
  courseId: string,
  now: number = Date.now()
): {
  root: string
  dir: string
  memo: <T>(key: string, load: () => T) => T
} | null {
  const grant = token ? grants.get(token) : undefined
  if (!grant || grant.courseId !== courseId || grant.expiresAt <= now)
    return null
  return {
    root: grant.root,
    dir: join(grant.root, "courses", courseId),
    memo: (key, load) => {
      if (!grant.memo.has(key)) grant.memo.set(key, load())
      return grant.memo.get(key) as ReturnType<typeof load>
    },
  }
}
