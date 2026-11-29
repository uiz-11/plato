# Plato — Technical Design (v1.1)

*Date: 2026-11-28. Status: draft, revised after engineering reviews and the spikes.*

This document describes how v1.1 is built. It implements the [v1.1 specification](product-specification.md) and [wireframes](wireframes/index.html), as changes to the [v1 technical design](../v1/technical-design.md). Anything not mentioned works as in v1.

- **Citations.** "Spec F11" is the v1.1 specification, and "spec F12 rule 4" a rule within it; "v1 §7.9" is the v1 design. "WF-D1" is a v1.1 wireframe screen, and "WF-D4.1" note 1 on it. "R20" is a resolution in §12; R17–R19 are unused.
- **New text.** User-facing text the wireframes lack is marked †, and listed in §8.3.
- **Precedence.** As in v1: the spec wins, and this document is fixed.
- **Sources.** OpenAI's contract is [plan usage for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source) and its pages on [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery), [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) and [self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms). Where we depart from its guidance, §4.5 says so. Where its docs and the [spikes](../../spikes/README.md) differ, we follow the spikes.

---

## 1. Summary

v1.1 adds three things to the v1 app, which is still one Node process with one SQLite file:

1. **A ChatGPT connection** (`lib/chatgpt/`). OAuth with PKCE against `auth.openai.com`, one credential file per registration, and a Responses client that maps OpenAI's errors to connection states and build pauses.
2. **A course builder** (`lib/builder/`). Plato's own agent.
   - **Code** runs the six stages, their gates and every check that can be counted.
   - **The model** does bounded **tasks**, each in a fresh, small context: research one source, write one lesson, fix one set of findings.
3. **An in-process build runner** (`lib/builds/`). A queue in SQLite, worked by one loop started at server start. Builds run with no browser open. Progress reaches the browser over one Server-Sent Events stream.

Built courses are published to a second content root on the volume. The operator runs the same builder from the command line.

### 1.1 Goals

- Every requirement in spec F10–F12 and §10, every wireframe screen WF-A1 to WF-F3, and the notes in WF-G.
- A build survives restarts, outages and usage limits, and repeats at most the build step that was running (spec principle 11), except as R37 records.
- A build's usage is estimated in §5.3 and measured in T33, and no request is larger than half the model's context window.
- Resolve spec §11's open risks (R20, R21).

### 1.2 Non-goals

- Anything in spec §3 "Not in v1.1".
- More than one build at a time, or builds on another machine.

---

## 2. Key decisions

| # | Decision | Chosen | Main alternative and why not |
|---|---|---|---|
| D11 | Agent runtime | Plato's own loop on `fetch` and SSE against `POST /v1/responses` (`store: false`, `stream: true`), with its function tools in one `namespace` (flat tools if T23a finds namespaced replay rejected) | Codex app-server: a second process, restarted on every token refresh. Agent frameworks: send fields plan usage rejects (`temperature` got a 400 in the spike), and we need our own checkpoint after every step. |
| D12 | Who drives the work | **Code** runs stages, gates, attempts and every per-item check (claim verification, blind solve). The model does one **task** at a time, in a fresh context. | One model conversation per stage: Write alone grows past 100k tokens, and Research overflows the context. A build would cost 5–15M input tokens (spikes §3). |
| D13 | Where builds run | One runner loop in the server process, started from `instrumentation.ts`. The runner, the bus and the credential locks live on `globalThis`. | A worker process: a second SQLite writer. A browser-driven loop: stops when the tab closes. Module-level singletons: `instrumentation.ts`, Route Handlers and Server Components each get their **own module instance** (spikes §1). |
| D14 | Builder state | One `BuildStore` on SQLite: the app's DB in the app, `.pipeline/<requestId>/build.db` for the operator. A step's result and its conversation items commit in one transaction. | Conversation files beside DB rows: two stores with no order, so a crash between them duplicates or loses items. |
| D15 | Credentials | One file per registration, as OpenAI's credential record, mode `0600`, in `PLATO_CHATGPT_DIR`. Plato's own flags live in SQLite. Only the server process writes either. | The DB: OpenAI's server path copies a credential file to the host (R20). |
| D16 | Published in-app courses | A second content root, `PLATO_BUILT_DIR`, on the volume. App-built course ids end in a reserved suffix (§5.5). | Committing to git from the app: needs a GitHub credential and a deploy, which spec F11 rules out. Ids checked as unique across both roots: neither the image's CI nor the operator can see the volume. |
| D17 | Live updates | `GET /api/builds/events`, SSE from an event bus on `globalThis` | Polling: lags by its interval, and re-reads the log on every tick for every open tab. SSE streams live under `next start` (spikes §1); Fly's proxy is checked in T29. |
| D18 | Connecting on a server | Paste-back (R20), with `chatgpt:import` as the fallback | Copy-over only: needs a laptop tool for every learner. |
| D19 | In-app display check | `playwright-core` with Playwright's pinned headless shell in the image | Debian's `chromium`: updates apart from `playwright-core`'s protocol version. |

---

## 3. Architecture

```
                ┌──────────────────────── Host (single Node process) ────────────────────────┐
 Browser ─────► │ Next.js App Router ─► lib/dal ─► lib/db (SQLite) ◄──┐                      │
                │   /api/builds/events (SSE) ◄── bus (globalThis) ◄───┤                      │
                │   /auth/start, /auth/callback ─► lib/chatgpt ───────┼──► auth.openai.com   │
                │ instrumentation.ts ─► runner (globalThis) ─► lib/builder ─► api.openai.com │
                │                                           tools ──────────► the web        │
                │   lib/content ◄── content/ (image) + PLATO_BUILT_DIR (volume) ◄─ Publish   │
                └────────────────────────────────────────────────────────────────────────────┘
 Operator machine:  npm run build-course ─► lib/builder (own build.db, own ChatGPT login) ─► PR, as v1
```

### 3.1 Code layout (additions)

```
lib/chatgpt/    oauth.ts (PKCE, authorize URL, exchange, refresh, revoke), credentials.ts (files, locks),
                responses.ts (SSE client, error mapping), models.ts (MODEL_PREFERENCE), status.ts (pure)
lib/builder/    machine.ts (pure: stages, attempts, pauses, backoff schedule, statuses), stages/*.ts,
                tasks/*.ts, tools/*.ts, checks/*.ts (claims, blind solve), schema.ts (build tables),
                store.ts (BuildStore), work-files.ts, reasons.ts, constants.ts, prompts/*.md
lib/builds/     runner.ts (queue, recovery, backoff), events.ts (bus)
components/plato/chatgpt/   OpenAI elements (§8.3)
scripts/        build-course.ts, chatgpt-login.ts, chatgpt-import.ts, chatgpt-smoke.ts, requests-release.ts,
                builder-eval.ts
```

Routes are in §8.1.

- **Pure modules.** `machine.ts` and `status.ts` have no I/O and no clock. `machine.ts`'s derivations (stage status, run time, last activity) are also used by the build page's client code (§6.6).
- **CLI-safe.** `lib/builder` and `lib/chatgpt` import nothing from `lib/dal` or `next`, so the operator's CLI can run them. The app passes in its DB handle, clock, fetcher, model client, `displayCheck(root)` and event sink (the bus; a no-op for the CLI). Tests inject a stub display check.
- **Singletons** are created once on `globalThis` (D13). Importing a module never starts anything, so `next build` and Vitest stay clean.

### 3.2 Stack additions

| Package | Licence | Pin | Use, and why not existing code |
|---|---|---|---|
| `jose` | MIT | lockfile | ID token validation against OpenAI's JWKS, rather than JWKS fetching and JWT checks hand-rolled on `node:crypto` |
| `playwright-core` | Apache-2.0 | exact (1.65.1), with `@playwright/test` pinned exactly to the same version | The in-app display check (D19). `@playwright/test` is a devDependency and not in the image. It is on Next's server-external list, so it isn't bundled; T31a confirms standalone has everything it loads, else the runner stage copies `node_modules/playwright-core` whole. |
| `undici` | MIT | lockfile | `fetch_url` uses undici's own `fetch` and `Agent`, since Node's built-in `fetch` exposes no `lookup` hook (§5.4) |
| `ipaddr.js` | MIT | lockfile | Address range checks for `fetch_url` |
| `linkedom`, `@mozilla/readability`, `unpdf` | ISC, Apache-2.0, MIT | lockfile | `fetch_url`: HTML and PDF to text. The repo has no HTML or PDF parser. |

There is no OpenAI SDK. Its `models.list()` doesn't parse this route's `{ models: [...] }` shape, and every request must pass a field allowlist (§4.4). The client is about 150 lines.

### 3.3 Next.js conventions we rely on (additions)

| Convention | Where documented | How we use it |
|---|---|---|
| `register()` runs once and must finish before the server handles requests | `03-api-reference/03-file-conventions/instrumentation.md` | After migrations, `register()` runs build recovery synchronously (§6.4), then starts the loop without awaiting it. |
| In dev, editing a module re-runs neither `register()` nor the loop | Spikes §1 | Restart `next dev` after changing builder code. |
| Route Handlers can return a streaming `Response` | `02-guides/streaming.md` | The SSE route sends `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no` (live delivery: spikes §1). Cleanup (ping timer, bus subscription) runs from the stream's `cancel()` or `request.signal`'s abort, whichever fires first; T29 checks a closed tab unsubscribes. |
| `next/link` prefetches in production | `02-guides/prefetching.md` | Links that change state (`/auth/start`) are plain `<a>`. |

---

## 4. ChatGPT connection (spec F10)

### 4.1 Registrations and state

- **Host id.** At first start Plato writes `PLATO_CHATGPT_DIR/host.json` with `ext_agent_host_id = urn:uuid:<v4>`. It never changes, and an import never overwrites it.
- **Registration file**: `PLATO_CHATGPT_DIR/<client_id>.json`, keyed by the **issued** `client_id` (`oaiapp_…`).
  - It holds OpenAI's credential record: `email`, `issuer`, `subject`, `client_id`, `ext_agent_host_id`, `id_token`, `access_token`, `refresh_token`, `token_type`, `expires_in`, `scopes`, `saved_at`.
  - Plato adds `redirect_uri`, and `earliest_refresh_at` when the token response's value parses as a time.
- **Writing.** A temp file `.<client_id>.<random>.tmp` is opened with mode `0600` (`O_CREAT|O_EXCL`), written, `fsync`ed and renamed, then the directory is `fsync`ed. Tokens never reach the browser, logs or the activity log. The URL values in §4.3 are the only exceptions.
- **Locks.** Every write to a registration (callback, refresh, import, Check eligibility, Disconnect) takes that registration's lock, from a map on `globalThis.__platoChatgptLocks` (D13). The file is re-read inside the lock.
- **`chatgpt_account`** (SQLite) holds Plato's state per registration:
  - `client_id` (PK), `subject`, `workspace` (null unless the ID token carries one; T23a checks), `email`;
  - `needs_reconnect`, `not_eligible`, `web_search_denied`;
  - `model`, `context_window`, `supports_search_tool`, `web_search_tool_type` (from `/v1/models`; null until read);
  - `imported`.
- **The active registration** is `settings.chatgpt_client_id` (null when *Not connected*).
- **Account identity** is `(subject, workspace)`. While `workspace` is null, two workspaces of one login count as one account (§14).
- **Requests** use the registration active when their step starts.

### 4.2 Status (`lib/chatgpt/status.ts`, pure)

First match, from the active registration:

| Status | Condition |
|---|---|
| *Not connected* | `settings.chatgpt_client_id` is null, or its file is missing |
| *Needs reconnecting* | `needs_reconnect` |
| *Plan usage off* | `scopes` lacks `chatgpt.tokens.use.direct` |
| *Not eligible* | `not_eligible` |
| *Connected* | otherwise |

Tokens are never cleared to show a status. `menuItems(status)` returns WF-A2's seven items in fixed order, each enabled or not:

