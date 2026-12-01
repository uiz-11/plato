import "server-only"

import { getDb } from "@/lib/db/client"

import { ChatGPTConnection } from "./connection"
import { CredentialStore, credentialsDir } from "./credentials"
import { isReturnUrl } from "./install"
import { providerEndpoints } from "./provider"

// The app's one connection, kept on globalThis so dev reloads and separately
// bundled routes share its pending attempts and refresh locks.
const g = globalThis as {
  __platoChatgpt?: ChatGPTConnection
  __platoChatgptReturns?: Map<string, { url: string; at: number }>
}

/** The app's ChatGPT connection, over its database and credentials folder. */
export function getChatGPT(): ChatGPTConnection {
  g.__platoChatgpt ??= new ChatGPTConnection({
    db: getDb(),
    store: new CredentialStore(credentialsDir()),
    endpoints: providerEndpoints(),
  })
  return g.__platoChatgpt
}

/** As long as an authorization attempt stays valid (`connection.ts`). */
const RETURN_TTL_MS = 15 * 60 * 1000

/**
 * Where the callback sends the learner for an attempt. The callback arrives
 * on `127.0.0.1`, which may not carry the passcode cookie set on
 * `localhost`, so it returns the learner to the address they started from.
 */
export function rememberReturn(state: string, url: string): void {
  const returns = (g.__platoChatgptReturns ??= new Map())
  const cutoff = Date.now() - RETURN_TTL_MS
  for (const [k, v] of returns) if (v.at < cutoff) returns.delete(k)
  if (isReturnUrl(url)) returns.set(state, { url, at: Date.now() })
}

/** The return address for `state`, once. */
export function takeReturn(state: string | null): string | null {
  if (!state) return null
  const entry = g.__platoChatgptReturns?.get(state)
  g.__platoChatgptReturns?.delete(state)
  return entry && entry.at >= Date.now() - RETURN_TTL_MS ? entry.url : null
}
