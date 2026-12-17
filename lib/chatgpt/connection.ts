// The ChatGPT connection: registration, the credential lifecycle, and the one
// entry point for inference on the learner's plan (spec FR-001–FR-006,
// FR-011–FR-012; plan: ChatGPT connection).
//
// Framework-free apart from the database handle, so the app and the scripts
// (`chatgpt:connect`, `chatgpt-import`) each make one with their own database
// and credentials (FR-021).

import { randomUUID } from "node:crypto"

import { and, eq, isNull } from "drizzle-orm"

import type { PauseReason } from "../builder/types"
import type { Db } from "../db/client"
import { chatgptConnection, chatgptRegistration } from "../db/schema"
import {
  CredentialStore,
  expiresAt,
  recordFrom,
  type CredentialRecord,
} from "./credentials"
import {
  OAuthError,
  ProviderError,
  emptyDiagnostics,
  type Diagnostics,
} from "./errors"
import { IdTokenError, verifyIdToken, type Fetch } from "./id-token"
import {
  authorizeUrl,
  exchangeCode,
  grantsPlanUsage,
  randomToken,
  refreshTokens,
  revokeRefreshToken,
  type RevokeOptions,
} from "./oauth"
import { DYNAMIC_CLIENT_ID, isCallbackUri, type Endpoints } from "./provider"
import {
  chooseModel,
  createResponse,
  listModels,
  type CompletedResponse,
  type ModelInfo,
  type ResponseRequest,
  type StreamOptions,
} from "./responses"
import { connectionState, type ConnectionState } from "./state"

/** Refresh when the access token has less than this left (tokens last an hour). */
const REFRESH_MARGIN_MS = 5 * 60 * 1000

/** How long an authorization attempt stays valid. */
const PENDING_TTL_MS = 15 * 60 * 1000

/** Why Plato will not send a request on a registration right now. */
export type UnavailableReason =
  | Exclude<ConnectionState, "connected">
  /** The registration is saved but another one is active (FR-011). */
  | "different_account"
  /** An observed usage limit waits for the learner's Continue (FR-011). */
  | "usage_limit"

export class ConnectionUnavailable extends Error {
  override name = "ConnectionUnavailable"
  constructor(readonly reason: UnavailableReason) {
    super(`ChatGPT plan usage is unavailable: ${reason}`)
  }
}

/**
 * By name, not `instanceof`: Next bundles this file once for each entry (a
 * route, the start-up code), and an error made by one copy is not an instance
 * of another copy's class, though the connection that threw it is shared.
 */
export const isProviderError = (e: unknown): e is ProviderError =>
  e instanceof ProviderError ||
  (e instanceof Error &&
    e.name === "ProviderError" &&
    typeof (e as ProviderError).kind === "string")

export const isConnectionUnavailable = (
  e: unknown
): e is ConnectionUnavailable =>
  e instanceof ConnectionUnavailable ||
  (e instanceof Error &&
    e.name === "ConnectionUnavailable" &&
    typeof (e as ConnectionUnavailable).reason === "string")

/**
 * The FR-011 pause for a failure, or null when the failure is not a pause:
 * temporary failures are retried by the runner, and the rest are builder
 * failures.
 */
export function pauseReasonOf(error: unknown): PauseReason | null {
  if (isConnectionUnavailable(error))
    switch (error.reason) {
      case "usage_limit":
        return "usage_limit"
      case "not_eligible":
        return "not_eligible"
      case "different_account":
        return "different_account"
      default:
        return "access_lost"
    }
  if (isProviderError(error))
    switch (error.kind) {
      case "usage_limit":
        return "usage_limit"
      case "not_eligible":
        return "not_eligible"
      case "plan_usage_off":
      case "needs_reconnecting":
        return "access_lost"
      default:
        return null
    }
  return null
}

/** A switch, disconnect or cancel stopped the request before it was sent. */
function throwIfStopped(signal: AbortSignal): void {
  if (signal.aborted)
    throw new ProviderError(
      "aborted",
      emptyDiagnostics(),
      "The ChatGPT request was stopped"
    )
}