| Item | Enabled in |
|---|---|
| Manage usage | *Connected* |
| Switch account | *Connected*, *Not eligible* |
| Connect | *Not connected* |
| Allow plan usage | *Plan usage off* |
| Reconnect | *Needs reconnecting* |
| Check eligibility | *Not eligible* |
| Disconnect | every status but *Not connected* |

In the menu, "Connect" is a plain text item labelled **Continue with ChatGPT**. OpenAI's branded button appears only in the row (§8.3).

### 4.3 Flows

**Start.** Every flow is a plain `<a href="/auth/start?kind=<kind>">` (§3.3). The Route Handler calls `requireLearner()` and validates `kind`.
1. It deletes any pending `chatgpt_auth` rows, copying the issued `client_id` of one kept after `invalid_grant` (callback step 4).
2. It inserts a new row: `state`, `nonce`, the PKCE verifier, `kind`, `client_id` (null for a new registration, unless kept in step 1), `expected_subject`, `redirect_uri`, `mode` (`loopback`/`paste`), `return_origin` and `expires_at` (10 minutes).
3. It answers 302 to the authorize URL. The `Location` is never logged.

It is a GET so a new tab opens within the click. A cross-site link can only restart a sign-in: it cancels a pending one and opens OpenAI's consent page. Nothing connects without the learner approving at OpenAI, and the code returns only to this server's `state` row.

**Authorize** at `https://auth.openai.com/api/accounts/authorize`. Every request sends `response_type=code`, `scope=openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, `resource=https://api.openai.com/v1`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`, `ext_agent_host_id` and `redirect_uri`. By kind:

| `kind` (spec F10) | `client_id` | Extra |
|---|---|---|
| `connect`, `switch` | `dynamic_agent_client`, or the `client_id` kept in step 1 | `agent_name_hint=Plato`, only with `dynamic_agent_client` |
| `reconnect` | the active registration's | `id_token_hint`, `login_hint` |
| `allow` | the active registration's | `id_token_hint`, `login_hint`, `prompt=consent`; `force_reconsent=true` instead if T23a finds `prompt=consent` ignored |

**Values in URLs**, the only secrets or identifiers that leave the server this way:

| Value | Where | Lifetime |
|---|---|---|
| `state` | authorize and callback URLs | 10 min, single use |
| `code` | callback URL, the pasted address | single use, and useless without the server's PKCE verifier |
| `id_token_hint` | authorize URL, to `auth.openai.com` only | the token's `exp` |
| `login_hint` | authorize URL, to `auth.openai.com` only | the account's email |
| `client_id` | callback URL, the pasted address | the registration's life; not secret |
| `ext_agent_host_id` | authorize URL, to `auth.openai.com` only | permanent |

**Redirect URI.** The path is always `/auth/callback`, OpenAI's own form. It is shared by the app, `chatgpt:login` and imported registrations, and stored with each registration. Only the port varies. One function, `connectMode(host)`, decides the mode, for `/auth/start` and for Settings.
- **Loopback mode**, when the `Host` is `localhost:<p>` or `127.0.0.1:<p>`:
  - The redirect URI is `http://127.0.0.1:<p>/auth/callback`, using the browser's port, so it survives Docker port mapping. `return_origin` is built from that `Host`, never from `X-Forwarded-*`.
  - The link opens in the same tab.
- **Paste mode**, any other host:
  - The redirect URI is `http://127.0.0.1:1455/auth/callback`, and the link opens in a **new tab**.
  - Settings shows the paste field as soon as a start link is clicked (client state), and on render while a pending paste-mode row exists. Its line: † "After you approve, your browser shows an error page. Copy its address and paste it here."
  - If something on the learner's machine listens on port 1455, the browser shows that program's page instead of an error. The address bar still holds the code to paste.
  - `finishConnect(url)` parses `code`, `state`, `client_id` and `error` from the pasted address.

