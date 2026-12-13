// What the *Edit request…* dialog was opened on and which button it offers
// (v1.5 D41, wireframes table B). Framework-free, so the dialog can redraw
// its button for a changed build (B6) with the server's own rule.

import type { BuildState } from "@/lib/builder/types"

/**
 * What the dialog was opened on (D41): the request's latest outline build as
 * the page rendered it, or all null for a request with no build.
 */
export interface EditSeen {
  buildId: string | null
  state: BuildState | null
  /** Any of the build's stages has `attempts > 0` (plan: Started). */
  started: boolean
}

/** What the dialog's button does for a state (wireframes, table B). */
export type EditOffer = "save" | "rebuild"

/** A request with no build, or whose builds were all cancelled (D43). */
export const NO_BUILD: EditSeen = { buildId: null, state: null, started: false }

/**
 * Which button **Edit request…** offers (wireframes, table B), or null when
 * it is not offered: while _Building_ or pausing, once _Done_, or once the
 * request's outline published.
 */
export function editOffer(
  seen: EditSeen,
  published: boolean
): EditOffer | null {
  if (published) return null
  switch (seen.state) {
    case null:
      return "save"
    case "queued":
    case "paused":
      return seen.started ? "rebuild" : "save"
    case "not_built":
      return "rebuild"
    default:
      return null
  }
}
