import "server-only"

import { getDb } from "@/lib/db/client"

import { ChatGPTConnection } from "./connection"
import { CredentialStore, credentialsDir } from "./credentials"
import { providerEndpoints } from "./provider"

// The app's one connection, kept on globalThis so dev reloads and separately
// bundled routes share its pending attempts and refresh locks.
const g = globalThis as { __platoChatgpt?: ChatGPTConnection }

/** The app's ChatGPT connection, over its database and credentials folder. */
export function getChatGPT(): ChatGPTConnection {
  g.__platoChatgpt ??= new ChatGPTConnection({
    db: getDb(),
    store: new CredentialStore(credentialsDir()),
    endpoints: providerEndpoints(),
  })
  return g.__platoChatgpt
}