/** What finishing an authorization did (FR-002–FR-005). */
export type AuthorizationResult =
  /** Unknown, used or expired `state`: the callback is not ours to honour. */
  | { outcome: "invalid_state" }
  /** The learner cancelled or declined; nothing changed. */
  | { outcome: "declined" }
  /** Something went wrong; nothing changed. `reason` is for diagnostics. */
  | { outcome: "failed"; reason: FailedReason; diagnostics?: Diagnostics }
  | {
      outcome: "connected" | "plan_usage_off"
      registrationId: string
      /** The registration is now the active one. */
      activated: boolean
      /** Another registration was active before: running work must pause (FR-004). */
      switched: boolean
      /** Plan usage was enabled for the first time: show the notice (FR-005). */
      firstPlanUsage: boolean
    }

export type FailedReason =
  | "provider_error"
  | "missing_code"
  | "incomplete_registration"
  | "client_mismatch"
  | "different_account"
  | "invalid_id_token"
  | "code_expired"

interface Pending {
  registrationId: string | null
  clientId: string | null
  redirectUri: string
  nonce: string
  codeVerifier: string
  createdAt: number
}

export interface RegistrationView {
  id: string
  email: string | null
  name: string | null
  planUsage: boolean
  state: ConnectionState
  usageLimited: boolean
  active: boolean
}

export interface ConnectionStatus {
  state: ConnectionState
  /** The active registration, if any. */
  active: RegistrationView | null
  /** Every saved registration, for the account picker (FR-001). */
  registrations: RegistrationView[]
  /** The first-use notice is waiting to be dismissed (FR-005, SC-001). */
  showPlanNotice: boolean
  offerSeen: boolean
}

export interface ConnectionDeps {
  db: Db
  store: CredentialStore
  endpoints: Endpoints
  fetch?: Fetch
  now?: () => number
  revoke?: RevokeOptions
}

// Shared by every route bundle in the process (as for the database handle).
const g = globalThis as {
  __platoChatgptPending?: Map<string, Pending>
  __platoChatgptLocks?: Map<string, Promise<unknown>>
  __platoChatgptInflight?: Map<string, Set<AbortController>>
}

type Registration = typeof chatgptRegistration.$inferSelect

export class ChatGPTConnection {
  readonly db: Db
  readonly store: CredentialStore
  readonly endpoints: Endpoints
  private readonly fetch: Fetch
  private readonly now: () => number
  private readonly revokeOptions: RevokeOptions
  private readonly pending: Map<string, Pending>
  private readonly locks: Map<string, Promise<unknown>>
  private readonly inflight: Map<string, Set<AbortController>>

  constructor(deps: ConnectionDeps) {
    this.db = deps.db
    this.store = deps.store
    this.endpoints = deps.endpoints
    this.fetch = deps.fetch ?? ((...args) => fetch(...args))
    this.now = deps.now ?? Date.now
    this.revokeOptions = deps.revoke ?? {}
    this.pending = g.__platoChatgptPending ??= new Map()
    this.locks = g.__platoChatgptLocks ??= new Map()
    this.inflight = g.__platoChatgptInflight ??= new Map()
  }

  // -------------------------------------------------------------------------
  // Host and status

  /** This host's `urn:uuid:<v4>`, created and saved before its first sign-in. */
  hostId(): string {
    const row = this.connectionRow()
    if (row.hostId) return row.hostId
    this.db
      .update(chatgptConnection)
      .set({ hostId: `urn:uuid:${randomUUID()}`, updatedAt: this.now() })
      .where(eq(chatgptConnection.id, 1))
      .run()
    return this.connectionRow().hostId!
  }

  private connectionRow() {
    const row = this.db
      .select()
      .from(chatgptConnection)
      .where(eq(chatgptConnection.id, 1))
      .get()
    if (!row) throw new Error("The chatgpt_connection row is missing")
    return row
  }

  private registration(id: string): Registration | undefined {
    return this.db
      .select()
      .from(chatgptRegistration)
      .where(eq(chatgptRegistration.id, id))
      .get()
  }

