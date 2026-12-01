// The server's end of a session transfer (spec FR-005; plan: ChatGPT
// connection; research: Server transfer). `chatgpt:connect` on the learner's
// computer reads `serverInfo`, signs in with the server's host ID, and sends
// the session, which `importTransfer` saves. Run by `scripts/chatgpt-import.ts`.

import { eq } from "drizzle-orm"

import { chatgptRegistration } from "../db/schema"
import type { AuthorizationResult, ChatGPTConnection } from "./connection"
import { parseRecord, type CredentialRecord } from "./credentials"

/** What the computer needs from the server before it signs in. */
export interface ServerInfo {
  hostId: string
  /** The server's active registration, reauthorized unless switching. */
  active: {
    id: string
    clientId: string
    subject: string
    email: string | null
    name: string | null
  } | null
}

/** The session the computer sends. */
export interface Transfer {
  record: CredentialRecord
  name: string | null
}

/** The server end of the transfer, reached over SSH. */
export interface Remote {
  info(): Promise<ServerInfo>
  import(transfer: Transfer): Promise<AuthorizationResult>
}

export function serverInfo(conn: ChatGPTConnection): ServerInfo {
  const hostId = conn.hostId()
  const id = conn.activeRegistrationId()
  const reg = id
    ? conn.db
        .select()
        .from(chatgptRegistration)
        .where(eq(chatgptRegistration.id, id))
        .get()
    : undefined
  return {
    hostId,
    active: reg
      ? {
          id: reg.id,
          clientId: reg.clientId,
          subject: reg.subject,
          email: reg.email,
          name: reg.name,
        }
      : null,
  }
}

export async function importTransfer(
  conn: ChatGPTConnection,
  input: unknown
): Promise<AuthorizationResult> {
  const t = input as Partial<Transfer> | null
  const record = parseRecord(t?.record)
  if (!record) throw new Error("The transferred session is malformed")
  const name = typeof t?.name === "string" ? t.name : null
  return conn.importSession(record, name)
}