**Callback.** `app/auth/callback/route.ts` handles loopback mode, and acts only when the request's `Host` is loopback and the row's `mode` is `loopback`; anything else gets the expired page. `finishConnect` acts only on `paste` rows. `proxy.ts` excludes `auth/callback$`. The callback route shows each outcome below as a static page; `finishConnect` returns `{ ok: true }` or `{ ok: false, error }`, each error with its line: `expired` (step 1's), `denied` († "Nothing was connected."), `unreachable`, `removed` and `other_account` (steps 4–5).
1. Look up the `chatgpt_auth` row by `state`. If it is missing or expired, render a static page: † "That sign-in expired. Go back to Plato and try again." It never redirects, because the request may be on `127.0.0.1`, where the passcode cookie isn't sent.
2. If the callback says `error=access_denied`, delete the row. Nothing changes (spec F10: "If you cancel, nothing is connected"). Any other `error`: delete the row, log the code, show the expired page.
3. A callback is a new registration only when the row's `client_id` is null. Then a missing `client_id`, or one not matching `^oaiapp_[A-Za-z0-9_-]{1,128}$`, is incomplete. Otherwise a missing `client_id` means the row's, and a different one is `other_account`. Incomplete: delete the row and show the expired page (OpenAI: never store `dynamic_agent_client`).
4. Exchange the code at `https://auth.openai.com/api/accounts/oauth/token`: `grant_type=authorization_code`, `client_id` (the row's when set, else the callback's), `code`, `code_verifier`, `redirect_uri` (the row's), `resource`. No client secret.
   - On a network or 5xx failure, **keep the row**. The page says † "Couldn't reach ChatGPT", with a link that reloads it. `finishConnect` keeps the pasted address and offers to try again (spec F12 rule 4).
   - On `invalid_client` for `reconnect` or `allow` (Plato was removed in ChatGPT), delete the auth row, the registration's file and its `chatgpt_account` row, and clear `settings.chatgpt_client_id`. The line is † "Plato was removed in ChatGPT. Connect again." Connecting the same account later resumes its builds (§6.4 loop step 3). T23a records where this failure appears; if it never returns to Plato, the way out is Disconnect, then Connect (§11 Runbook).
   - On `invalid_grant` for a new registration, store the callback's `client_id` on the auth row and keep it, so the next start copies it (OpenAI: retry with that client ID). Show the expired page.
   - On any other failure, delete the row and show the expired page.
5. Validate the ID token with `jose`: `iss`, `aud` (the issued `client_id`), `exp`, `nonce`. For `reconnect` and `allow`, refuse a different `client_id` or `subject` with † "Reconnecting goes to the same account." (`other_account`).
6. Delete the auth row and write the registration file. Then, in one transaction, write the `chatgpt_account` row, clear `needs_reconnect` and set `settings.chatgpt_client_id`. If another registration was active, revoke it (Disconnect step 2), then delete its file and `chatgpt_account` row.
7. Read `/v1/models` (§4.4). On `not_eligible`, set the flag. On `unavailable`, connect anyway; the fields stay null until the next read.
8. Emit a `connection` bus event (§6.6), then return to Settings: loopback mode redirects to `<return_origin>/settings?connected=1`. In paste mode, the page calls `router.refresh()` and focus moves as for `?connected=1`.

**First-use notice** (WF-A3). Settings opens it whenever the status is *Connected* and `settings.chatgpt_notice_seen_at` is null, so it also follows an import. Any close calls `dismissFirstUse`. On close, focus moves to the ChatGPT heading (`tabIndex=-1`) through the dialog's `finalFocus`. `?connected=1` only moves focus there when no notice opens, then `router.replace('/settings')` drops it.

**Refresh** (`oauth.ts`).
- **When:** before a request whose access token expires (`saved_at + expires_in`) within 5 minutes, but not before `earliest_refresh_at` when it is set; and once after a 401, ignoring `earliest_refresh_at`.
- **Form:** `grant_type=refresh_token`, `client_id`, `refresh_token`, `resource`. Success replaces `access_token`, `refresh_token`, `expires_in`, `scopes` (from `scope`), `saved_at`, `earliest_refresh_at`, and `id_token` when returned (validated as in callback step 5), in one atomic write under the lock. A crash before the rename leaves the old refresh token, whose reuse ends *Needs reconnecting*; accepted.
- **Terminal errors** set `needs_reconnect`: `invalid_grant`, `invalid_refresh_token`, `token_expired`, `refresh_token_expired`, `refresh_token_invalidated`, `refresh_token_reused` and `invalid_client`.
- **Network and 5xx failures** change nothing (spec F10: never on a network failure).
- Every change of status emits `connection`.

**Disconnect.**
1. Abort the running request.
2. Revoke the refresh token at the `revocation_endpoint` (skipped, with `revoked: false`, for an imported registration: OpenAI can't yet revoke transferred sessions): POST `token`, `token_type_hint=refresh_token`, `client_id`. An empty 200 is success, even for an already-invalid token. Retry network and 5xx failures three times.
3. Delete the file, its `chatgpt_account` row and the pending auth rows, and clear `settings.chatgpt_client_id`.
4. Emit `connection`, and return `{ revoked: boolean }`. The toast says † "Disconnected from ChatGPT.", adding † "Plato may keep access until you remove it in ChatGPT settings." when `revoked` is false.

The JWKS and revocation URLs come from `https://auth.openai.com/.well-known/openid-configuration` (`jwks_uri`, `revocation_endpoint`).

**Check eligibility.** One minimal request ("Reply with OK"), mapped by §4.4. Success clears `not_eligible`; other kinds set flags as in §4.4, without pausing. `usage_limit` counts as eligible. `refused` changes nothing and returns `{ error: 'refused' }`. `unavailable` returns `{ error: 'unreachable' }`, shown as WF-B3's "Couldn't reach ChatGPT" toast with Try again. Anything else returns `{ status }`, and the toast says † "Plato can use your plan now." when *Connected*, else † "ChatGPT still doesn't allow this account's plan." A change emits `connection`.

### 4.4 Model requests (`lib/chatgpt/responses.ts`)

- **Request.** `POST /v1/responses` with an **allowlist** of fields: `model`, `instructions`, `input`, `tools`, `include: ["reasoning.encrypted_content"]`, `store: false`, `stream: true`. Developer guidance goes in `instructions` or `developer` items; `system` items are rejected (400 in the spike).
- **Tools.** Plato's function tools go in one `{ type: "namespace", name: "plato", tools: [...] }` entry, as OpenAI's preview limitations say; T23a checks a namespaced loop with replay, and flat tools are the fallback. Hosted search is added as the model's `web_search_tool_type` (else `web_search`) while the model has `supports_search_tool` and the registration isn't `web_search_denied`.
- **Output.** Items are collected from `response.output_item.done` events. Every output item, `reasoning` and `web_search_call` included, is stored and replayed in order in the next request's `input`. If T23a finds replay rejected, those two kinds are dropped from history.
- **End of stream.** Success is `response.completed`, whose own `output` can be empty (spikes §4). A stream that closes with no terminal event, or sends nothing for the idle limit, fails as `unavailable`. The idle limit is 120 s, raised to twice the longest gap T23a records.
- **Progress.** Stream events update the running step's `progress_at` and emit a `progress` bus event, each at most once every 10 s.
- **Model.** `GET /v1/models` keeps entries with `visibility == "list"` and `supported_in_api` not false. The first slug in `MODEL_PREFERENCE` (initially `['gpt-6.2-sol']`) that is listed wins, else the first listed. If none passes the filter, the first entry unfiltered; an empty list fails as `not_eligible`. Its fields are stored on `chatgpt_account` (§4.1). It is read on connect, when a build leaves `queued`, on every Continue, and whenever the fields are null. If a read fails, the stored fields are used; while they are null, the next model step fails with the read's kind. If the stored slug is no longer listed, the model is chosen again. When the chosen model changes, the running task's items are dropped, as for `builder_version` (§6.4). `context_window` sets the task budget (§5.3).
- **Logging.** Every request logs status, the error code and the request id to stdout, never tokens or bodies. The request-id header is `x-request-id` or `openai-request-id`, whichever is present, until T23a records which (the spike saw neither).

**Error mapping.** Errors come from three places: the body of a rejection before the stream (`error.code`, else `{"detail": …}` with the HTTP status), an in-stream `error` event, and `response.failed` (`response.error.code`). A usage limit can arrive mid-stream this way. The table applies to all three, matching the code first, then the HTTP status. T23a captures real bodies for usage limit, not eligible, context too long and a bad model, and this table is updated from them.

| Signal | Kind | Effect on a build |
|---|---|---|
| `subscription_sharing_usage_limit_exceeded`, or 429 | `usage_limit` | Pause: usage ran out |
| 401 or `subscription_sharing_invalid_user`, after one refresh and retry | `needs_reconnect` | Set `needs_reconnect`; pause: connection |
| `chatpass_v2_scope_not_authorized`, or a 403 naming `chatgpt.tokens.use.direct` (T23a confirms) | `scope_lost` | Remove the scope from `scopes` (*Plan usage off*); pause: connection |
| `subscription_sharing_user_not_eligible`, or any other 403 before the stream (provisional, T23a) | `not_eligible` | Set `not_eligible`; pause |
| `subscription_sharing_usage_unavailable`, `subscription_sharing_user_unavailable`, 503, network error, broken or idle stream | `unavailable` | Retry as a brief outage (§6.4) |
| `subscription_sharing_unsupported_capability` whose `param` names search, or a 400 whose `detail` names `web_search` | `no_web_search` | Set `web_search_denied`; repeat the step without it |
| `subscription_sharing_unsupported_capability` whose `param` names `model` | `no_model` | Choose the model again without that slug; repeat the step |
| `subscription_sharing_route_not_supported`, other `subscription_sharing_unsupported_capability`, other `chatpass_v2_*`, any other 400, `response.incomplete` | `refused` | No retry. Pause with reason `refused`; the log says † "ChatGPT refused a request (code)", with the code, else the HTTP status; `detail` is never logged or shown (R28). |

The context budget (§5.3) keeps requests under the window, so there is no context-length row until T23a captures one.

### 4.5 Where we depart from OpenAI's guidance

| Guidance | What we do | Why, and the risk |
|---|---|---|
| Keep each account's registration and reuse it on the next sign-in | Connect and Switch register anew; Disconnect and Switch delete the old file | The spec has no saved-account picker. Each reconnect may add a Plato entry in ChatGPT settings (§14, T23b). |
| Ask for sign-in again only after confirmed revocation or a terminal refresh error | A 401 that persists after one refresh also sets *Needs reconnecting* | Otherwise a dead token would retry forever |
| Complete sign-in on the machine that runs the browser, and copy the file | Paste mode exchanges the code on the server | R20; awaiting OpenAI's answer (T23b) |
| Check granted scopes before storing credentials | A registration without `chatgpt.tokens.use.direct` is stored, as *Plan usage off* | So Allow can send `id_token_hint`. No model request is made without the scope; T23b asks. |
| Clear tokens after a terminal refresh error; `invalid_client` means fix the client | The file stays until Reconnect or Disconnect; `invalid_client` means Plato was removed in ChatGPT | Reconnect needs the hints; T23a checks `invalid_client` |
| `earliest_refresh_at` is undocumented | Never refresh before it, when it parses; ignore it otherwise | T23a records its type and value |

---

## 5. The course builder (spec §10)

### 5.1 Work directory

`<root>` is `PLATO_BUILDS_DIR/<buildId>/` in the app, and `.pipeline/<requestId>/` for the operator.

```
<root>/files/                 model tools reach only this folder, never courses/ or published.json
  01-questions.yaml  02-scope.yaml  03-sources.yaml  03-notes/<source>.md
  lessons/<lesson>.yaml, .md  each lesson in v1's format, written by its lesson task; assets/ beside it
  citations/<lesson>.yaml     per cited place: (place, source, locator); written with the lesson
  checkpoints/<module>.yaml   checkpoint exercises, written by the module's checkpoint task
  review.yaml                 written by the review task
  published.json              { "courses": [] }, so files/ is a valid content root
  courses/<courseId>/          the draft (v1 §5.1 layout), assembled by code on every attempt
    course.yaml, lessons/      course.yaml from the scope; lessons, each module's checkpoints merged into its last
    _audit/                   written by code only
<root>/sources/<hash>.txt     each source's text (§5.4)
<root>/screens/               display-check screenshots
```

Builder state (steps, conversation items, gate results) is in SQLite, never in the work directory. Schemas for the work files are in `lib/builder/work-files.ts`.

### 5.2 Stages, tasks and attempts

A **task** is one bounded piece of model work with a fresh context: its own instructions, inputs and tools. It ends when the model calls `done`. Its id is `<stage>/<attempt>/<name>`, such as `write/2/lesson:key-exchange`; fix tasks are `fix:<owner>`, judges `judge`, and Check's per-lesson requests `claims:<lesson>` and `solve:<lesson>`.

The first **attempt** of a stage runs all of its tasks, then its gate. A later attempt runs only what the Next attempt column says, plus any task that failed, then the gate. `MAX_ATTEMPTS = 3`, counting the first (spec §10).

| Stage | Tasks (each a fresh context) | Gate (run by code) | Next attempt | Result shown |
|---|---|---|---|---|
| Key questions | One request with a `submit` tool and a strict schema: the title, 3–5 questions, v1 spec §8's content policies, and a decision (`build`, or `not_build` with a one-sentence reason) | Schema check, then a judge: each question is specific, self-contained and answerable. `not_build` skips the judge and ends the build *Not built* (kind `decision`). | `submit` again, with the findings | "3 questions" |
| Scope | One `submit` request: kind, target length, `coverLabel`, modules, lessons, concepts per lesson, key-question map, out-of-scope line, policy note | Schema; every key question covered; each concept in one lesson; the estimate (lessons × `LESSON_EST_MIN` + modules × `CHECKPOINT_EST_MIN`) within `LENGTH_TOLERANCE` (25%) of the target | `submit` again, with the findings | "12 lessons · ~5 hrs" |
| Research | One search task calls `fetch_url` on each candidate, in verify mode (title and the first 1,000 characters), so it can replace a dead link, then writes `03-sources.yaml` with each source's `url`. Code drops entries with no cached text. Then one notes task per source pages through the cache and writes `03-notes/<source>.md`, with locators. A source that can't be read is dropped, not failed. | Schema; a note for each kept source (code); a judge applying v1's criterion: learner-named sources used where suitable, then authoritative, open-access and recent, balanced when contested | The search task with the findings, then notes tasks for new sources only | "14 sources" |
| Write | One task per lesson: the scope, that lesson's notes and the authoring brief. Content ids are `<type prefix>-<lesson id>-<name>`. It writes the lesson and `citations/<lesson>.yaml`, including cites in YAML text fields. Then one checkpoint task per module, given its lessons' concepts and anchors. Code assembles the draft (§5.1): checkpoint exercises merge into the module's last lesson; `files/assets/` is copied to the course's `assets/`, and a name two lessons write is a finding. `validate` maps a finding to its owner by file, or by exercise id for checkpoints; a `course.yaml` finding goes to the scope's fix task. | `course:validate --json` reports no errors | Fix tasks get the findings grouped by owner. If a fix changed `02-scope.yaml`, Scope's code checks run inside this gate (and Check's), their findings going to this stage's fix tasks. A *Passed* stage never changes status. | "12 lessons written" |
| Check | Code runs claims and blind solve (§5.6). One review task writes `review.yaml`: findings without resolutions, each becoming a fix-task finding; the next attempt's review writes `resolution` for each fixed one, and an unresolved one fails the gate (category `review`). Code writes all three into `_audit/`, then runs the display check. | `course:validate --publish` and the display check pass | Fix tasks get the failures. A changed lesson re-runs its claims and exercises, its module's checkpoint exercises, and the review. | "All checks passed" |
| Publish | None (code, §6.5) | On the staged copy: Scope's code checks (against `02-scope.yaml`), `validate --publish` and the display check (R32). Operator: none; the operator publishes as in v1. | From step 1 of §6.5 | "Published" |

- **Constants** live in `lib/builder/constants.ts`. T28 sets `LESSON_EST_MIN` and `CHECKPOINT_EST_MIN` from the fixture courses' estimates (v1's `derive.ts`).
- **Prompts** are `lib/builder/prompts/*.md`, committed source, added to the build by `outputFileTracingIncludes`.
- **Changed lessons.** The Check gate's result stores a sha256 of each lesson's `.yaml` and `.md`. A lesson is changed when either differs.
- **Title and course id.** Code sets the title from Key questions' output and fixes the course id at the end of Scope (§5.5). Until then, the build's title is the first 60 characters of the request.
- **Not-built reason.** Every gate finding has a `category`. Categories include `task` (a task failed), `size`, `review` and `publish`. The reason is the sentence for the first failing category, from `lib/builder/reasons.ts` (§8.3).
- **Judges** are single requests in a fresh context. The judged output is wrapped as data, and they return `{ pass, findings: [{ category, issue }] }`. Anything code can count is counted in code.

**Loop rules** (`machine.ts`):

| Case | Rule |
|---|---|
| Model replies with text and no tool call | Remind once ("Call a tool, or `done`"). A second time fails the task. |
| Malformed arguments, or an unknown tool | Return the error as the tool result. Three in a row fail the task. |
| `done` before the task's required files exist | Return what is missing as the tool result |
| `MAX_REQUESTS_PER_TASK = 40` model requests reached | Fail the task |
| Estimated input over budget (§5.3) | Fail the task, with category `size` |
| A failed task | The attempt's other tasks still run, but the gate doesn't, and the attempt fails. The next attempt re-runs the failed task, with the failure as its finding. |
| What counts as a step | Every model request and tool call, including judges, gates and Publish. Outage retries and repeats reuse the step. |

### 5.3 Context and usage budget

- A task's input is its instructions, its inputs and its own history. Nothing carries over between tasks except files.
- `read_file` and `fetch_url` return at most 20,000 characters, with an `offset` to page. `write_file` returns only "Wrote <path> (<n> words)".
- A task's estimated input is the last response's `usage.input_tokens` plus characters ÷ 4 of the items added since (all of them, for the first request). It must stay below half the model's `context_window`.
- **Usage per build** is about 1–1.5M input tokens for a 12-lesson course (spikes §3), plus about 8.5k per hosted search call (spikes §4). A lesson write took 5.5k input and 4.8k output tokens, and 98 s. T33 measures a full build.

### 5.4 Tools

Every function tool takes a required `doing`: plain text of at most 80 characters, with no URLs, shown as the build page's current activity and as the step's log line. Hosted search shows as † "Searching the web". Code's own steps log fixed lines, each a constant, such as WF-D2's "Usage limit reached. Build paused."

| Tool | Does | Limits |
|---|---|---|
| `read_file`, `write_file`, `list_files` | Within `<root>/files/` | Paths are NFC-normalized, resolved with `realpath` and must stay inside. `courses/`, `published.json` and symlinks are refused, compared case-insensitively. ≤ 1 MB per file. |
| `fetch_url` | GET `http(s)`. Returns the text, plus the final URL. | Below |
| `web_search` | OpenAI's hosted search (§4.4) | Without it, the model proposes URLs and `fetch_url` verifies each one. |
| `validate` | Assembles the draft, runs `course:validate --json` in process, and returns the findings for the files the task owns | — |
| `done` | Ends the task | — |

**`fetch_url`** writes each source's text, cut at 200,000 characters, to `sources/<sha256 of the final URL>.txt`, with an index from requested and final URL to that file. Code finds a source's text through its `url` in `03-sources.yaml`. A call with `offset`, or for a URL already cached, reads the cache and sends no request. Otherwise it uses undici's `fetch` with `redirect: "manual"` and `User-Agent: Plato/1.1`, following at most 3 hops itself. On every hop:
- the scheme is `http:` or `https:`;
- the host (an IP literal, or every address `lookup` returns with `all: true`) must be global unicast by `ipaddr.js`'s `unicast` range, after unwrapping IPv4-mapped addresses. Anything else is refused, and the connection goes to the address checked;
- the body is at most 5 MB after decompression, counted while streaming, within 20 s.

**Parsing** runs in a `worker_threads` Worker, terminated at 10 s or past `resourceLimits.maxOldGenerationSizeMb = 256`, so it never blocks the server. Its entry is a plain `lib/builder/tools/parse-worker.mjs`, added by `outputFileTracingIncludes`; the three parsers go in `serverExternalPackages`. It reads at most 50 PDF pages; past either limit, the source is dropped.
- PDF by content type or `%PDF` magic, through `unpdf`.
- HTML is decoded by its charset, then Readability, falling back to the body text.
- Other `text/*` is returned as is. Anything else is refused as unreadable.

**Other rules.**

- **Display check** is not a model tool. Code runs it after structure validation passes.
- **No other capabilities.** There is no shell, no code execution, and no access outside `files/`.
- **Hostile pages.** A fetched page is data. It can:
  - spend usage, at most `MAX_REQUESTS_PER_TASK` model requests per task;
  - write bad files, which the gates catch;
  - get the model to fetch a URL that carries parts of the request text. This is accepted: the request is the learner's own topic, which they chose to send.

  It can't reach the audit, the builder's state or the learner's progress.
- **Model-written content is untrusted.** v1 treated content as trusted; built courses are served on Plato's origin. The renderer's limits are security controls: no raw HTML (`allowDangerousHtml: false`), SVG sanitized, link `href` only `http:`, `https:` or `#fragment`, and KaTeX `trust: false`. `render.ts` enforces them (T28), and `course:validate` refuses anything else.
- **Send only what's needed** (spec F12 rule 5): a build's only learner input is the request text.

### 5.5 Course ids

- Code fixes the course id at the end of Scope: a slug of the title, at most 48 characters before any suffix.
- **App-built ids end in `-a` plus four digits** (`how-mrna-vaccines-work-a3091`), chosen so the id is unique in the built root. `scripts/course-validate.ts` and `content:check` refuse that form when the root is the image root.
- **Operator ids** never take that form: code drops such an ending from the slug. They stay unique among the image's published ids as in v1, so the two roots never collide.

### 5.6 Check, run by code

- **Claims.** A place is `brief:<n>` (the brief's nth paragraph) or `yaml:<path>`. A locator is a label plus a verbatim quote of at most 200 characters. A claim is identified by `(source, locator)` across attempts. For each lesson, code reads `citations/<lesson>.yaml`.
  - **Finding the passage.** Code searches the source's cached text (§5.4) for the quote, ignoring case and whitespace, and takes 2,000 characters either side. With no match, the claim is `locator_not_found`, and no request is sent.
  - **Request.** One fresh-context request per lesson: the claims, with their passages. The research notes are never sent. It returns `supported` or `unsupported` per claim.
  - **Failures.** Every claim that isn't supported becomes a finding for the lesson's fix task. After each check, code writes `claims.yaml` in v1's schema (`lib/content/audit.ts`), with `claim` the place's plain text and `locator` `<label>: "<quote>"`. An unsupported claim gets no entry, so `validate --publish` fails on coverage. The gate's result stores each attempt's `(source, locator)` set, for `removed`:
    - `confirmed` when supported;
    - `labelled-uncertain` if the place now carries `:uncertain`;
    - `removed` if the place is gone.
- **Blind solve.** For each lesson, one fresh-context request with:
  - the plain text of the briefs that teach the exercises' concepts, rendered from HAST to text;
  - those exercises, without their keys.

  It returns `BlindSolveAudit`'s shape: a verdict on every option, sentence and fix. Code then applies v1's rule: exactly one option is defensible, and it is the key. For fill-in, the answer must normalize to an accepted one.
- **Writes.** Code alone writes `_audit/claims.yaml`, `_audit/blind-solve.yaml`, and `_audit/review.yaml` (copied from `review.yaml`).

### 5.7 Display check in process

- **Library.** `scripts/lib/display-check.ts` takes a running server's base URL and a `browser`, rather than starting its own server. It imports `chromium` from `playwright-core`, which finds its shell through `PLAYWRIGHT_BROWSERS_PATH`. It launches with `chromiumSandbox: true`; T31a checks it starts on Fly's VM, else §14 records the risk of a renderer exploit reading credentials.
- **In the app**, it loads `/dev/preview/<courseId>?root=build:<buildId>` (the draft) or `?root=staging:<buildId>` (the Publish copy) on `127.0.0.1:<PORT>` (`PORT` defaults to 3000; start-up refuses a `HOSTNAME` that excludes loopback).
  - **`root`** must match `^(build|staging):<buildId>$`. The id is looked up in the DB, and the path comes from it, never from the parameter.
  - **When it answers:** as in v1 when test hooks are on. Otherwise only with a `root` naming an existing, unfinished build, and, when the gate is on, `Authorization: Bearer <PLATO_PASSCODE>`, compared with `passcodeMatches`. The Playwright route adds the bearer to every request it lets through.
  - **Everything else is a 404**, so CI's existing smoke check, which sends the bearer with no `root`, still passes.
  - The rule is a pure `previewAccess({ hooks, gate, root, build, bearer })`, with a table test.
- **For the operator**, `build-course` starts a local server as v1's script does: test hooks on, a random passcode, `PLATO_CONTENT_DIR=<root>/files`, and `PLATO_CHATGPT_DIR`, `PLATO_BUILT_DIR` and `PLATO_BUILDS_DIR` inside its temp DB directory, overriding inherited values so its recovery touches nothing real (tested). With no `PLATO_OPENAI_URL`, its OpenAI calls fail as `unavailable` (§10.1); the preview makes none.
- **Network.** Playwright routes block every request outside the preview origin.
- **Resources.** Chromium closes after each check. One check runs at a time, one viewport at a time.
- **Output.** Same viewports and assertions as v1. Screenshots go to `<root>/screens/`, and a summary of each failure goes to the fix task.

---

## 6. Builds in the app (spec F11)

### 6.1 Data model (additions)

| Table | Columns | Notes |
|---|---|---|
| `build` | `id`, `request_id`, `title`, `subject`, `workspace` and `email` (the ChatGPT account, set when the build first leaves `queued`), `builder_version`, `status` (`queued`/`building`/`paused`/`done`/`not_built`), `pause_reason`, `not_built_kind` (`decision`/`gate`), `not_built_reason`, `course_id`, `unseen`, `banner` (boolean, §6.6), `queued_at`, `ended_at` | Index (`status`, `queued_at`). Partial unique index `build_one_active` on (`request_id`) where `status` is `queued`, `building` or `paused`. |
| `build_step` | `build_id`, `seq`, `stage`, `attempt`, `task`, `kind` (`model`/`tool`/`judge`/`check`/`gate`/`publish`), `status` (`running`/`waiting`/`done`/`failed`), `retry_at`, `outage_since` (the first failure of the current outage), `result` (JSON: a gate's pass and findings, a stage's result), `log` (JSON array of `{ at, text, wrote? }`, `wrote` being a lesson number), `doing`, `restarts`, `run_ms`, `progress_at`, `started_at` (reset on each try), `ended_at` | PK (`build_id`, `seq`). This is the activity log. `waiting` with `retry_at` waits for an outage retry; without it, for Continue. |
| `build_item` | `build_id`, `task`, `seq` (the item's order in the task), `step_seq`, `item` (JSON) | PK (`build_id`, `task`, `seq`). Written in the same transaction as its step; deleted when its task's `done` commits, and the rest when the build ends |
| `chatgpt_account` | §4.1 | |
| `chatgpt_auth` | §4.3 | |
| `settings` | adds `chatgpt_client_id`, `chatgpt_notice_seen_at` | |
| `course_request` | adds `claimed_at` | Set by the operator's claim (§7) |

- **Types.** Ids are UUIDs; flags are booleans; enums are text with a `CHECK`; times are integer milliseconds. No foreign keys: cancel deletes a build's rows in one transaction.
- **Ownership.** `build`, `build_step` and `build_item` are defined in `lib/builder/schema.ts` (Drizzle) and re-exported by `lib/db/schema.ts`. One migrations folder serves both: the app applies it with its own. `build-course` opens `build.db` with better-sqlite3 and runs Drizzle's migrator itself, never through `lib/db/client` or `migrate`, which import `server-only`.
- **`builder_version`** is a constant bumped whenever prompts, tool schemas or work-file schemas change (§6.4 recovery).

**Derived on read** from `build_step`, as in v1's "derive, don't store":
- **publishing**: `building` with a `publish` step;
- each stage's status (*Waiting*, *Running*, *Fixing*, *Paused*, *Passed*, *Failed*) and result, *Paused* being the current stage of a paused build (WF-D2);
- the current activity: the latest `doing`;
- "last activity": the latest `progress_at` or `ended_at`;
- the run time: the sum of `build_step.run_ms` (each try's time, added when the try ends), plus `now − started_at` for the running step. It reads † "Building for {t}", "Paused after {t}", † "Built in {t}" or † "Stopped after {t}"; *Queued* shows none;
- the stall cause: the latest log line of a step waiting with `retry_at`;
- log lines for display: a pure function collapses consecutive entries with `wrote` into one line, such as "Wrote Lessons 1–12" (WF-D1). Times are formatted in the learner's zone: the server renders them, and the client corrects them after mount.

### 6.2 Statuses

**Request status** (replaces v1 §7.9). The latest build is the one with the latest `queued_at`, then `id`. First match:

| Status | Condition |
|---|---|
| *Published* | a manifest entry in either root has its `requestId` |
| *Not built* | `not-built.json` lists it, or its latest build is `not_built` |
| *Building* | its latest build is `queued`, `building` or `paused` |
| *Not started* | otherwise |

- **Building in the app** is offered for *Not started* requests with no `claimed_at` (WF-C1: greyed, "being built from the command line").
- **Start over** is offered only when `not_built_kind = gate` (R36).

**Pause reasons**, mapped to spec F11's table:

| Reason | Spec row | Set when |
|---|---|---|
| `usage_limit` | Usage ran out | §4.4 |
| `connection` | *Needs reconnecting*, *Not connected* or *Plan usage off* | §4.4, Disconnect, or the status leaves *Connected* |
| `not_eligible` | *Not eligible* | §4.4, or the status becomes *Not eligible* |
| `account_changed` | A different account is now connected | §6.4 loop steps 3–4 |
| `unavailable`, `refused`, `interrupted` | The last row: ChatGPT unavailable, or a restart | §4.4, §6.4 |

### 6.3 Entry points (spec F12)

The first matching column applies: not *Connected*, then head build paused for `usage_limit`, then *Connected*.

| Entry point | Not *Connected* | Head build paused for `usage_limit` | *Connected* |
|---|---|---|---|
| Send a request (`createRequest`) | Save as *Not started*; WF-B2 dialog | Save; queue; usage-limit dialog (WF-B3) | Save; start or queue its build |
| Build a saved request (`buildRequest`) | WF-B2 dialog | Queue; usage-limit dialog | Start or queue |
| Continue (`continueBuild`): offered for `usage_limit`, `account_changed`, `unavailable`, `refused`, `interrupted` | WF-B2 dialog | On that build: continue; it pauses again at once if the limit holds, and the build page's WF-D2 alert says so | Continue (§6.4) |
| Start over (`startOver`) | WF-B2 dialog, with no confirm | Confirm (WF-D4.1), then queue; usage-limit dialog | Confirm, then a new build |

**Cancel** (`cancelBuild`) is offered for *Queued*, *Building* and *Paused* in every connection status, uses no usage, and is refused once a publish step exists (§6.4).

**Results.**
- `createRequest` returns `{ ok: false, error }` (validation, as in v1) or `{ ok: true, requestId, outcome, buildId? }`.
- `buildRequest`, `continueBuild` and `startOver` return `{ ok: true, outcome, buildId, title }`, `title` being the head's for `queued`; `usage_limit` adds `headId`, the paused head. `buildRequest` returns `{ ok: false, error: 'claimed' }` if the operator claimed the request meanwhile, and the page refreshes.
- `outcome` is `started`, `queued`, `blocked` (not *Connected*: the WF-B2 dialog) or `usage_limit`; `continueBuild` returns only `started` or `blocked`. `buildId` is the build acted on: the new one from `buildRequest` or `startOver`, the continued one from `continueBuild`. `createRequest`'s result carries the same fields.
- `cancelBuild` returns `{ ok: true }`, and the client goes to Today. It returns `{ ok: false, reason: 'publishing' }` if a publish step appeared meanwhile; the page then refreshes.
- `finishConnect`'s results are in §4.3.

**Where the client goes.**
- On `started` and `queued` from the form, back to Today with a toast: † "Building *{title}*" or † "Queued behind *{title}*". After `startOver`, to `/builds/<buildId>`, also once its usage-limit dialog closes.
- When a dialog opened from the form closes, to Today; elsewhere the page stays. "View build" opens `headId`'s page, where the learner can continue or cancel (R34). "Go to Settings" opens `/settings`.
- Sign-in start links appear only in Settings. Everywhere else, fixing the connection links to `/settings`; from the build page, the WF-B2 dialog's body is † "Fix your ChatGPT connection, then come back to this build."
- Dialogs opened from a menu or sheet set `finalFocus` to its ⋯ trigger, except where §4.3 sends focus to the ChatGPT heading.

**Races.**
- A second active build of one request fails on `build_one_active`; the action returns the existing build's outcome. The operator's claim and `buildRequest` check and set the request's state in one transaction, so exactly one wins (§7).
- `continueBuild` is `UPDATE … WHERE status = 'paused'`, a no-op when no row changes. `cancelBuild` is a no-op on a missing build.

**Fail soft** (spec F12 rule 4) covers the actions that call OpenAI: `checkEligibility`, `finishConnect` and the callback (§4.3). Starting a build calls none (R31).

### 6.4 The runner (`lib/builds/runner.ts`)

**Lifecycle.**
- `startBuildRunner()` is idempotent and keeps its instance on `globalThis`.
- `register()` runs **recovery** synchronously, then starts the loop. Recovery:
  - increments `restarts` on every `running` step, which stays `running` and repeats, or pauses at 2 (Restarts, below);
  - restarts the retry window of every step waiting with `retry_at`;
  - for a build whose `builder_version` differs, drops the running task's items, so the task restarts with a fresh context; files are kept, and `builder_version` is set to the current one;
  - deletes work directories and `.staging/` copies whose build is finished or missing;
  - for registration files (`oaiapp_*.json` only, never `host.json`) and `chatgpt_account` rows other than the active registration's: reads each file's refresh token, deletes the file and row, then revokes the token in the background (best effort).
- `createRunner({ db, clock, sleep, model, fetcher, displayCheck, events, dirs })` is the factory, so tests inject everything.
- **Errors.** The loop catches every error. An unexpected one (a bug, a full disk, a Chromium launch failure) logs † "Plato hit an internal error" on the step and pauses the build with `interrupted`. Nothing throws out of `register()`'s promise.

**Queue.** The head is the oldest `queued_at` among builds that are `queued`, `building` or `paused`. Only the head runs, and a paused head blocks the rest (spec F11: "keeps its place").

**Loop.** It wakes on `status` events (which `createRequest`, `buildRequest`, `startOver`, `continueBuild` and `cancelBuild` emit), on `connection` events, and when a step ends. There is no other timer except backoff.

1. **Head `queued`, not *Connected*:** pause it by the §6.2 mapping.
2. **Head `queued`, *Connected*:** set `subject`, `workspace`, `email` and `builder_version`, then set it `building`.
3. **Head paused, on a `connection` event, now *Connected*:**
   - if its `subject` is null (it never left `queued`), set the fields as in step 2 and resume;
   - if the active account matches the build's and the reason is `connection` or `not_eligible`, resume. A reconnect after a disconnect is a new registration of the same account, so it matches;
   - if the account differs, whatever the reason (`usage_limit` included), change it to `account_changed`. A build paused `account_changed` whose own account is active again resumes.
4. **Head `building`, status no longer *Connected*, or the active account differs** (a switch, spec F10): abort the step and pause by the §6.2 mapping, or with `account_changed`. If only the registration changed (a switch to the same account), abort the step and repeat it on the new registration, with no pause (R35). A `publish` step is never paused or aborted this way: it calls no OpenAI endpoint and runs to the end.
5. **Head `building`:** run the next step, unless the build is marked cancelling.

**Steps and durability.** A step is a `build_step` row, set to `running` before it starts.
- **Files first.** Tool steps write files before anything else, and every tool is idempotent: `write_file` replaces the file whole.
- **One commit.** The step's result, its log lines and its conversation items commit in **one transaction**. A crash before the commit leaves the step `running` with none of its output recorded, so repeating it is safe.
- **Several calls.** When one response has several function calls, each call is its own tool step and commits its own output before the next runs.
- **Gates and checks** store their results on their step, so a repeat after a crash reuses a finished verdict.
- **Pauses.** A step aborted by a pause or stopped by a usage limit goes back to `waiting` with no `retry_at`, and repeats in the same `seq` on Continue. `failed` always fails the attempt.

**Restarts** (R23). An interrupted step repeats in the same `seq` row, `restarts` goes up, and the build stays *Building*. When `restarts` reaches 2, the build pauses with `interrupted`. Continue sets it to 1, allowing one more try. It resets to 0 when the step finishes.

**Brief outages** (R22). After an `unavailable` failure, the step becomes `waiting` with `retry_at`, and `outage_since` is set if empty. It retries at 0:15, 0:45, 1:45, 3:45, 7:45 and 10:00 after `outage_since`, a schedule `machine.ts` owns, using the injected `clock` and `sleep`.
- Each retry adds a log line: † "ChatGPT is busy. Retrying…"
- If the 10:00 retry fails, the build pauses with `unavailable`.
- Cancel, disconnect and account switches clear the wait. A step that succeeds clears `outage_since`.
- A restart starts a new window (`outage_since` set to now), and isn't counted as an interruption.

**Continue** (spec F11). The build goes back to `building` and the loop wakes. Continue clears `outage_since` and `retry_at`. For `account_changed`, the build's account fields are first set to the active account.

**Cancel.**
1. Mark the build cancelling in the runner, synchronously, so the loop starts no new step.
2. Abort the step and wait for it to settle.
3. Delete the build's rows in one transaction, emit `status` with `cancelled`, remove the work directory, and clear the mark.

It is refused once the build has a `publish` step, in any status (R30).

### 6.5 Publishing in the app

Each Publish attempt is one `publish` step, and its gate runs inside it, with the verdict stored on that step. The build is publishing from its first `publish` step on:
1. If `PLATO_BUILT_DIR/courses/<courseId>/` already exists, skip to step 4. Otherwise remove any leftover `PLATO_BUILT_DIR/.staging/courses/<courseId>/`, then copy the draft there with its `_audit/`.
2. Run the Publish gate (§5.2) on the staged copy (`?root=staging:<buildId>`, §5.7). On failure, retry from step 1 up to `MAX_ATTEMPTS`, then end *Not built* (kind `gate`, category `publish`).
3. Rename it to `PLATO_BUILT_DIR/courses/<courseId>/`, then `fsync` the directory.
4. Append `{ id, requestId, publishedAt }` to `courses` in `PLATO_BUILT_DIR/published.json` (a temp file, then rename), unless an entry with that `requestId` exists.
5. Clear the content memo, set the build `done`, emit the event, and delete the work directory and the build's `build_item` rows.

A built course is never changed afterwards. A *Not built* build also deletes its work directory and items, keeping its steps. When a newer build of the request ends, older ended builds' rows are deleted, except one a running start-over may return to (R27).

### 6.6 Live updates and notices

**Event bus.** The runner and `lib/chatgpt` emit four kinds of event:
- `status`: `{ buildId, status, pauseReason?, at }`, with `status: 'cancelled'` on cancel;
- `step`: `{ buildId, seq, stage, attempt, task, kind, tool?, status, retrying, pass?, result?, log, doing, at }`, where `pass` and `result` (the stage's result text) are set on gate steps;
- `progress`: `{ buildId, at }`, at most every 10 s during a stream;
- `connection`: `{ status, at }`, on every change of ChatGPT status.

**`/api/builds/events`.**
- It calls `isLearner()` (cookie or bearer) and returns 401 with `Cache-Control: no-store` otherwise.
- It sends `retry: 3000` and a 1 KB padding comment first, then a `: ping` every 25 s.

**`<BuildWatcher>`** is a client component in the shell layout only, never in the player (spec F11: "Never in the player"). It holds the page's single EventSource and shares it through context.
- **Reconnecting.** On `error` with `readyState === CLOSED` (any non-200, including 401 or a 502 during a deploy), it closes the stream, calls `router.refresh()` (which reaches `/unlock` if the cookie is gone), and opens a new one after 5 s, 15 s, then every 30 s. On every `open`, the first included, it calls `router.refresh()` and claims news. It closes the stream while the page is hidden, and reopens it, with a refresh, when visible.
- **Server-rendered parts.** On every `status` and `connection` event, it claims news (below), then calls `router.refresh()` once. That re-renders the sidebar line, the rows, and the build page's header, alert and actions.
- **Claiming news.** On mount, and on each event above, it calls `claimBuildNews({ onToday, mount })`. `mount` is true only for the first shell mount in a document load (a flag on `window`), so leaving the player toasts (WF-C2.1). The action atomically clears `unseen` (`UPDATE … WHERE unseen RETURNING …`) and returns `{ id, title, status, courseId }` for each build it cleared, so two tabs never show the same news.
- **The banner** (WF-C3, "Built while you were away") is set only by the claim made on mount on Today, for a done build, followed by `router.refresh()`. It shows one build, the latest; setting it clears any other build's `banner`, and any others toast. It stays until × or its **Open course**, which calls `dismissBuiltBanner` and then navigates.
- **Toasts** (WF-C2) show for every other claimed build, except on that build's own page, which announces instead. The watcher dismisses its own toasts on unmount, so none stays visible in the player.
- **`unseen` is set** on every move to `paused`, `done` and `not_built`.

**Build page.**
- The context keeps the last 200 `step` events per build. An event replaces the step with its `seq`. The page applies buffered events with `seq` ≥ the highest it rendered and `at` after its `serverNow`. New server props replace the client's steps, then newer buffered events apply again.
- Stage statuses come from `machine.ts`'s function of `{ buildStatus, pauseReason, steps }`, each step without its log. The page passes every step row. `machine.ts` imports nothing Node-only.
- A missing build is `notFound()`. On `cancelled` for its build, the page goes to Today.
- `<RelativeTime>` first renders the server's string, then ticks every 10 s from an offset of `serverNow − Date.now()` taken at hydration: "n sec" under a minute, "n min" under an hour, then "h hr m min". It re-renders "Last activity *n* ago", which a `progress` event moves forward with no refresh, and the run time, which ticks only while a step is `running`. Both use `machine.ts`'s derivations (§6.1), shared by server and client. It is display only, and not a live region.

**Screen readers.** `BuildAnnouncer`, a polite live region, is the build page's only announcer (WF-G): † "{Stage}, {status}", adding "try {n} of 3" while *Fixing*; † "Build {status}" with the pause line. The Alert renders with no live role. Elsewhere, the toast is the announcement.

---

## 7. The operator (spec §10)

- **Login.** `npm run chatgpt:login` registers the operator's own account, with a loopback listener on `127.0.0.1:1455/auth/callback` that closes after one callback or 10 minutes. It writes to `~/.config/plato/chatgpt/` (mode `0700`), separate from the app's (spec §10).
- **Routes.** The claim, release and import routes work like v1's export route: bearer passcode only, never a cookie; open when the gate is off (dev); `Cache-Control: no-store`; bodies never logged. They require `Content-Type: application/json` and refuse any request with an `Origin` header, so no web page can call them. A cross-site claim would also need the request's UUID.
- **Export.** `npm run requests:export` keeps its GET route, and now skips requests that are claimed or whose latest build is `queued`, `building` or `paused`.
- **Build.** `npm run build-course -- <requestId>`:
  1. Claims the request: `POST /api/pipeline/requests/<id>/claim` returns `{ id, text }` for a *Not started* request, or one already claimed, so a re-run resumes. Anything else gets 409. A claimed request can't be built in the app (spec §10).
  2. Runs `lib/builder` with `.pipeline/<requestId>/build.db`, reading the models list on each run, and prints the stages and log (WF-E1).
     - It retries outages on `machine.ts`'s schedule.
     - On any pause reason, it prints the reason, records it in `build.db` and exits with status 3. Re-running it acts as Continue.
  3. On a passing Check, copies the draft to `content/courses/<id>/` and prints the `course:publish <id>` command. On *Not built*, it prints `course:not-built <requestId> "<reason>"`. The rest is v1 §11.5.
- **Release.** `npm run requests:release -- <requestId>` sends `DELETE` to the claim route, clearing a claim the operator abandons.
- **One at a time.** `build-course`, `chatgpt:smoke` and `chatgpt:login` hold an `O_EXCL` lock file (with the pid; a dead pid's lock is taken over) in the operator's credential directory. A second run exits with † "Another build-course or chatgpt command is running."
- **Smoke test.** `npm run chatgpt:smoke` lists models and streams "Reply with OK" with the operator's login and the production tool shape. Run it on demand to catch API drift.
- **Import** (fallback, R20). `npm run chatgpt:import <file>` POSTs a registration file, copied from a laptop, to `POST /api/chatgpt/import`, over `https` unless the host is loopback. A learner makes the file with `chatgpt:login` on their laptop, which keeps its own `host.json` beside its files.
  - The route requires every field of OpenAI's credential record (§4.1). It checks that `issuer` is OpenAI's, that `client_id` matches §4.3's form, the ID token's signature, `iss` and `aud` (not `exp`), and that `scopes` includes `chatgpt.tokens.use.direct`. `subject`, `workspace` and `email` are taken from the ID token, not the file. Before writing, the route refreshes once; the new ID token must validate and carry the same `sub`. Anything else gets a 400.
  - On success, under the registration's lock and keeping the server's own host id, it writes the file and `chatgpt_account` row (`imported` set) and sets it active (callback step 6; a different account is handled as `switch`), reads `/v1/models` (step 7), emits `connection` and returns `{ ok: true }`. A file with no `redirect_uri` gets `http://127.0.0.1:1455/auth/callback`.
  - After a 2xx, the script deletes the source file and says so: refreshing the laptop copy later would invalidate the server's.
- **Pipeline doc.** `docs/v1/course-pipeline.md` becomes `docs/v1.1/course-pipeline.md`.
  - The doc links to the prompts (§5.2).
  - The course-creation skill is retired.

---

## 8. Application changes

### 8.1 Routes (additions)

```
app/(shell)/settings/page.tsx            /settings              WF-A1 to WF-A3, WF-F3
app/(shell)/builds/[buildId]/page.tsx    /builds/<id>           WF-D1 to WF-D4, WF-F2
app/auth/start/route.ts                  starts a sign-in (§4.3)
app/auth/callback/route.ts               OAuth callback, loopback mode (§4.3)
app/api/builds/events/route.ts           SSE (§6.6)
app/api/pipeline/requests/[id]/claim/route.ts   operator claim (POST) and release (DELETE) (§7)
app/api/chatgpt/import/route.ts          registration import (§7)
app/dev/preview/[courseId]/page.tsx      changed: takes ?root= (§5.7)
```

`app/gate.test.ts` also scans every `route.ts`: each must call `isLearner()`, `requireLearner()` or the bearer check, or be listed with a reason. The list gains `auth/callback/route.ts` and `api/test/clock/route.ts` (test hooks only), and `(shell)/layout.tsx` moves from it to gated, since it now reads build state.

### 8.2 Server Actions (additions)

| Action | Effect |
|---|---|
| `createRequest`, `buildRequest`, `continueBuild`, `startOver`, `cancelBuild` | §6.3 |
| `finishConnect(url)`, `disconnect()`, `checkEligibility()`, `dismissFirstUse()` | §4.3 |
| `claimBuildNews({ onToday, mount })`, `dismissBuiltBanner(buildId)` | §6.6 |

### 8.3 Screens

- **Settings** (WF-A1 to WF-A3, WF-F3).
  - **The ChatGPT row.** An `Item` with the logo, the account's email (and workspace, when known), the status dot with its word, and a `DropdownMenu` named "ChatGPT actions", built from `menuItems(status)`.
  - **Status line** under the account: *Plan usage off*: † "Plato can't use your plan until you allow it." *Needs reconnecting*: † "Plato lost access to your ChatGPT account." *Not eligible*: † "ChatGPT doesn't allow this account's plan to be used here."
  - **Menu items.** Enabled items that open ChatGPT are `Menu.LinkItem` with `closeOnClick`, through a new `DropdownMenuLinkItem` wrapper, with `sr-only` text "Opens ChatGPT". **Manage usage** links to `https://chatgpt.com/settings/usage` in a new tab, with the same text. Unavailable items are `DropdownMenuItem disabled`, which stays focusable with `aria-disabled`.
  - **Disconnect** confirms first in an `AlertDialog` (WF-A3: "Keep connected" / "Disconnect").
  - **In *Not connected***, the row shows OpenAI's plan offer; what connecting shares ("your email and profile, and plan usage, never your conversations", spec F10); and OpenAI's branded **Continue with ChatGPT** button, never greyed or restyled (R33).
  - **On phone**, the menu is a bottom `Sheet` whose title carries the status word: a list of `<a>` and `<button>` rows (44 px), an unavailable item being `<button aria-disabled="true">` with no handler. Both render, and CSS at `md` chooses one, as `session-length-menu.tsx` does.
- **OpenAI elements** live in `components/plato/chatgpt/`: `ContinueWithChatGPT`, `UsingChatGPTPlan` (the indicator, whose **Manage usage** links as above), `UsageLimitDialog` and `FirstUseDialog`. Labels are constants, and a test checks them against spec F10.
- **Usage indicator** (spec F12 rule 2), whenever *Connected*: on the request form, beside the Requests section heading (outside its `<h2>`), Settings, and the build page header.
- **Request** (WF-B1 to WF-B3). v1's form. The button is **Build course** in every status, and outcomes follow §6.3.
- **Today and Library** (WF-C1 to WF-C3). Both sections sit where v1's *Requested* section was, and `RequestTile` renders both sections' rows:
  - **Builds**: requests that are *Building*, in queue order with the head first.
  - **Requests**, newest first: *Not started* rows, with ⋯ **Build course**; and *Not built* rows with their reason.
  - A row with a build links to `/builds/<id>`. A row without one is a plain tile carrying ⋯, so no control nests in a link. The badge shows *Not started*, *Queued*, *Building*, *Paused* or *Not built*.
- **Sidebar line** (WF-C1, WF-C2). Shown while a build is `queued`, `building` or `paused`: the head build's status ("Course building", "Course paused", † "Course queued"), linking to it. The Settings link sits at the foot of the sidebar, with `aria-current`. On phone, the header gets a ⚙ with the line under it (WF-F1).
- **Phone headers** (WF-F2, WF-F3). The build and Settings pages render their own back header, and the shell's `PhoneHeader` and `PhoneTabs` hide themselves on `/builds/*` and `/settings`. "‹" goes to Today.
- **Build page** (WF-D1 to WF-D4).
  - **Header:** title, status, run time, the indicator, and ⋯ with *Cancel build*. Once the build has a `publish` step, *Cancel build* keeps its label, is `aria-disabled` and is described by † "Publishing…".
  - **Alert**, by status and pause reason:

    | Status or reason | Alert |
    |---|---|
    | *Queued* | WF-D3 "Queued" |
    | *Done* | WF-D4 "is ready", with Open course |
    | *Not built*, kind `gate` | WF-D4 "Couldn't build this course", with the reason and Start over |
    | *Not built*, kind `decision` | WF-D4 "Not built", with the reason |
    | `usage_limit` | WF-D2 |
    | `connection`, `not_eligible` | WF-D3 "Fix your ChatGPT connection" |
    | `account_changed`, `unavailable`, `interrupted` | WF-D3 "Paused until you continue", with its line. `account_changed` names the build's `email` and the active one. |
    | `refused` | † "ChatGPT refused a request. Continue to try again." |

  - **Stages:** an ordered list. Each passed stage is a `Collapsible` with its result and its log lines; the running, paused or failed stage is open. A stage's open state is set when its status changes; the learner's toggle holds until then.
  - **Long logs:** each stage renders its last 200 lines. † "Show earlier" links to `?log=<stage>`, which renders that stage in full.
  - **Confirmations:** Cancel and Start over confirm first (WF-D4.1).
- **New shadcn components:** `item`, `alert`, `alert-dialog`, `collapsible`. T26 checks that each exists for base-nova; any that doesn't is built on its Base UI primitive.
- **New text** (†), each a constant: the sentences above; the paste-field line and `finishConnect`'s errors; the callback pages; the toasts in §6.3 and §4.3; the log lines in §4.4 and §6.4; the live-region strings; the names of the ⋯ buttons; the local-only line in §14; the run-time and sidebar wording above; the toast for a *Not built* `decision`; and one not-built sentence per category in `reasons.ts`, such as `claims`: "Some claims still didn't match their sources after 3 tries" (WF-D4).

### 8.4 Client components (additions to v1 §8.2)

`BuildWatcher` and its context, `RelativeTime`, `BuildLog`, `BuildAnnouncer`, the Settings row menu and sheet, `DropdownMenuLinkItem`, the paste form, the Disconnect confirm, `UsageLimitDialog`, `FirstUseDialog`, the connection-problem dialog, and the ⋯ menu on request rows.

---

## 9. Content changes

- **Two roots.** `lib/content/load.ts` reads `PLATO_CONTENT_DIR` (the image) and `PLATO_BUILT_DIR` (the volume). `listCourses` lists the image root's courses first; `getCourse` looks there first.
  - A missing `published.json` in the built root reads as empty.
  - A built-root course that fails to load is logged once and left out, and its request shows *Not built* with † "This course no longer loads."
  - `not-built.json` exists only in the image root.
- **Memo.** `memo` today caches any root in production. It changes to cache only when the root is the image or built root, so each fix attempt's check sees the current files. After an in-app publish, `clearMemo()` runs; the memo is on `globalThis`, so the clear reaches every module instance.
- **Schema** is unchanged (`schemaVersion: 1`).

---

## 10. Testing

| Layer | Tool | What |
|---|---|---|
| Pure | Vitest, table-driven | `status.ts`: every flag combination, including a missing file, and the menu matrix. `machine.ts`: stage order, attempts and *Fixing*, `MAX_ATTEMPTS`, the next attempt per stage, every loop-rule row, not-build kinds, every pause reason and its exit, restart repeat and the second-restart pause, the backoff schedule, progress never moving back. `lib/engine/status.ts`: request status for every §6.2 row. |
| Connection | Vitest, against the fake auth server | Authorize params per `kind`; `connectMode` from `Host`; state expiry and single use; deleting pending rows on start and disconnect. `access_denied` connects nothing; a 5xx exchange keeps the row; a callback on a non-loopback host or for a `paste` row does nothing; a missing or malformed `client_id`; `invalid_client` on reconnect removing the registration; `invalid_grant` keeping the issued `client_id` for the next start. `nonce`, `aud` and `subject` checks. Missing scope → *Plan usage off*. Each refresh error, `earliest_refresh_at`, refresh-on-401, two refreshes at once taking one lock, revoke retries, file mode and atomic writes. Switch revokes the old registration. Model choice (R24) and re-choice. Check eligibility clearing *Not eligible*. Import validation. Stdout captured on every exchange, refresh and revoke error path holds no token. |
| Responses | Vitest, against the fake API | Each §4.4 row from each of the three error sources; `response.incomplete`; idle timeout; output from `output_item.done`; reasoning replay; the namespaced tool shape and the field allowlist on every request; the request text is the only learner data ever sent (spec F12 rule 5) |
| Builder | Vitest, with the scripted model | A full build of the main fixture course. A gate fails, is fixed, then passes. Three failures → *Not built* with the category's sentence. A claim not supported → fix → the right v1 verdict; a quote not found. Blind-solve rule. Kill and resume at every step, with no duplicate items. The sandbox: path escape, writes under `courses/` (including case and Unicode variants), symlinks, blocked addresses (IP literals, IPv4-mapped, NAT64, DNS answers with a private or mixed set of addresses, a redirect to each), a parse that times out. `validate` returning only the task's own findings. A hostile-content fixture (raw HTML, `javascript:` and relative links, SVG script, KaTeX `\href`) that `course:validate` refuses and `render.ts` neutralizes. Refusal at the context budget, and the source cap. A model change dropping the running task's items. Log lines never contain tokens, emails or account ids. |
| Runner and DAL | Vitest, on SQLite, with an injected clock | Queue order, the head, and a paused head blocking; exact backoff times; a restart while waiting; cancel during a step, racing the next step, and after a publish step; double submit and double continue; publish idempotency at each crash point; an unexpected error pausing `interrupted`; recovery of a different `builder_version`; Continue after an `unavailable` pause starting a fresh window; the operator's lock file; orphan sweeps of directories and registrations; claims, re-claims and 409; account fields set on first start, a same-account reconnect resuming, a same-account switch repeating the step; `claimBuildNews` across two callers; `previewAccess`'s table |
| Client | Vitest, with a fake `EventSource` | `BuildWatcher`: the closed path (refresh, then reopen), a refresh on reconnect, replay from the buffer, banner versus toast, no toast on the build's own page, toasts dismissed on unmount. `RelativeTime`'s formats and offset. An update to a rendered `seq` replaces it; a refresh, then replay; the announcer's strings; log times in the client's zone. |
| End to end | Playwright, against the fake OpenAI (§10.1) | (8) connect → request → build → *Ready*; close the page before *Done*, reopen Today: the banner once, gone after ×. (9) usage limit → pause → continue, and the limit dialog from Build course and Start over. (10) server killed mid-step → resumes with `restarts = 1`. (11) cancel and start over; the queued toast; Show earlier renders the full stage. (12) disconnect pauses, reconnect resumes. (13) paste-back connect on `plato.localhost` (the helper unlocks there first), focus on the ChatGPT heading on return, greyed items `aria-disabled` and focusable, ⋯ named "ChatGPT actions", the phone sheet's title. (14) no build news in the player, shown on leaving. (15) not *Connected* → WF-B2. (16) switch account → `account_changed` → continue. (17) a claimed request can't be built. (18) cancel at ChatGPT, then check eligibility. (19) first-use notice once, and the *Not connected* row's text. (20) the usage indicator at every entry point. (21) build page announcements, checked through the live region's text. |
| Accessibility | axe spec | Each screen task adds its rows (v1 §15 rule): WF-A to WF-D, and WF-F |
| Evaluation | `npm run builder:eval`, manual, outside CI, with a real account | Each judge gives the same verdict in at least 9 of 10 runs on a good and a bad fixture; claim quotes found for at least 90% of claims on the sources of 2–3 real courses; blind solve matches the key on every fixture exercise; at most 1 of 5 builds of different fixture requests ends *Not built*. Claim verdicts match a labelled fixture in at least 9 of 10 runs; blind solve flags a seeded two-defensible exercise; the review finds a seeded inconsistency. Rerun whenever `builder_version` or `MODEL_PREFERENCE` changes, and when `chatgpt:smoke` reports a different chosen model. |
| Real API | `chatgpt:smoke` on demand; T33 | One real build in the app and one with `build-course` before release. The operator's login stays separate from the app's. |

### 10.1 Test setup (additions)

- **Fake OpenAI.** One Node process, started as a Playwright `webServer`, that outlives Plato restarts.
  - **Endpoints:** authorize (with an auto-approve page), token, JWKS, discovery, revoke, `/v1/models` and SSE `/v1/responses`.
  - **Control:** a `/control` endpoint scripts each journey: a usage limit at step N, before or during a stream; a missing scope; a different `subject`; or a held-open response.
  - **Fixtures:** the spike's real transcripts fix the wire shape (events, error bodies). The script fixes the content.
- **Scripted model.** With test hooks on, Plato sends `x-plato-script-key: <task id>/<step>` on each request, and the fake answers from the script by that key. A repeated step gets the same response. The same script serves Vitest and e2e.
- **Test-hook variables.** The server and every CLI script refuse to start if one is set without `PLATO_TEST_HOOKS=1`. The Dockerfile sets `PLATO_IMAGE=1`, and the server refuses to start with both it and `PLATO_TEST_HOOKS=1`. CI checks both refusals. With test hooks on, OpenAI calls go only to `PLATO_OPENAI_URL` and `PLATO_OPENAI_AUTH_URL`, failing as `unavailable` when they are unset, and the script header is sent only to them.
  - `PLATO_OPENAI_URL` and `PLATO_OPENAI_AUTH_URL` set every OpenAI URL, including issuer, JWKS and revocation.
  - `PLATO_FETCH_ALLOW` matches `^127\.0\.0\.1:\d+(,127\.0\.0\.1:\d+)*$`, and is let through `fetch_url`'s address check for the fixture source server.
  - `PLATO_BACKOFF_SCALE`, a number in (0, 1], multiplies every backoff wait.
  - `PLATO_DISPLAY_CHECK=pass` stubs the display check, for every journey but 8.
- **Isolation.** v1.1 journeys each spawn their own standalone server, with its own DB and directories, through a helper that can kill and restart it (built in T24). Journey 10 kills while the fake holds a response open.
- **v1 tests to update:**

  | Test | What changes | Task |
  |---|---|---|
  | `lib/engine/status.test.ts`, `lib/engine/today.test.ts`, `lib/dal/views.test.ts` | `requested` becomes `not_started`; builds in views | T25 |
  | `app/gate.test.ts` | scans `route.ts`; the shell layout is gated (§8.1) | T26 |
  | shell and sidebar specs, `components/plato/shell.test.tsx` | the Settings item, the sidebar line | T26, T30 |
  | journey 1, `e2e/today.spec.ts`, `e2e/library.spec.ts` | the "Requested" sections; the WF-B2 dialog when not connected | T30 |
  | `pipeline-export.spec.ts` | the claim and its exclusion | T32 |
  | display-check script | takes a running server, imports `playwright-core` | T31a |
  | CI smoke check | gains a 404 for `root=build:<random uuid>` with the bearer; the existing 404 stays | T31a |

---

## 11. Deployment

| Variable | Default | Purpose |
|---|---|---|
| `PLATO_CHATGPT_DIR` | `<db dir>/chatgpt` | Credential files (§4.1) |
| `PLATO_BUILT_DIR` | `<db dir>/built` | In-app published courses |
| `PLATO_BUILDS_DIR` | `<db dir>/builds` | Work directories |
| Test-hook variables | unset | §10.1 |

- **Image.**
  - The build stage runs `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright npx playwright-core install --only-shell chromium`, using the lockfile's version.
  - The runner stage copies `/ms-playwright`, readable by `node`, and sets the same `PLAYWRIGHT_BROWSERS_PATH`. As root, it copies `node_modules/playwright-core` from the deps stage to a temporary path, runs `node <path>/cli.js install-deps chromium`, and removes the copy.
  - It copies the new backup code.
  - `NODE_OPTIONS=--max-old-space-size=512` keeps Node from crowding Chromium.
- **Fly VM.** `fly.toml` goes from 512 MB to 1 GB. The spike peaked at 417 MB on the 4-lesson fixture with Next and Chromium, about 500 MB estimated for 12 lessons (spikes §2). T31a re-measures on amd64 in a long-lived server, and passes only if `/unlock` stays under Fly's 5 s health-check timeout during a 12-lesson check; otherwise the VM moves to `shared-cpu-2x`. T34 records the monthly cost change.
- **Ignore files.** `chatgpt/`, `built/` and `builds/` are added to `.gitignore` and `.dockerignore`, since in dev they sit beside `plato.db` in the repo.
- **Start-up checks** add:
  - each directory is writable, and none contains another or the content root;
  - `PLATO_CHATGPT_DIR` is created with mode `0700`, and the server refuses to start if it is group- or world-readable;
  - `host.json` parses;
  - no test-hook variable is set without test hooks (§10.1).
- **Backups.**
  - `db:backup` writes a directory `plato-<ts>/` holding `plato.db` and `built/`. It runs `VACUUM INTO` first, then reads `published.json` and copies only the folders it lists. Credentials are never copied.
  - `db:restore` stages `<db>.restore` and `built.restore/`. At start, while `<db>.restore` is valid (v1's age rule): swap `built.restore/` in if present (the old copy to `built.pre-restore-<ts>/`), then the DB as v1. The staged DB is removed last, so a restart repeats both. Builds that hadn't finished are deleted, since their work directories don't match.
  - Restoring onto a live volume can leave another registration's file; recovery revokes and deletes it, and the learner reconnects.
  - If the active registration's file is missing, the status is *Not connected* and the learner connects again.
  - Fly's daily volume snapshots do include credential files. Restoring one may bring back a rotated refresh token, which ends *Needs reconnecting*.
- **Reverse proxies** must forward the original `Host`, which `connectMode` reads (§4.3); Fly's does.
- **Switching it off.** Disconnect stops all model use, and builds pause for `connection`. Removing Plato in ChatGPT settings does the same from outside.
- **Runbook.**
  - A build that stays stuck: cancel it, or, while it publishes, restart Plato (the publish step repeats).
  - *Needs reconnecting* that returns after reconnecting: Disconnect, remove Plato in ChatGPT settings, then connect.
  - A credential file may have leaked: remove Plato in ChatGPT settings, which revokes it, then Disconnect.
  - Volume full: builds pause `interrupted`; `fly volumes extend`, then Continue.
- **Logging** (stdout).
  - Every line from `lib/builds` and `lib/chatgpt` carries `buildId` and `seq` when it has them, so one build can be traced end to end.
  - Logged: each pause and its reason; each recovery action; publish and display-check failures, with the failing step; terminal refresh errors (the code); code-exchange and callback failures (kind and code); a failed revoke; import results; `fetch_url` refusals (reason, host) and parse timeouts; every OpenAI request (§4.4).
  - Never logged: tokens, request bodies, emails, the `/auth/start` redirect.
- **Rollback to v1.** v1 can't see courses in `PLATO_BUILT_DIR`, so progress on them is orphaned until v1.1 returns, and requests with builds show as *Requested*. The new tables are ignored.
- **SSE through Fly.** T29 runs a stream with heartbeats through Fly's proxy for 10 minutes.

---

## 12. Spec resolutions

| # | Question | Resolution | Basis |
|---|---|---|---|
| R20 | Spec §11 risk 1: connecting a Plato on a server | Paste mode (§4.3): the server exchanges the code itself, using its own host id. `chatgpt:import` is the fallback. Recorded in spec F10 and §11. Still needs a test from a second machine (T23a) and OpenAI's yes (T23b). | OpenAI's [self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) page; loopback-only redirect URIs |
| R21 | Spec §11 risk 2: builds while you're away | Builds run in the server process, so no browser is needed. Locally, they run while `npm start` runs. | D13 |
| R22 | How long is a brief outage? | Up to 10 minutes, at the times in §6.4 | OpenAI's errors page treats `usage_unavailable` as transient. 10 minutes lets "Last activity" show a stall before the pause. |
| R23 | Which steps can safely be repeated? | All of them, by the commit rule in §6.4. The "can't safely be repeated" pause is used when one step is interrupted twice. | Spec F11, principle 11 |
| R24 | How does Plato choose a model? | `MODEL_PREFERENCE`, then the first listed (§4.4) | Spec F10 "Model" |
| R25 | When does a stall show? | "Last activity" always shows and ticks on the client. The cause shows while a step waits to retry. A silent stream fails as an outage (§4.4). | Spec F11, WF-D3.1 |
| R26 | A request built in both places | Can't happen: `build-course` claims the request first, the claim refuses a request with an active app build, and the export skips both. Spec §10's "exported" request is, in practice, a claimed one. | Spec §10 |
| R27 | What does cancelling a start-over return to? | The earlier build's *Not built*, whose rows are kept | Spec §4 "Course request" |
| R28 | ChatGPT refuses a request for a reason that isn't usage, eligibility or access | Pause with `refused`, shown under spec F11's last row; the log names the problem. Continue tries again. | Spec F11's last pause row |
| R29 | Where do not-built requests show? | In Requests, with their reason, as in WF-C1. They open the build page when there is a build. | WF-C1.1 |
| R30 | Cancel while a build publishes | Unavailable once a publish step exists (§6.4). The build ends *Done* moments later. | Spec F11 offers Cancel while *Building*. Publishing is the one step whose effects can't be discarded. |
| R31 | WF-B3's "Couldn't reach ChatGPT" toast | Unused: starting a build calls no OpenAI endpoint, and failures pause the build instead. Fail soft applies to the connection actions (§6.3). | Spec F12 rule 4 |
| R32 | Spec §10: every check passes on the course exactly as published | The Publish gate re-runs Scope's code checks, `validate --publish` and the display check on the staged copy. The judges and Check's model checks aren't re-run: the staged copy is byte-identical to what they checked. | Spec §10 |
| R33 | The *Not connected* row | Adds what connecting shares and OpenAI's branded button, which WF-A2 lacks | Spec F10 |
| R34 | The usage-limit dialog's "View build" | Kept. It opens the build page, whose only actions are continue and cancel, so spec F12 rule 3 holds. | WF-B3, spec F12 rule 3 |
| R35 | Switching to the same account | Deviation: the build doesn't pause. The running step repeats on the new registration (§6.4 loop step 4). | Spec F10 pauses a running build on any switch; with the same account nothing changes for the learner. |
| R37 | Principle 11 after a `builder_version` or model change | Deviation: the running task restarts, not just its step | Items from another prompt or model can't be replayed |
| R36 | Start over for a request the operator marked *Not built* | Deviation: not offered in the app, since there is no build to start over. The operator rebuilds it from the command line, after removing it from `not-built.json`. | Spec F11 Start over; v1 §11.5 |

---

## 13. Not building in v1.1

v1 §14 holds, except for these, which v1.1 needs:

| v1 §14 item | v1.1 exception |
|---|---|
| OAuth | ChatGPT's, for plan usage only. The passcode still gates Plato. |
| Queues; more than one process | One in-process build queue. Still one process. |
| Stored derived state | The runner's own state (`build.status`, `pause_reason`). Stage statuses, run time and activity are derived (§6.1). |
| Route Handlers beyond the pipeline | `/auth/start`, `/auth/callback`, `/api/builds/events`, the claim and import routes |
| In-app pipeline triggers; notifications | In-app builds (spec F11), with toasts inside Plato only |
| Timers | Server: the runner's backoff and the SSE heartbeat. Client: `RelativeTime` and the stream's reconnect, which save nothing. Saving on a timer is still rejected. |

Reviewers should also reject any of these:
- a second agent runtime or framework;
- a shell or code-execution tool, or a tool that reaches outside `files/`;
- the model writing audit files or `course.yaml`;
- tokens in the DB, the browser, logs or the activity log;
- a script that writes the app's credential files or `chatgpt_account` directly (`chatgpt:import` goes through the server);
- retrying a usage limit on our own, or showing a reset time;
- a model setting, an API key or any billing path;
- learner progress, notes or answers in a model request;
- editing a published course in either root.

---

## 14. Risks

| Risk | Consequence | Likelihood | Mitigation or task |
|---|---|---|---|
| `dynamic_agent_client` is closed to self-hosted open-source apps | v1.1 can't ship | Low: the spike signed in with it | T23b asks OpenAI. A no blocks release; no answer is handled as in the next row. |
| OpenAI treats a self-hosted Plato on a server as "remotely hosted" | Server installs can't use plan usage | Medium | T23b. If so, or with no answer when T33 starts, v1.1 ships local-only, a deviation from spec F10's "On a server" that T33 records: T33 removes paste mode and the import route, and on a non-loopback host the row says † "Connect from Plato on your own computer." |
| Paste-back is refused | Server installs connect only by `chatgpt:import` | Medium | T23a tests it from a second machine; `chatgpt:import` |
| A build takes a large share of a Plus plan's five-hour limit | Learners hit limits often; builds pause | Medium | Fresh task contexts (§5.3); pauses resume cheaply. T33 measures one build on ChatGPT's usage page. |
| Builds end *Not built* after spending usage | Wasted usage and a poor first experience | Medium | `builder:eval` bar of at most 1 in 5 (§10); tune prompts before release |
| Claim quotes aren't found, or sources can't be read | Claims fail; builds end *Not built* | Medium | `sources/` caches text; `builder:eval` bar of 90% (§10) |
| Judges flip | Wasted attempts | Medium | Two judges only; `builder:eval` bar of 9 in 10 (§10) |
| The ID token has no workspace claim | Switching workspaces within one login isn't detected, and a build continues on the other workspace's plan | High: discovery lists none | T23a checks; the README documents it |
| Reconnects pile up Plato entries in ChatGPT settings | Clutter in the learner's ChatGPT settings | Medium | T23b asks OpenAI. Fallback, if OpenAI asks: Disconnect and Switch keep the old file, and connecting the same `subject` reuses it. |
| SSE fails through Fly's proxy | No live updates on Fly | Low | T29. Fallback: the client calls `router.refresh()` every 10 s while a build is in progress. |
| The display check on one shared CPU stalls the health check | Fly stops routing traffic during a check | Medium | T31a's pass bar; `shared-cpu-2x` |
| OpenAI starts rejecting a shape the spike accepted, or changes error codes or SSE events | Every request is refused | Low | Namespaced tools as documented; transcripts in the fake; `chatgpt:smoke` |
| OpenAI's rules for the branded button | A required change to Settings | Low | It appears only in the row, never greyed (§8.3). T23b reads the rules. |

---

## 15. Tasks

Each task is one PR with its tests, and passes CI, except T23a, T23b and T33. Every screen task adds its axe rows and meets WF-G.

| ID | Task | Depends on | Done when |
|---|---|---|---|
| T23a | **Spike leftovers**, in two parts. *Wire* (gates T24): a 3-turn loop with namespaced tools and replay, recording the `function_call` fields; `web_search` beside namespaced tools (else flat tools, D11); reasoning and `web_search_call` replay; real bodies for usage limit, not eligible, a `{detail}` 403, context too long and a bad model; the request-id header; `web_search_tool_type`, `visibility` and `supported_in_api` values; the longest silent gap in a lesson write. *Account* (gates T26 and T33): paste-back from a second machine; `prompt=consent` re-consent; revoke of a valid and an already-revoked token; refresh-token reuse; `earliest_refresh_at`'s type; a workspace claim in the ID token; reconnect after removing Plato in ChatGPT | — | Each recorded in `spikes/README.md` and in this document |
| T23b | **OpenAI's answers**: access for self-hosted apps, servers, paste-back, registrations piling up; the branded-button rules | — | Answers recorded in §14, or their absence when T33 starts |
| T24 | **Connection core and fake OpenAI**: `oauth.ts`, `credentials.ts`, `responses.ts`, `models.ts`, the fake server and its control endpoint, the spike transcripts as fixtures, the per-journey server helper, the test-hook guard | T23a (wire), T25 | The Responses tests, and the Connection tests for exchange, refresh, revoke, locks and files, pass |
| T25 | **Data model**: §6.1 tables and migrations, request status, two content roots, the memo change, reserved ids in `content:check` | — | Migrations apply; the status, loader, memo and `content:check` tests pass; the T25 rows of §10.1 updated |
| T26 | **Settings and connection UI**: `/auth/start`, the callback, paste mode, actions, the import route, OpenAI elements (WF-A, WF-F3), the gate test | T23a (account), T24 | The route-level Connection tests and e2e journeys 13, 18 and 19 pass; the README notes the workspace limit; their §10.1 rows updated |
| T27 | **Builder core**: `machine.ts`, tasks, loop rules, `BuildStore`, file tools, `fetch_url`, the scripted model | T24, T25 | The pure, sandbox and kill-and-resume tests pass |
| T28 | **Stages and checks**: prompts, judges, citations, claims, blind solve, Write, checkpoint and fix tasks, constants, `builder:eval`, with the display check stubbed | T27 | A scripted build of the fixture passes every gate, with the display check stubbed; `builder:eval` runs and reports against its bars |
| T29 | **Runner and publishing**: queue, recovery, backoff, pauses, cancel, §6.5 (Publish gate injected), the bus, the SSE route, the §6.3 actions, `claimBuildNews` and `dismissBuiltBanner` | T27 | The Runner and DAL tests pass, except claims (T32) and `previewAccess` (T31a); SSE and `connectMode`'s `Host` verified through Fly on a temporary app |
| T30 | **Build UI**: request changes, Today, Library, sidebar, build page, SSE client, `BuildWatcher`, dialogs (WF-B to WF-D, WF-F1, WF-F2) | T26, T28, T29 | The Client tests and e2e journeys 9–12, 14–16, 20 and 21 pass, with `PLATO_DISPLAY_CHECK=pass`; their §10.1 rows updated |
| T31a | **In-app display check**: first, the memory and `/unlock` measurement on the fixture courses (needs only T25); then the library change, preview roots, `previewAccess`, the image's headless shell, `fly.toml` and Dockerfile changes, the CI smoke check | T28, T29 | Memory and `/unlock` latency meet §11's bar; with a finished-Check fixture build seeded into the drill volume, Publish passes in the image with test hooks off (`docker-drill.sh`); its §10.1 rows updated |
| T31b | **Display-check journey** | T30, T31a | e2e journey 8 passes |
| T32 | **Operator**: `chatgpt:login`, `build-course`, claim and release, `chatgpt:import`, `chatgpt:smoke`, pipeline doc | T26, T28, T30 | A scripted operator build ends ready for `course:publish`; the claim tests, `chatgpt:smoke` against the fake and journey 17 pass; its §10.1 row updated |
| T34 | **Deployment**: §11 variables, start-up checks, backup and restore of the built root, ignore files, logging, the README's §11 notes | T25, T29, T31a | A restore onto a fresh volume serves built courses and shows *Not connected*; cost change recorded |
| T33 | **Release check**: real builds in the app and from the CLI; usage measured; `MAX_REQUESTS_PER_TASK` and the idle limit tuned | T23a, T23b, T31b, T32, T34 | Both real builds publish; `builder:eval` meets its bars; usage recorded in §14, raised with the spec owner if one 12-lesson build doesn't fit one five-hour window on Plus |

**Critical path:** T23a → T24 → T27 → T28 → T30 → T31b → T33. T25 and T23b start at once. T26 and T29 run beside T28, and T31a beside T30.