  private view(r: Registration, activeId: string | null): RegistrationView {
    return {
      id: r.id,
      email: r.email,
      name: r.name,
      planUsage: r.planUsage,
      state: connectionState(r, this.store.has(r.id)),
      usageLimited: r.usageLimitedAt !== null,
      active: r.id === activeId,
    }
  }

  /** The connection state and the account picker's contents (FR-001, FR-003). */
  status(): ConnectionStatus {
    const conn = this.connectionRow()
    const regs = this.db
      .select()
      .from(chatgptRegistration)
      .orderBy(chatgptRegistration.createdAt)
      .all()
    const views = regs.map((r) => this.view(r, conn.activeRegistrationId))
    const active = views.find((v) => v.active) ?? null
    return {
      state: active?.state ?? "not_connected",
      active,
      registrations: views,
      showPlanNotice:
        conn.planUsageFirstEnabledAt !== null &&
        conn.planNoticeDismissedAt === null,
      offerSeen: conn.offerSeenAt !== null,
    }
  }

  activeRegistrationId(): string | null {
    return this.connectionRow().activeRegistrationId
  }

  /** The first-visit offer was answered, so it does not show again (FR-005). */
  markOfferSeen(): void {
    this.db
      .update(chatgptConnection)
      .set({ offerSeenAt: this.now(), updatedAt: this.now() })
      .where(
        and(eq(chatgptConnection.id, 1), isNull(chatgptConnection.offerSeenAt))
      )
      .run()
  }

  /** The learner dismissed the first-use notice; it never shows again (SC-001). */
  dismissPlanNotice(): void {
    this.db
      .update(chatgptConnection)
      .set({ planNoticeDismissedAt: this.now(), updatedAt: this.now() })
      .where(
        and(
          eq(chatgptConnection.id, 1),
          isNull(chatgptConnection.planNoticeDismissedAt)
        )
      )
      .run()
  }

  // -------------------------------------------------------------------------
  // Authorization

  /**
   * Starts an authorization attempt and returns the URL to open. Without
   * `registrationId` it registers a new account or workspace; with one it
   * reauthorizes that registration, asking for consent again when
   * `enablePlanUsage` is set (FR-002, research: Authorization).
   */
  beginAuthorization(opts: {
    redirectUri: string
    registrationId?: string
    enablePlanUsage?: boolean
  }): { url: string; state: string } {
    if (!isCallbackUri(opts.redirectUri))
      throw new Error(
        "The callback must be http://127.0.0.1:<port>/auth/callback"
      )
    this.prunePending()
    let reg: Registration | undefined
    if (opts.registrationId) {
      reg = this.registration(opts.registrationId)
      if (!reg) throw new Error("Unknown registration")
    }
    const state = randomToken()
    const pending: Pending = {
      registrationId: reg?.id ?? null,
      clientId: reg?.clientId ?? null,
      redirectUri: opts.redirectUri,
      nonce: randomToken(),
      codeVerifier: randomToken(48),
      createdAt: this.now(),
    }
    this.pending.set(state, pending)
    const record = reg ? this.store.read(reg.id) : null
    const url = authorizeUrl({
      endpoints: this.endpoints,
      redirectUri: pending.redirectUri,
      hostId: this.hostId(),
      state,
      nonce: pending.nonce,
      codeVerifier: pending.codeVerifier,
      clientId: pending.clientId ?? undefined,
      idTokenHint: record?.id_token ?? undefined,
      loginHint: reg?.email ?? undefined,
      consent: Boolean(reg && opts.enablePlanUsage),
    })
    return { url, state }
  }

  /** Whether `state` names a live attempt: the callback route's authentication. */
  hasPendingState(state: string | null | undefined): boolean {
    this.prunePending()
    return Boolean(state && this.pending.has(state))
  }

  private prunePending(): void {
    const cutoff = this.now() - PENDING_TTL_MS
    for (const [k, p] of this.pending)
      if (p.createdAt < cutoff) this.pending.delete(k)
  }

