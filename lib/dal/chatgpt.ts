import "server-only"

import { headers } from "next/headers"

import { requireLearner } from "@/lib/auth/learner"
import { getChatGPT } from "@/lib/chatgpt/app"
import type { ConnectionStatus } from "@/lib/chatgpt/connection"
import { appOrigin } from "@/lib/chatgpt/install"
import { buildBlock, type BuildBlock } from "@/lib/chatgpt/state"

export interface ConnectionView extends ConnectionStatus {
  /** Plato is on the learner's computer, so ChatGPT can return to it. */
  local: boolean
  /** The address the learner opened Plato at, for the server command. */
  hostname: string
  /**
   * The always-on service (`PLATO_SERVICE=1`) reached at an address other than
   * the computer's own: the card sends the learner to the Plato app on the
   * computer instead of starting or explaining a connection (FR-006).
   */
  atServiceAddress: boolean
}

/** The ChatGPT connection, for Settings and the shell's prompts (FR-001–FR-005). */
export async function getConnection(): Promise<ConnectionView> {
  await requireLearner()
  const origin = appOrigin(await headers())
  const local = origin?.local ?? false
  return {
    ...getChatGPT().status(),
    local,
    hostname: origin?.hostname ?? "",
    atServiceAddress: !local && process.env.PLATO_SERVICE === "1",
  }
}

/**
 * Why ChatGPT cannot build lessons and checkpoints now, or null (v1.2 FR-003,
 * D31). For pages that show an unbuilt part; it does not need the request.
 */
export function readBuildBlock(): BuildBlock | null {
  const { state, active } = getChatGPT().status()
  return buildBlock(state, active?.usageLimited ?? false)
}
