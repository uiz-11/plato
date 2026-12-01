import "server-only"

import { headers } from "next/headers"

import { requireLearner } from "@/lib/auth/learner"
import { getChatGPT } from "@/lib/chatgpt/app"
import type { ConnectionStatus } from "@/lib/chatgpt/connection"
import { appOrigin } from "@/lib/chatgpt/install"

export interface ConnectionView extends ConnectionStatus {
  /** Plato is on the learner's computer, so ChatGPT can return to it. */
  local: boolean
  /** The address the learner opened Plato at, for the server command. */
  hostname: string
}

/** The ChatGPT connection, for Settings and the shell's prompts (FR-001–FR-005). */
export async function getConnection(): Promise<ConnectionView> {
  await requireLearner()
  const origin = appOrigin(await headers())
  return {
    ...getChatGPT().status(),
    local: origin?.local ?? false,
    hostname: origin?.hostname ?? "",
  }
}