  /**
   * Finishes an attempt from the callback's query. Validates `state` first;
   * a decline stops without a code exchange. A new or switched account only
   * becomes active once its ID token is validated and it grants plan usage,
   * unless nothing was active (FR-004; US1 scenario 2).
   */
  async completeAuthorization(
    query: URLSearchParams | Record<string, string | undefined>
  ): Promise<AuthorizationResult> {
    const q =
      query instanceof URLSearchParams
        ? query
        : new URLSearchParams(
            Object.entries(query).filter(
              (e): e is [string, string] => typeof e[1] === "string"
            )
          )
    const state = q.get("state")
    this.prunePending()
    const pending = state ? this.pending.get(state) : undefined
    if (!state || !pending) return { outcome: "invalid_state" }
    // Single use, whatever happens next.
    this.pending.delete(state)

    const error = q.get("error")
    if (error === "access_denied") return { outcome: "declined" }
    if (error)
      return {
        outcome: "failed",
        reason: "provider_error",
        diagnostics: emptyDiagnostics({ shape: "other", code: error }),
      }

    const returned = q.get("client_id")
    let clientId: string
    if (pending.clientId) {
      if (returned && returned !== pending.clientId)
        return { outcome: "failed", reason: "client_mismatch" }
      clientId = pending.clientId
    } else {
      if (!returned || returned === DYNAMIC_CLIENT_ID)
        return { outcome: "failed", reason: "incomplete_registration" }
      clientId = returned
    }
    const code = q.get("code")
    if (!code) return { outcome: "failed", reason: "missing_code" }

    let tokens
    try {
      tokens = await exchangeCode(
        this.fetch,
        this.endpoints,
        {
          clientId,
          code,
          codeVerifier: pending.codeVerifier,
          redirectUri: pending.redirectUri,
        },
        this.now
      )
    } catch (e) {
      if (e instanceof OAuthError)
        return {
          outcome: "failed",
          reason: e.failure === "unusable" ? "code_expired" : "provider_error",
          diagnostics: e.diagnostics,
        }
      throw e
    }
    if (!tokens.idToken)
      return { outcome: "failed", reason: "invalid_id_token" }

    let identity
    try {
      identity = await verifyIdToken(tokens.idToken, {
        issuer: this.endpoints.issuer,
        audience: clientId,
        nonce: pending.nonce,
        jwksUrl: this.endpoints.jwks,
        fetch: this.fetch,
        now: this.now(),
      })
    } catch (e) {
      if (e instanceof IdTokenError)
        return {
          outcome: "failed",
          reason: e.unavailable ? "provider_error" : "invalid_id_token",
        }
      throw e
    }

    const existing =
      (pending.registrationId && this.registration(pending.registrationId)) ||
      this.db
        .select()
        .from(chatgptRegistration)
        .where(eq(chatgptRegistration.clientId, clientId))
        .get()
    // A returning account must be the same person (research: Validation).
    if (existing && existing.subject !== identity.sub)
      return { outcome: "failed", reason: "different_account" }

    // The token response's `scope` decides plan usage. If it is missing,
    // the callback's `scope` is the next record of the grant. With neither,
    // the grant is unknown, so plan usage stays off: the learner can grant
    // it again, but Plato never assumes a permission (research: Validation).
    if (!tokens.scopes.length)
      tokens = {
        ...tokens,
        scopes: (q.get("scope") ?? "").split(/\s+/).filter(Boolean),
      }
    const record = recordFrom(tokens, {
      issuer: this.endpoints.issuer,
      subject: identity.sub,
      email: identity.email,
      clientId,
      hostId: this.hostId(),
    })
    return this.save(existing, record, identity.name ?? null)
  }

  /**
   * Imports a session authorized on the learner's computer for this server
   * (plan: ChatGPT connection; research: Server transfer). The computer
   * authorized with this host's ID and validated the ID token, so the record
   * is saved as a callback's would be. From now on only this host refreshes
   * it. Run by `chatgpt:connect` in its own process: the server's runner sees
   * a switch before its next model step (plan: Queue).
   */
  async importSession(
    record: CredentialRecord,
    name: string | null
  ): Promise<AuthorizationResult> {
    if (record.ext_agent_host_id !== this.hostId())
      throw new Error("The session was authorized for another host")
    if (record.issuer !== this.endpoints.issuer)
      throw new Error("The session is from another issuer")
    const existing = this.db
      .select()
      .from(chatgptRegistration)
      .where(eq(chatgptRegistration.clientId, record.client_id))
      .get()
    if (existing && existing.subject !== record.subject)
      return { outcome: "failed", reason: "different_account" }
    return this.save(existing, record, name)
  }

