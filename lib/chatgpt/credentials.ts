// Protected credential files, one per saved registration (plan: ChatGPT
// connection; research: Tokens). They live outside the database so a backup
// of it carries no credentials, in a folder only the server's user can read.
// Writes are atomic: a crash leaves the old record or the new one, never a
// mix of a new access token and a spent refresh token.

import {
  closeSync,
  chmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"

import { randomToken, type TokenSet } from "./oauth"

type Env = Record<string, string | undefined>

/**
 * `PLATO_CREDENTIALS_DIR`, or `credentials/` beside the database. Absolute in
 * production, as for `PLATO_DB_PATH`.
 */
export function credentialsDir(env: Env = process.env): string {
  const dir = env.PLATO_CREDENTIALS_DIR
  if (dir) {
    if (env.NODE_ENV === "production" && !isAbsolute(dir))
      throw new Error(
        `PLATO_CREDENTIALS_DIR must be an absolute path, got "${dir}"`
      )
    return resolve(dir)
  }
  return join(dirname(resolve(env.PLATO_DB_PATH || "plato.db")), "credentials")
}

/**
 * One registration's credentials, in the shape OpenAI's guide shows
 * (research: Tokens). Field names are snake_case so a transferred file reads
 * the same on both machines.
 */
export interface CredentialRecord {
  issuer: string
  subject: string
  email: string | null
  client_id: string
  ext_agent_host_id: string
  id_token: string | null
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  scopes: string[]
  /** ISO time the token response arrived. */
  saved_at: string
  /** ISO time before which a refresh is refused, if the server sent one. */
  earliest_refresh_at: string | null
}

export function recordFrom(
  tokens: TokenSet,
  identity: {
    issuer: string
    subject: string
    email: string | null
    clientId: string
    hostId: string
  },
  previous?: CredentialRecord | null
): CredentialRecord {
  return {
    issuer: identity.issuer,
    subject: identity.subject,
    email: identity.email,
    client_id: identity.clientId,
    ext_agent_host_id: identity.hostId,
    // A refresh returns no ID token; keep the retained one for `id_token_hint`.
    id_token: tokens.idToken ?? previous?.id_token ?? null,
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    token_type: tokens.tokenType,
    expires_in: tokens.expiresIn,
    scopes: tokens.scopes,
    saved_at: new Date(tokens.receivedAt).toISOString(),
    earliest_refresh_at:
      tokens.earliestRefreshAt === null
        ? null
        : new Date(tokens.earliestRefreshAt).toISOString(),
  }
}

/** When the access token expires, in milliseconds since the epoch. */
export function expiresAt(r: CredentialRecord): number {
  return Date.parse(r.saved_at) + r.expires_in * 1000
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function isRecord(v: unknown): v is CredentialRecord {
  if (typeof v !== "object" || v === null) return false
  const r = v as Record<string, unknown>
  return (
    typeof r.issuer === "string" &&
    typeof r.ext_agent_host_id === "string" &&
    typeof r.client_id === "string" &&
    typeof r.subject === "string" &&
    typeof r.access_token === "string" &&
    typeof r.refresh_token === "string" &&
    typeof r.saved_at === "string" &&
    typeof r.expires_in === "number" &&
    Array.isArray(r.scopes)
  )
}

/** A credential record from JSON, such as a transferred one; null if malformed. */
export function parseRecord(value: unknown): CredentialRecord | null {
  if (!isRecord(value)) return null
  // A transferred file in OpenAI's guide shape may omit optional fields.
  return {
    ...value,
    email: value.email ?? null,
    id_token: value.id_token ?? null,
    earliest_refresh_at: value.earliest_refresh_at ?? null,
    token_type: value.token_type ?? "Bearer",
  }
}

export class CredentialStore {
  constructor(readonly dir: string) {}

  private path(registrationId: string): string {
    // Registration IDs are UUIDs; anything else could escape the folder.
    if (!ID.test(registrationId)) throw new Error("Invalid registration id")
    return join(this.dir, `${registrationId}.json`)
  }

  private ensureDir(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    chmodSync(this.dir, 0o700)
  }

  /** A readable record exists: a damaged file counts as none. */
  has(registrationId: string): boolean {
    return this.read(registrationId) !== null
  }

  /** The record, or null when there is none or it cannot be read. */
  read(registrationId: string): CredentialRecord | null {
    const file = this.path(registrationId)
    let text: string
    try {
      text = readFileSync(file, "utf8")
    } catch {
      return null
    }
    try {
      return parseRecord(JSON.parse(text))
    } catch {
      return null
    }
  }

  /** Replaces the record atomically, readable only by this user (`0600`). */
  write(registrationId: string, record: CredentialRecord): void {
    this.ensureDir()
    const file = this.path(registrationId)
    const tmp = `${file}.${randomToken(6)}.tmp`
    const fd = openSync(tmp, "wx", 0o600)
    try {
      try {
        const bytes = Buffer.from(JSON.stringify(record, null, 2) + "\n")
        for (let off = 0; off < bytes.length;)
          off += writeSync(fd, bytes, off, bytes.length - off)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      renameSync(tmp, file)
    } catch (error) {
      // Never leave live tokens behind in a stray temporary file.
      rmSync(tmp, { force: true })
      throw error
    }
    // Make the rename durable.
    try {
      const dfd = openSync(this.dir, "r")
      try {
        fsyncSync(dfd)
      } finally {
        closeSync(dfd)
      }
    } catch {
      // Not every platform can fsync a directory.
    }
  }

  remove(registrationId: string): void {
    rmSync(this.path(registrationId), { force: true })
  }
}
