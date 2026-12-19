"use server"

import { headers } from "next/headers"
import { refresh } from "next/cache"
import { z } from "zod"

import { requireLearner } from "@/lib/auth/learner"
import { getChatGPT, rememberReturn } from "@/lib/chatgpt/app"
import { ConnectionUnavailable } from "@/lib/chatgpt/connection"
import { ProviderError } from "@/lib/chatgpt/errors"
import { appOrigin } from "@/lib/chatgpt/install"
import { saveHideTimer, saveSessionMinutes } from "@/lib/dal/settings"

const Minutes = z.union([
  z.literal(10),
  z.literal(15),
  z.literal(20),
  z.literal(30),
])

/** Today's length menu. The choice saves immediately (§9.4). */
export async function setSessionMinutes(minutes: unknown): Promise<void> {
  await requireLearner()
  await saveSessionMinutes(Minutes.parse(minutes))
  refresh()
}

/**
 * The player's *Hide timer* / *Show timer*. The frame updates locally, so
 * nothing is refreshed (§8.3).
 */
export async function setHideTimer(hide: unknown): Promise<void> {
  await requireLearner()
  await saveHideTimer(z.boolean().parse(hide))
}

// ---------------------------------------------------------------------------
// ChatGPT connection (spec FR-001–FR-005)

const Connect = z.discriminatedUnion("kind", [
  /** Continue with ChatGPT: a new account or workspace. */
  z.object({ kind: z.literal("new") }),
  /** A saved registration from the account picker. */
  z.object({ kind: z.literal("account"), registrationId: z.string() }),
  /** Allow plan usage on the active account. */
  z.object({ kind: z.literal("allow") }),
  /** Reconnect the active account. */
  z.object({ kind: z.literal("reconnect") }),
])

export type ConnectResult =
  /** Open ChatGPT at `url`. */
  | { status: "redirect"; url: string }
  /** Plato is on a server: show how to connect from the learner's computer. */
  | { status: "server" }
  /** A saved account became active without a trip to ChatGPT. */
  | { status: "switched" }

/**
 * Where ChatGPT sends the learner back to: v1.6's Settings page, or v2's
 * Connections tab. Only these two, so nothing can be sent anywhere else (v2
 * D51); T011 removes the first.
 */
const ReturnTo = z.enum(["/settings", "/settings/connections"])

/**
 * Starts a connection from the first-visit offer or Settings. A saved
 * account that still grants plan usage becomes active at once; anything
 * else goes to ChatGPT, which returns to `/auth/callback` (FR-002, FR-004).
 */
export async function connectChatGPT(input: unknown): Promise<ConnectResult> {
  await requireLearner()
  const req = Connect.parse(input)
  const returnTo = ReturnTo.parse(
    (input as { returnTo?: unknown } | null)?.returnTo ?? "/settings"
  )
  const chatgpt = getChatGPT()
  chatgpt.markOfferSeen()

  const registrations = chatgpt.status().registrations
  const activeId = chatgpt.activeRegistrationId()
  const registrationId =
    req.kind === "account"
      ? req.registrationId
      : req.kind === "new"
        ? undefined
        : activeId
  if (req.kind !== "account" && req.kind !== "new" && !activeId)
    throw new Error("No active ChatGPT account")
  const reg = registrations.find((r) => r.id === registrationId)
  if (registrationId !== undefined && !reg)
    throw new Error("Unknown ChatGPT account")

  if (req.kind === "account" && reg?.state === "connected") {
    chatgpt.activate(reg.id)
    refresh()
    return { status: "switched" }
  }

  const origin = appOrigin(await headers())
  if (!origin?.local || !origin.redirectUri) return { status: "server" }
  const { url, state } = chatgpt.beginAuthorization({
    redirectUri: origin.redirectUri,
    registrationId: reg?.id,
    enablePlanUsage: reg ? !reg.planUsage : undefined,
  })
  rememberReturn(state, `${origin.origin}${returnTo}`)
  return { status: "redirect", url }
}

export type EligibilityResult =
  "eligible" | "not_eligible" | "usage_limit" | "unavailable"

/**
 * *Check again* for a *Not eligible* account (FR-003): one minimal request
 * on its plan, which ChatGPT admits or refuses.
 */
export async function checkEligibility(): Promise<EligibilityResult> {
  await requireLearner()
  const chatgpt = getChatGPT()
  const id = chatgpt.activeRegistrationId()
  if (!id) return "unavailable"
  try {
    await chatgpt.respond(
      id,
      { input: [{ role: "user", content: "Reply with OK." }] },
      { recheck: true, signal: AbortSignal.timeout(60_000) }
    )
    return "eligible"
  } catch (e) {
    const reason =
      e instanceof ProviderError
        ? e.kind
        : e instanceof ConnectionUnavailable
          ? e.reason
          : null
    if (reason === null) throw e
    return reason === "not_eligible" || reason === "usage_limit"
      ? reason
      : "unavailable"
  } finally {
    refresh()
  }
}

/**
 * Disconnects the active account (FR-004). `revoked` is false when ChatGPT
 * did not confirm revocation, so the learner removes the grant there.
 */
export async function disconnectChatGPT(): Promise<{ revoked: boolean }> {
  await requireLearner()
  const { revoked } = await getChatGPT().disconnect()
  refresh()
  return { revoked }
}

/** *Not now* on the first-visit offer (FR-005). */
export async function dismissChatGPTOffer(): Promise<void> {
  await requireLearner()
  getChatGPT().markOfferSeen()
  refresh()
}

/** *Got it* on the first-use notice (FR-005, SC-001). */
export async function dismissPlanNotice(): Promise<void> {
  await requireLearner()
  getChatGPT().dismissPlanNotice()
  refresh()
}