  /**
   * Saves a validated sign-in's credentials and registration. A new or
   * switched account only becomes active when it grants plan usage, unless
   * nothing was active (FR-004; US1 scenario 2).
   */
  private async save(
    existing: Registration | undefined,
    record: CredentialRecord,
    name: string | null
  ): Promise<AuthorizationResult> {
    const planUsage = grantsPlanUsage(record.scopes)
    const id = existing?.id ?? randomUUID()
    const now = this.now()

    const result = await this.withLock(id, async () => {
      const before = existing ? this.store.read(id) : null
      this.store.write(id, record)
      try {
        return this.db.transaction((tx) => {
          if (existing)
            tx.update(chatgptRegistration)
              .set({
                email: record.email ?? existing.email,
                name: name ?? existing.name,
                // A fresh, validated sign-in: ChatGPT accepts the session again.
                // An observed usage limit stays until Continue (FR-011).
                state:
                  existing.state === "not_eligible" ? "not_eligible" : "ready",
                planUsage,
                updatedAt: now,
              })
              .where(eq(chatgptRegistration.id, id))
              .run()
          else
            tx.insert(chatgptRegistration)
              .values({
                id,
                clientId: record.client_id,
                subject: record.subject,
                email: record.email,
                name,
                planUsage,
                createdAt: now,
                updatedAt: now,
              })
              .run()
          const conn = tx
            .select()
            .from(chatgptConnection)
            .where(eq(chatgptConnection.id, 1))
            .get()!
          const previous = conn.activeRegistrationId
          const activated = previous === null || previous === id || planUsage
          const firstPlanUsage =
            planUsage && activated && conn.planUsageFirstEnabledAt === null
          tx.update(chatgptConnection)
            .set({
              ...(activated ? { activeRegistrationId: id } : {}),
              ...(firstPlanUsage ? { planUsageFirstEnabledAt: now } : {}),
              updatedAt: now,
            })
            .where(eq(chatgptConnection.id, 1))
            .run()
          return {
            outcome: planUsage
              ? ("connected" as const)
              : ("plan_usage_off" as const),
            registrationId: id,
            activated,
            switched: activated && previous !== null && previous !== id,
            previous,
            firstPlanUsage,
          }
        })
      } catch (error) {
        // The file must match the row: a new registration that did not
        // commit leaves no live tokens behind, and a reauthorization puts
        // the previous record back.
        if (before) this.store.write(id, before)
        else this.store.remove(id)
        throw error
      }
    })
    // As for `activate`: running work on the replaced account stops (FR-004).
    const { previous, ...outcome } = result
    if (outcome.switched && previous) this.stopInference(previous)
    return outcome
  }

  /**
   * Makes a saved registration active without a new sign-in (FR-001). Only a
   * registration that still has credentials and grants plan usage qualifies;
   * any other needs `beginAuthorization` with its ID (FR-004). Stops
   * in-flight inference on the one it replaces.
   */
  activate(registrationId: string): { switched: boolean } {
    const reg = this.registration(registrationId)
    if (!reg) throw new Error("Unknown registration")
    const state = connectionState(reg, this.store.has(reg.id))
    if (state !== "connected") throw new ConnectionUnavailable(state)
    const previous = this.activeRegistrationId()
    if (previous === registrationId) return { switched: false }
    this.db
      .update(chatgptConnection)
      .set({ activeRegistrationId: registrationId, updatedAt: this.now() })
      .where(eq(chatgptConnection.id, 1))
      .run()
    if (previous) this.stopInference(previous)
    return { switched: previous !== null }
  }

  /**
   * Disconnects the active account (FR-004): stops its requests, attempts
   * revocation, clears its tokens and leaves Plato *Not connected*. The
   * registration's client and identity mapping stays for a later sign-in.
   * `revoked` is false when revocation could not be confirmed, so the
   * learner is sent to ChatGPT settings.
   */
  async disconnect(): Promise<{ disconnected: boolean; revoked: boolean }> {
    const id = this.activeRegistrationId()
    if (!id) return { disconnected: false, revoked: false }
    this.stopInference(id)
    const deactivate = () =>
      this.db
        .update(chatgptConnection)
        .set({ activeRegistrationId: null, updatedAt: this.now() })
        .where(
          and(
            eq(chatgptConnection.id, 1),
            eq(chatgptConnection.activeRegistrationId, id)
          )
        )
        .run()
    // At once, so nothing new starts on the account while revocation waits.
    deactivate()
    return this.withLock(id, async () => {
      // A sign-in for this account queued on the lock before us may have
      // made it active again with fresh tokens. The learner asked to
      // disconnect after that, so the disconnect wins: never leave an active
      // account with its tokens removed.
      deactivate()
      this.stopInference(id)
      const record = this.store.read(id)
      // No tokens left (already cleared or restored without them): there is
      // nothing to revoke, so nothing for the learner to do in ChatGPT.
      let revoked = record === null
      if (record)
        try {
          await revokeRefreshToken(
            this.fetch,
            this.endpoints,
            { clientId: record.client_id, refreshToken: record.refresh_token },
            this.revokeOptions
          )
          revoked = true
        } catch (e) {
          if (!(e instanceof OAuthError)) throw e
        }
      this.store.remove(id)
      return { disconnected: true, revoked }
    })
  }

  /** The learner chose Continue after a usage limit (FR-011). */
  clearUsageLimit(registrationId: string): void {
    this.db
      .update(chatgptRegistration)
      .set({ usageLimitedAt: null, updatedAt: this.now() })
      .where(eq(chatgptRegistration.id, registrationId))
      .run()
  }

  // -------------------------------------------------------------------------
  // Tokens

  /** Serializes credential changes for one registration (research: Tokens). */
  private withLock<T>(
    registrationId: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const key = `${this.store.dir}\0${registrationId}`
    const prev = this.locks.get(key) ?? Promise.resolve()
    const run = prev.then(fn, fn)
    const tail = run.catch(() => {})
    this.locks.set(key, tail)
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key)
    })
    return run
  }

  /**
   * A usable access token, refreshed near expiry or when `force` is set. An
   * unusable refresh token clears the credentials and marks the registration
   * *Needs reconnecting*; a temporary failure keeps them (research: Tokens).
   */
  accessToken(
    registrationId: string,
    opts: { force?: boolean; rejected?: string } = {}
  ): Promise<string> {
    return this.withLock(registrationId, async () => {
      const record = this.store.read(registrationId)
      if (!record) throw new ConnectionUnavailable("not_connected")
      // Another request already replaced the rejected token while this one
      // waited for the lock: use the new one rather than refresh again.
      if (opts.force && opts.rejected && record.access_token !== opts.rejected)
        return record.access_token
      const now = this.now()
      const due = opts.force || expiresAt(record) - now < REFRESH_MARGIN_MS
      const allowed =
        record.earliest_refresh_at === null ||
        Date.parse(record.earliest_refresh_at) <= now
      if (!due) return record.access_token
      if (!allowed && expiresAt(record) > now) {
        // The server asked us to wait. A forced refresh follows a rejected
        // token, so sending that token again would prove nothing.
        if (opts.force)
          throw new ProviderError(
            "temporary",
            emptyDiagnostics({
              message: "Refresh deferred by earliest_refresh_at",
            })
          )
        return record.access_token
      }
      return (await this.refresh(registrationId, record)).access_token
    })
  }

  private async refresh(
    registrationId: string,
    record: CredentialRecord
  ): Promise<CredentialRecord> {
    let tokens
    try {
      tokens = await refreshTokens(
        this.fetch,
        this.endpoints,
        { clientId: record.client_id, refreshToken: record.refresh_token },
        this.now
      )
    } catch (e) {
      if (!(e instanceof OAuthError)) throw e
      const transferred = this.replacedDuring(registrationId, record)
      if (transferred) return transferred
      if (e.failure === "unusable") {
        this.markNeedsReconnecting(registrationId)
        throw new ProviderError("needs_reconnecting", e.diagnostics)
      }
      if (e.failure === "temporary")
        throw new ProviderError("temporary", e.diagnostics)
      throw new ProviderError("configuration", e.diagnostics)
    }
    // Omitting `scope` keeps the grant; a response without one keeps ours.
    if (!tokens.scopes.length) tokens = { ...tokens, scopes: record.scopes }
    const next = recordFrom(
      tokens,
      {
        issuer: record.issuer,
        subject: record.subject,
        email: record.email,
        clientId: record.client_id,
        hostId: record.ext_agent_host_id,
      },
      record
    )
    const transferred = this.replacedDuring(registrationId, record)
    if (transferred) return transferred
    this.store.write(registrationId, next)
    if (!grantsPlanUsage(next.scopes)) this.setPlanUsage(registrationId, false)
    return next
  }

  /**
   * The record `chatgpt:connect` saved from its own process while this one
   * refreshed `record`, outside this process's lock (T013). It is newer than
   * anything the refresh could save, so it is kept as it is.
   */
  private replacedDuring(
    registrationId: string,
    record: CredentialRecord
  ): CredentialRecord | null {
    const now = this.store.read(registrationId)
    return now && now.refresh_token !== record.refresh_token ? now : null
  }

  /** ChatGPT stopped accepting the session: clear its tokens (FR-003). */
  private markNeedsReconnecting(registrationId: string): void {
    this.store.remove(registrationId)
    this.db
      .update(chatgptRegistration)
      .set({ state: "needs_reconnecting", updatedAt: this.now() })
      .where(eq(chatgptRegistration.id, registrationId))
      .run()
  }

  private setPlanUsage(registrationId: string, planUsage: boolean): void {
    this.db
      .update(chatgptRegistration)
      .set({ planUsage, updatedAt: this.now() })
      .where(eq(chatgptRegistration.id, registrationId))
      .run()
  }

  private setState(registrationId: string, state: Registration["state"]): void {
    this.db
      .update(chatgptRegistration)
      .set({ state, updatedAt: this.now() })
      .where(eq(chatgptRegistration.id, registrationId))
      .run()
  }

  // -------------------------------------------------------------------------
  // Inference

  /** Aborts every in-flight request on a registration, or on all of them. */
  stopInference(registrationId?: string): void {
    for (const [id, set] of this.inflight)
      if (!registrationId || id === registrationId)
        for (const c of set) c.abort()
  }

  /**
   * Checks that `registrationId` may be used for inference now (FR-006,
   * FR-011): it is the active registration, ChatGPT accepts it, it grants
   * plan usage, and no usage limit waits for Continue. `recheck` lets the
   * learner's *Check again* try a *Not eligible* registration.
   */
  assertUsable(registrationId: string, opts: { recheck?: boolean } = {}): void {
    const active = this.activeRegistrationId()
    const reg = this.registration(registrationId)
    if (!reg || !active) throw new ConnectionUnavailable("not_connected")
    if (active !== registrationId)
      throw new ConnectionUnavailable("different_account")
    const state = connectionState(reg, this.store.has(reg.id))
    if (state === "not_eligible" && opts.recheck) {
      if (!reg.planUsage) throw new ConnectionUnavailable("plan_usage_off")
    } else if (state !== "connected") throw new ConnectionUnavailable(state)
    if (reg.usageLimitedAt !== null)
      throw new ConnectionUnavailable("usage_limit")
  }

  /**
   * Runs `call` with a usable token and an abort signal that a switch or
   * disconnect trips. A `401` is retried once after a forced refresh; if it
   * persists, the registration needs reconnecting. Failures update the
   * registration as research's error table says.
   */
  private async withToken<T>(
    registrationId: string,
    opts: { signal?: AbortSignal; recheck?: boolean },
    call: (token: string, signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    this.assertUsable(registrationId, opts)
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    opts.signal?.addEventListener("abort", onAbort, { once: true })
    if (opts.signal?.aborted) controller.abort()
    let set = this.inflight.get(registrationId)
    if (!set) this.inflight.set(registrationId, (set = new Set()))
    set.add(controller)
    // The token the latest call used, so a failure is only recorded while
    // it is still the saved one.
    let token: string | null = null
    try {
      // The refresh is not given the abort signal: once the server rotates
      // the refresh token, dropping its response would leave a spent one.
      token = await this.accessToken(registrationId)
      throwIfStopped(controller.signal)
      try {
        return await call(token, controller.signal)
      } catch (e) {
        // Any rejected session, before the stream (401) or inside it
        // (`response.failed` with invalid_user), gets one forced refresh
        // before it can count as terminal (research: Errors).
        if (!(e instanceof ProviderError) || e.kind !== "needs_reconnecting")
          throw e
        token = await this.accessToken(registrationId, {
          force: true,
          rejected: token,
        })
        throwIfStopped(controller.signal)
        return await call(token, controller.signal)
      }
    } catch (e) {
      await this.recordFailure(registrationId, e, token)
      throw e
    } finally {
      set.delete(controller)
      if (!set.size) this.inflight.delete(registrationId)
      opts.signal?.removeEventListener("abort", onAbort)
    }
  }

  /**
   * Updates the registration after a failed request, under its lock. A
   * rejected session or grant is only recorded while `token` is still the
   * saved access token: a request that used a token a newer sign-in has
   * since replaced says nothing about that sign-in, so it must not clear or
   * downgrade it.
   */
  private recordFailure(
    registrationId: string,
    e: unknown,
    token: string | null
  ): Promise<void> {
    if (!(e instanceof ProviderError)) return Promise.resolve()
    return this.withLock(registrationId, async () => {
      // A usage limit or ineligibility is the account's, whichever token
      // saw it (FR-011). A rejected session or grant is the token's.
      const aboutToken =
        e.kind === "needs_reconnecting" || e.kind === "plan_usage_off"
      if (
        aboutToken &&
        token !== null &&
        this.store.read(registrationId)?.access_token !== token
      )
        return
      this.applyFailure(registrationId, e)
    })
  }

  private applyFailure(registrationId: string, e: ProviderError): void {
    switch (e.kind) {
      case "usage_limit":
        this.db
          .update(chatgptRegistration)
          .set({ usageLimitedAt: this.now(), updatedAt: this.now() })
          .where(eq(chatgptRegistration.id, registrationId))
          .run()
        return
      case "not_eligible":
        this.setState(registrationId, "not_eligible")
        return
      case "plan_usage_off":
        this.setPlanUsage(registrationId, false)
        return
      case "needs_reconnecting":
        if (this.registration(registrationId)?.state !== "needs_reconnecting")
          this.markNeedsReconnecting(registrationId)
        return
    }
  }

  /** The active account's displayable models, in server order. */
  models(
    registrationId: string,
    opts: { signal?: AbortSignal } = {}
  ): Promise<ModelInfo[]> {
    return this.withToken(registrationId, opts, (token, signal) =>
      listModels(this.fetch, this.endpoints.api, token, signal)
    )
  }

  /**
   * One streamed Responses request on the learner's plan. Without `model`,
   * Plato picks the account's first listed model (FR-006). Resolves only on
   * `response.completed`.
   */
  async respond(
    registrationId: string,
    req: Omit<ResponseRequest, "model"> & { model?: string },
    opts: StreamOptions & { recheck?: boolean } = {}
  ): Promise<CompletedResponse & { model: string }> {
    const result = await this.withToken(
      registrationId,
      opts,
      async (token, signal) => {
        const model =
          req.model ??
          chooseModel(
            await listModels(this.fetch, this.endpoints.api, token, signal)
          )
        if (!model)
          throw new ProviderError(
            "not_eligible",
            emptyDiagnostics({ message: "The account lists no models" })
          )
        const done = await createResponse(
          this.fetch,
          this.endpoints.api,
          token,
          { ...req, model },
          {
            ...opts,
            signal,
          }
        )
        return { ...done, model }
      }
    )
    // ChatGPT accepted the plan again: a *Not eligible* account recovered.
    if (this.registration(registrationId)?.state === "not_eligible")
      this.setState(registrationId, "ready")
    return result
  }
}
