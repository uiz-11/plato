# Plato — Technical Design (v1.1)

*Date: 2026-11-29. Status: draft, revised after engineering reviews and the spikes.*

This document records how v1.1 is built: the decisions that are costly to get wrong or to reverse. It implements the [v1.1 specification](product-specification.md) and [wireframes](wireframes/index.html), as changes to the [v1 technical design](../v1/technical-design.md). Anything not mentioned works as in v1. Details a task can settle while building and testing (exact wording, constants, timeouts, file layouts, per-case tests) belong to that task (§15).

- **Citations.** "Spec F11" is the v1.1 specification; "v1 §7.9" is the v1 design. "WF-D1" is a v1.1 wireframe screen, and "WF-D4.1" note 1 on it. "R20" is a resolution in §12; R17–R19 are unused.
- **Precedence.** As in v1: the spec wins, and this document is fixed.
- **Sources.** OpenAI's contract is [plan usage for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source) and its pages on [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery), [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) and [self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms). Where we depart from its guidance, §4.5 says so. Where its docs and the [spikes](../../spikes/README.md) differ, we follow the spikes.

---

## 1. Summary

v1.1 adds three things to the v1 app, which is still one Node process with one SQLite file:

1. **A ChatGPT connection** (`lib/chatgpt/`). OAuth with PKCE against `auth.openai.com`, one credential file per registration, and a Responses client that maps OpenAI's errors to connection states and build pauses.
2. **A course builder** (`lib/builder/`). Plato's own agent. **Code** runs the six stages, their gates and every check that can be counted. **The model** does bounded **tasks**, each in a fresh, small context.
3. **An in-process build runner** (`lib/builds/`). A queue in SQLite, worked by one loop started at server start. Builds run with no browser open. Progress reaches the browser over one Server-Sent Events stream.

Built courses are published to a second content root on the volume. The operator runs the same builder from the command line.

### 1.1 Goals

- Every requirement in spec F10–F12 and §10, every wireframe screen WF-A1 to WF-F3, and the notes in WF-G.
- A build survives restarts, outages and usage limits, and repeats at most the build step that was running (spec principle 11), except as R37 records.
- No request is larger than half the model's context window; a build's usage is measured in T33.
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

- **Pure modules.** `lib/builder/machine.ts` (stages, attempts, pauses, backoff, derived statuses) and `lib/chatgpt/status.ts` have no I/O and no clock. The build page's client code uses `machine.ts`'s derivations too.
- **CLI-safe.** `lib/builder` and `lib/chatgpt` import nothing from `lib/dal` or `next`, so the operator's CLI can run them. The app passes in its DB handle, clock, fetcher, model client, display check and event sink.
- **Singletons** are created once on `globalThis` (D13). Importing a module never starts anything, so `next build` and Vitest stay clean.
- **`register()`** runs migrations, then build recovery synchronously (§6.4), then starts the loop without awaiting it. In dev, editing builder code needs a restart of `next dev` (spikes §1).
- **No OpenAI SDK.** Its `models.list()` doesn't parse this route's `{ models: [...] }` shape, and every request must pass a field allowlist (§4.4).

**New dependencies**, each pinned by the lockfile:

| Package | Licence | Use |
|---|---|---|
| `jose` | MIT | ID token validation against OpenAI's JWKS |
| `playwright-core` | Apache-2.0 | The in-app display check (D19). Pinned exactly, with `@playwright/test` (dev only) on the same version. |
| `undici` | MIT | `fetch_url`, for its `lookup` hook (§5.4) |
| `ipaddr.js` | MIT | Address range checks for `fetch_url` |
| `linkedom`, `@mozilla/readability`, `unpdf` | ISC, Apache-2.0, MIT | `fetch_url`: HTML and PDF to text. They run in a Worker that Next doesn't trace, so the image must carry them explicitly (T31a). |

---

## 4. ChatGPT connection (spec F10)

### 4.1 Registrations and state

- **Host id.** At first start Plato writes `PLATO_CHATGPT_DIR/host.json` with a permanent `ext_agent_host_id`. An import never overwrites it.
- **Registration file**: `PLATO_CHATGPT_DIR/<client_id>.json`, keyed by the **issued** `client_id`. It holds OpenAI's credential record, plus Plato's `redirect_uri` and `earliest_refresh_at`. It is written atomically with mode `0600`.
- **Locks.** Every write to a registration (callback, refresh, import, Check eligibility, Disconnect) holds that registration's lock from re-reading the file to the write, including any OpenAI call between them. An operation that finds the file gone writes nothing. Every OpenAI call under the lock has a timeout, failing as `unavailable`.
- **`chatgpt_account`** (app DB) holds Plato's state per registration: identity (`subject`, `workspace`, `email`), flags (`needs_reconnect`, `not_eligible`, `web_search_denied`), the chosen model's fields from `/v1/models`, and `imported`. Writing the row on connect or import resets its flags.
- **The active registration** is `settings.chatgpt_client_id` (null when *Not connected*).
- **Account identity** is `(subject, workspace)`. While `workspace` is null, two workspaces of one login count as one account (§14).
- **Requests** use the registration active when their step starts.
- **Secrets.** Tokens never reach the browser, logs, URLs or the activity log. The only values that leave in URLs are `state`, `code`, `client_id` and, to `auth.openai.com` only, `id_token_hint`, `login_hint` and `ext_agent_host_id`.

### 4.2 Status (`lib/chatgpt/status.ts`, pure)

First match, from the active registration:

| Status | Condition |
|---|---|
| *Not connected* | no active registration, or its file is missing |
| *Needs reconnecting* | `needs_reconnect` |
| *Plan usage off* | the granted scopes lack `chatgpt.tokens.use.direct` |
| *Not eligible* | `not_eligible` |
| *Connected* | otherwise |

Tokens are never cleared to show a status. `menuItems(status)` returns WF-A2's seven items, each enabled or not; the matrix is tested.

### 4.3 Flows

**Start.** Every flow is a plain `<a href="/auth/start?kind=<kind>">`, a GET so a new tab opens within the click. It requires the learner, replaces any pending sign-in with a new `chatgpt_auth` row (`state`, `nonce`, PKCE verifier, `kind`, mode, expiry), and redirects to OpenAI's authorize URL. A cross-site link can only restart a sign-in: nothing connects without the learner approving at OpenAI.

**Authorize**, by kind (spec F10):

| `kind` | `client_id` | Extra |
|---|---|---|
| `connect`, `switch` | `dynamic_agent_client`, or one kept after `invalid_grant` | `agent_name_hint=Plato` |
| `reconnect` | the active registration's | `id_token_hint`, `login_hint` |
| `allow` | the active registration's | as `reconnect`, plus `prompt=consent`. `force_reconsent=true` only once OpenAI confirms it for Plato; if T23a finds `prompt=consent` ignored before then, it is a blocker for T23b. |

**Modes.** One function, `connectMode(host)`, decides the mode. The redirect path is always `/auth/callback`.
- **Loopback**, when the `Host` is `localhost` or `127.0.0.1`: the redirect URI is `http://127.0.0.1:<the browser's port>/auth/callback`, and the callback route finishes the sign-in.
- **Paste**, any other host: the redirect URI is `http://127.0.0.1:1455/auth/callback`; the link opens a new tab, the browser lands on an error page, and the learner pastes its address into Settings, where `finishConnect(url)` finishes the sign-in. Settings shows the paste field while an unexpired paste-mode sign-in is pending.
- Each path acts only on rows of its own mode; anything else is treated as expired.

**Finishing a sign-in** (callback route or `finishConnect`). The `state` row is claimed atomically, so a second submit or tab finds nothing to claim.
1. Missing or expired row, or `error` from OpenAI: nothing connects (`access_denied`: spec F10 "If you cancel, nothing is connected").
2. A new registration needs an issued `client_id` of OpenAI's form; `dynamic_agent_client` is never stored. A reconnect or allow must return the same `client_id` and `subject`.
3. Exchange the code. A network or 5xx failure keeps the row so the learner can retry (spec F12 rule 4). `invalid_client` on reconnect or allow means Plato was removed in ChatGPT: the registration is deleted, and connecting the same account later resumes its builds. `invalid_grant` on a new registration keeps the issued `client_id` for the next start (OpenAI: retry with that client ID).
4. Validate the ID token (`iss`, `aud`, `exp`, `nonce`).
5. Write the registration file, then in one transaction the `chatgpt_account` row and the active registration.
6. Read `/v1/models` (§4.4); an `unavailable` read connects anyway.
7. Emit `connection` and return to Settings. If another registration was active, revoke and delete it only after the runner has aborted any step using it (§6.4 loop step 4).

**Refresh.** Before a request whose access token is about to expire (never before `earliest_refresh_at`), and once after a 401. Success replaces the tokens and scopes in one atomic write under the lock. OpenAI's terminal refresh errors set `needs_reconnect`. Network and 5xx failures change nothing (spec F10). If the old refresh token was already spent (a crash before the write, or a lost response), its reuse ends *Needs reconnecting*; accepted.

**Disconnect.** Clear the active registration and pending sign-ins, and emit `connection`, so the runner aborts and pauses at once (§6.4 loop step 4). Then, under the lock, revoke the refresh token with bounded retries, and delete the file and row; a crash in between leaves an orphan that recovery revokes (§6.4). An imported registration isn't revoked (OpenAI can't yet revoke transferred sessions). It returns `{ revoked }`, and when false, the learner is told Plato may keep access until removed in ChatGPT settings.

**Check eligibility.** One minimal request, mapped by §4.4, that sets or clears flags without pausing; `usage_limit` counts as eligible.

**First-use notice** (WF-A3) opens whenever the status is *Connected* and the learner hasn't dismissed it, so it also follows an import.

### 4.4 Model requests (`lib/chatgpt/responses.ts`)

- **Request.** `POST /v1/responses` with an **allowlist** of fields: `model`, `instructions`, `input`, `tools`, `include: ["reasoning.encrypted_content"]`, `store: false`, `stream: true`. `system` items are rejected (400 in the spike).
- **Tools.** Plato's function tools go in one `namespace` entry, as OpenAI's preview limitations say. Hosted search is added while the model supports it and the registration isn't `web_search_denied`.
- **Output.** Every output item, `reasoning` and `web_search_call` included, is stored and replayed in order (dropped if T23a finds replay rejected). Success is `response.completed`. A stream that closes with no terminal event, or goes silent past an idle limit set from T23a's longest gap, fails as `unavailable`.
- **Model.** From `GET /v1/models`, the first listed slug in `MODEL_PREFERENCE`, else the first listed; an empty list fails as `not_eligible`. It is read on connect, when a build leaves `queued` and on every Continue. A slug refused as `no_model` is skipped until the next Continue or connect; with none left, the step pauses `refused`. When the chosen model changes, the running task restarts (R37). `context_window` sets the task budget (§5.3).
- **Logging.** Every request logs status, error code and request id, never tokens or bodies.

**Error mapping.** Errors come from the body of a rejection before the stream, an in-stream `error` event, or `response.failed`, so a usage limit can arrive mid-stream. The table applies to all three. T23a captures real bodies, and the table follows them.

| Signal | Kind | Effect on a build |
|---|---|---|
| `subscription_sharing_usage_limit_exceeded`, or 429 | `usage_limit` | Pause: usage ran out |
| 401 or `subscription_sharing_invalid_user`, after one refresh and retry | `needs_reconnect` | Set the flag; pause: connection |
| `chatpass_v2_scope_not_authorized`, or a 403 naming the plan-usage scope | `scope_lost` | *Plan usage off*; pause: connection |
| `subscription_sharing_user_not_eligible`, or any other 403 before the stream (provisional, T23a) | `not_eligible` | Set the flag; pause |
| `subscription_sharing_usage_unavailable`, `subscription_sharing_user_unavailable`, 503, network error, broken or idle stream | `unavailable` | Retry as a brief outage (§6.4) |
| `subscription_sharing_unsupported_capability` naming search | `no_web_search` | Set `web_search_denied`; repeat the step without it |
| `subscription_sharing_unsupported_capability` naming `model` | `no_model` | Choose another model; repeat the step |
| anything else refused: other `unsupported_capability`, `route_not_supported`, other `chatpass_v2_*`, any other 400, `response.incomplete` | `refused` | Pause `refused`; the log names the code, never `detail` (R28) |

### 4.5 Where we depart from OpenAI's guidance

| Guidance | What we do | Why, and the risk |
|---|---|---|
| Keep each account's registration and reuse it on the next sign-in | Connect and Switch register anew; Disconnect and Switch delete the old file | The spec has no saved-account picker. Each reconnect may add a Plato entry in ChatGPT settings (§14, T23b). |
| Ask for sign-in again only after confirmed revocation or a terminal refresh error | A 401 that persists after one refresh also sets *Needs reconnecting* | Otherwise a dead token would retry forever |
| Complete sign-in on the machine that runs the browser, and copy the file | Paste mode exchanges the code on the server | R20; awaiting OpenAI's answer (T23b) |
| Clear tokens after a terminal refresh error; `invalid_client` means fix the client | The file stays until Reconnect or Disconnect; `invalid_client` means Plato was removed in ChatGPT | Reconnect needs the hints; T23a checks `invalid_client` |
| `earliest_refresh_at` is undocumented | Never refresh before it, when it parses; ignore it otherwise | T23a records its type and value |

---

## 5. The course builder (spec §10)

### 5.1 Work directory

A build's work directory is `PLATO_BUILDS_DIR/<buildId>/` in the app, and `.pipeline/<requestId>/` for the operator. It holds:
- `files/`, the only folder model tools reach: each stage's work files, and a draft course assembled by code on every attempt, laid out as a valid content root;
- the fetched sources' text, and display-check screenshots.

Builder state (steps, conversation items, gate results) is in SQLite, never in the work directory. Work-file schemas are in `lib/builder/work-files.ts`.

### 5.2 Stages, tasks and attempts

A **task** is one bounded piece of model work with a fresh context: its own instructions, inputs and tools. It ends when the model calls `done`. A stage's first **attempt** runs all its tasks, then its gate. A later attempt runs fix tasks for the gate's findings, grouped by the file that owns them, plus any task that failed, then the gate again. `MAX_ATTEMPTS = 3`, counting the first (spec §10).

| Stage | Tasks | Gate (code) |
|---|---|---|
| Key questions | One structured `submit`: title, 3–5 questions, v1 spec §8's content policies, and a decision (`build`, or `not_build` with a reason) | Schema, then a judge: each question specific, self-contained and answerable. `not_build` ends the build *Not built* (kind `decision`). |
| Scope | One `submit`: kind, target length, modules, lessons, concepts, key-question map, out-of-scope line | Schema; every key question covered; each concept in one lesson; the estimate within 25% of the target |
| Research | A search task verifies candidate URLs with `fetch_url` and lists sources; then one notes task per source, with locators | A note for each kept source; a judge applying v1's source criterion. An unreadable source is dropped, not failed. |
| Write | One task per lesson, writing the lesson and its citations; one checkpoint task per module. Code assembles the draft. | `course:validate` reports no errors |
| Check | Code runs claims and blind solve (§5.6); one review task lists findings | Every claim supported (§5.6), blind solve passes, every review finding resolved, `course:validate --publish` and the display check pass. A changed lesson re-runs its checks and its module's checkpoint exercises. |
| Publish | None (code, §6.5) | On the staged copy: Scope's code checks, `validate --publish` and the display check (R32) |

- **Judges** are single requests in a fresh context, given the judged output as data, returning pass and findings. Anything code can count is counted in code.
- **Not-built reason.** Every gate finding has a category, and the reason shown is a plain sentence for the first failing category.
- **Title and course id.** The title comes from Key questions; code fixes the course id at the end of Scope (§5.5).
- **Activity log** (spec F11: "in plain language, including problems found and each fix attempt"). Each failed gate logs a line per owner, built by code from its findings' categories and counts, never from model-written text. Each fix attempt logs which owner and which try. Tool calls log the model's short `doing` text; outages, restarts and pauses log fixed lines (§6.4).

**Loop rules** (`machine.ts`): a task that replies with no tool call is reminded once, then fails. Malformed or unknown calls return an error, and repeated ones fail the task. Each task has a cap on model requests. A failed task fails its attempt, and the next attempt re-runs it with the failure as its finding. Every model request and tool call is a step (§6.4).

### 5.3 Context and usage budget

- A task's input is its instructions, its inputs and its own history. Nothing carries over between tasks except files.
- Reads are paged, and writes return a one-line summary, so tool results stay small.
- A task's estimated input must stay below half the model's `context_window`; past it, the task fails with category `size`.
- **Usage per build** is about 1–1.5M input tokens for a 12-lesson course (spikes §3), plus about 8.5k per hosted search call (spikes §4). T33 measures a full build.

### 5.4 Tools and trust

| Tool | Does |
|---|---|
| `read_file`, `write_file`, `list_files` | Within `files/` only. The draft course, its manifest and symlinks are refused. |
| `fetch_url` | GET of an `http(s)` page, cached per build |
| `web_search` | OpenAI's hosted search (§4.4). Without it, the model proposes URLs and `fetch_url` verifies each. |
| `validate` | Assembles the draft and returns `course:validate`'s findings for the task's own files |
| `done` | Ends the task |

- **No other capabilities.** No shell, no code execution, no access outside `files/`. The display check is not a model tool.
- **`fetch_url`** follows a few redirects itself. On every hop the scheme is `http(s)`, and every resolved address must be global unicast, with the connection going to the address checked. Bodies, time, redirects and stored text are capped.
- **Parsing** runs in a Worker with time and memory limits, so a hostile file never blocks the server; past either, the source is dropped.
- **Hostile pages** are data. They can spend usage and disk, bounded per task and per build; write bad files, which the gates catch; or get the model to fetch a URL carrying parts of the request text, which is accepted, since the request is the learner's own topic. They can't reach the audit, the builder's state or the learner's progress.
- **Model-written content is untrusted.** Built courses are served on Plato's origin, so the renderer's limits are security controls: no raw HTML, sanitized SVG, links only `http:`, `https:` or `#fragment`, and KaTeX `trust: false`. `render.ts` enforces them, and `course:validate` refuses anything else.
- **Send only what's needed** (spec F12 rule 5): a build's only learner input is the request text.

### 5.5 Course ids

- Code fixes the course id at the end of Scope: a slug of the title.
- **App-built ids end in `-a` plus four digits**, unique in the built root. `course:validate` and `content:check` refuse that form in the image root.
- **Operator ids** never take that form, and stay unique among the image's published ids as in v1, so the two roots never collide.

### 5.6 Check, run by code

- **Claims.** Each cited place names a source and a verbatim quote. Code finds the quote in the source's cached text and sends the passage around it, never the research notes, in one fresh-context request per lesson, which judges each claim supported or not. A quote not found is unsupported, with no request. The gate fails while any claim is unsupported: v1's coverage check is per lesson and source, so it would pass an unsupported claim beside a supported one. Code writes `claims.yaml` in v1's schema.
- **Blind solve.** Per lesson, one fresh-context request with the plain text of the briefs and the exercises without their keys. Code applies v1's rule: exactly one defensible option, and it is the key.
- **Writes.** Code alone writes `_audit/` (claims, blind solve, review).

### 5.7 Display check in process

- **Library.** v1's display check becomes a library that takes a running server and a browser, rather than starting its own. Chromium launches sandboxed (T31a checks it starts on Fly; else §14 records the risk), closes after each check, and runs one at a time. Playwright routes block every request outside the preview origin. The check takes an abort signal and has an overall time limit.
- **In the app**, it loads the dev preview of the draft or of the Publish copy on loopback. The preview's `root` parameter names a build, never a path: the path comes from the DB. Without test hooks, the preview answers only for an existing unfinished build, with the passcode as a bearer when the gate is on. Everything else is a 404, so CI's existing smoke check still passes. The rule is one pure, table-tested function.
- **For the operator**, `build-course` starts a local server as v1's script does, with every Plato directory inside its temp directory, so it touches nothing real.

---

## 6. Builds in the app (spec F11)

### 6.1 Data model (additions)

| Table | Holds | Keys and rules |
|---|---|---|
| `build` | request, title, the ChatGPT account (set when it first leaves `queued`), `builder_version`, `status` (`queued`/`building`/`paused`/`done`/`not_built`), pause reason, not-built kind and reason, course id, `unseen`, `banner`, times | At most one active build per request (`queued`, `building` or `paused`), by a partial unique index |
| `build_step` | one row per step: stage, attempt, task, kind, status (`running`/`waiting`/`done`/`failed`), retry and outage times, result, log lines, `doing`, `restarts`, run time, progress time | PK (`build_id`, `seq`). This is the activity log. |
| `build_item` | a task's conversation items | Written in its step's transaction; deleted when the task's `done` commits, and the rest when the build ends |
| `chatgpt_account`, `chatgpt_auth` | §4.1, §4.3 | |
| `settings` | adds the active registration and the first-use notice | |
| `course_request` | adds `claimed_at` | Set by the operator's claim (§7) |

- **Ownership.** The three build tables are defined in `lib/builder/schema.ts` and re-exported by `lib/db/schema.ts`; one migrations folder serves both. `build-course` runs the migrator on its own `build.db`, which also holds the operator's `chatgpt_account` row.
- **No foreign keys**: cancel deletes a build's rows in one transaction.
- **`builder_version`** is bumped whenever prompts, tool schemas or work-file schemas change (§6.4 recovery).
- **Derived on read**, as in v1's "derive, don't store": each stage's status (*Waiting*, *Running*, *Fixing*, *Paused*, *Passed*, *Failed*; for a `decision` *Not built*, Key questions *Passed* and later stages *Waiting*, spec §4), the current activity, last activity, the run time and the stall cause.

### 6.2 Statuses

**Request status** (replaces v1 §7.9), first match, by the latest build:

| Status | Condition |
|---|---|
| *Not built* | its built-root course fails to load (§9) |
| *Published* | a manifest entry in either root has its `requestId` |
| *Not built* | `not-built.json` lists it, or its latest build is `not_built` |
| *Building* | its latest build is `queued`, `building` or `paused` |
| *Not started* | otherwise |

- **Building in the app** is offered for *Not started* requests not claimed by the operator.
- **Start over** is offered only after a failed gate in the app (R36).

**Pause reasons**, mapped to spec F11's table:

| Reason | Spec row |
|---|---|
| `usage_limit` | Usage ran out |
| `connection` | *Needs reconnecting*, *Not connected* or *Plan usage off* |
| `not_eligible` | *Not eligible* |
| `account_changed` | A different account is now connected |
| `unavailable`, `refused`, `interrupted` | The last row: ChatGPT unavailable, or a restart |

### 6.3 Entry points (spec F12)

The first matching column applies.

| Entry point | Not *Connected* | Head build paused for `usage_limit` | *Connected* |
|---|---|---|---|
| Send a request (`createRequest`) | Save as *Not started*; WF-B2 dialog | Save; queue; usage-limit dialog (WF-B3) | Save; start or queue its build |
| Build a saved request (`buildRequest`) | WF-B2 dialog | Queue; usage-limit dialog | Start or queue |
| Continue (`continueBuild`): for `usage_limit`, `account_changed`, `unavailable`, `refused`, `interrupted` | WF-B2 dialog | Continue; it pauses again at once if the limit holds | Continue (§6.4) |
| Start over (`startOver`) | WF-B2 dialog | Confirm (WF-D4.1), then queue; usage-limit dialog | Confirm, then a new build |

- **Cancel** is offered for *Queued*, *Building* and *Paused* in every connection status, uses no usage, and is refused once a publish step exists (R30). Cancel and Start over confirm first, as WF-D4.1 and spec F11 say.
- **Races.** A second active build of one request fails on the unique index, and the action returns the existing build. The operator's claim and `buildRequest` check and set the request's state in one transaction, so exactly one wins. Continue and Cancel are no-ops on a build that has moved on.
- **Fail soft** (spec F12 rule 4) covers the actions that call OpenAI: `checkEligibility`, `finishConnect` and the callback. Starting a build calls none (R31).

### 6.4 The runner (`lib/builds/runner.ts`)

**Recovery**, run by `register()` before the loop starts:
- every `running` step stays `running`, repeats, and counts a restart (below);
- every outage wait starts a new window;
- a build whose `builder_version` differs drops all its conversation items, so its unfinished task restarts with a fresh context (R37);
- work directories, staging copies, registration files and `chatgpt_account` rows that nothing active owns are deleted, revoking the orphaned tokens in the background.

**Errors.** The loop catches every error. An unexpected one logs an internal-error line and pauses the build `interrupted`, except in Publish (§6.5).

**Queue.** The head is the oldest active build. Only the head runs, and a paused head blocks the rest (spec F11: "keeps its place").

**Loop.** It wakes on status and connection events and when a step ends; there is no other timer except backoff.
1. **Head `queued`, not *Connected*:** pause it by the §6.2 mapping.
2. **Head `queued`, *Connected*:** record the account and `builder_version`, then set it `building`.
3. **Head paused, now *Connected*:** if it never left `queued`, start it as in step 2. If the account matches and the reason is `connection` or `not_eligible`, resume; a reconnect of the same account matches. If the account differs, the reason becomes `account_changed`; a build paused that way resumes when its own account is active again.
4. **Head `building`, status no longer *Connected* or a different account:** abort the step and pause. A switch to the same account repeats the step on the new registration, with no pause (R35). A step that calls no OpenAI endpoint (a check or publish step) runs to its end first.
5. **Head `building`:** run the next step, unless it is being cancelled.

**Steps and durability.**
- A step is a `build_step` row, set `running` before it starts. Tool steps write files before anything else, and every tool is idempotent.
- The step's result, log lines and conversation items commit in **one transaction**, so a crash before the commit leaves nothing recorded and repeating is safe (R23). Gates and checks store their verdicts, so a repeat reuses a finished one.
- A step aborted by a pause or stopped by a usage limit goes back to `waiting` and repeats on Continue.

**Restarts** (R23). An interrupted step repeats and logs that it is repeating; the build stays *Building*. At the second restart of one step, the build pauses `interrupted`; Continue allows one more try.

**Brief outages** (R22). After an `unavailable` failure, the step retries on a backoff schedule in `machine.ts`, logging each retry, for up to 10 minutes from the first failure; then the build pauses `unavailable`. Cancel, Disconnect and switches clear the wait.

**Continue** (spec F11) sets the build `building` and clears outage waits and refused models. For `account_changed`, the build's account becomes the active one.

**Cancel.** Mark the build cancelling synchronously, so the loop starts no new step; abort the step and wait for it; delete the build's rows in one transaction; remove its work directory.

### 6.5 Publishing in the app

Each Publish attempt is one `publish` step, with its gate inside it. Order, so every crash point is safe:
1. If the course is already in the built root, skip to step 4. Otherwise copy the draft to a staging root under `PLATO_BUILT_DIR` (a valid content root, with its own empty manifest).
2. Run the Publish gate on the staged copy. On failure, retry up to `MAX_ATTEMPTS`, then end *Not built* (category `publish`).
3. Rename it into `PLATO_BUILT_DIR/courses/<courseId>/`, durably.
4. Append the entry to the built root's `published.json` atomically, unless its `requestId` is already there.
5. Clear the content memo, set the build `done`, and delete its work directory and items.

- **Publish never pauses.** Before the rename, an unexpected error or a second restart fails that attempt like a failed gate, so a publish that always crashes ends *Not built* and frees the queue. After the rename, the step repeats.
- **Retention.** A built course is never changed. A *Not built* build keeps its steps and deletes its work directory and items. When a newer build of the request ends, older ended builds' rows go, except the one a running start-over may return to (R27).

### 6.6 Live updates and notices

- **Bus.** The runner and `lib/chatgpt` emit `status`, `step`, `progress` (throttled) and `connection` events.
- **`/api/builds/events`** checks the learner (cookie or bearer), streams events with a heartbeat, and unsubscribes when the client goes.
- **`<BuildWatcher>`**, in the shell layout only and never in the player (spec F11), holds the page's one stream. It reconnects with backoff, refreshes server-rendered parts on status and connection events and on every reconnect, and closes the stream while the page is hidden.
- **News.** `claimBuildNews` atomically clears `unseen` and returns the builds it cleared, so two tabs never show the same news. The banner (WF-C3) shows the latest build done while away, from the claim on Today's first mount; every other claimed build toasts, except on its own page. `unseen` is set on every move to `paused`, `done` and `not_built`.
- **Build page.** Live `step` events update the stages and log between refreshes. A missing build (cancelled elsewhere) goes to Today. Relative times tick on the client from the server's time. `BuildAnnouncer`, one polite live region, is the page's only announcer (WF-G).

---

## 7. The operator (spec §10)

- **Login.** `npm run chatgpt:login` registers the operator's own account through a loopback listener, in `~/.config/plato/chatgpt/`, separate from the app's (spec §10).
- **Routes.** The claim, release and import routes work like v1's export route: bearer passcode only, never a cookie; open when the gate is off (dev); never cached; bodies never logged. They require a JSON body and refuse any request with an `Origin` header, so no web page can call them.
- **Export.** `requests:export` now skips requests that are claimed or have an active build.
- **Build.** `npm run build-course -- <requestId>`:
  1. Claims the request. A *Not started* request, or one this operator already claimed that is still *Not started*, is returned; anything else gets 409. A claimed request can't be built in the app.
  2. Runs `lib/builder` with its own `build.db`, retrying outages as the app does. On any pause it records the reason and exits with status 3; re-running continues.
  3. On a passing Check, replaces `content/courses/<id>/` with the draft and prints the `course:publish` command; on *Not built*, prints `course:not-built`. The rest is v1 §11.5.
  - A re-run after a `done` build only repeats step 3; after *Not built*, it starts a new build.
- **Release.** `requests:release` deletes the request's `.pipeline/` folder, then clears the claim.
- **One at a time.** `build-course`, `requests:release` and the `chatgpt:*` scripts hold one lock file in the operator's credential directory.
- **Smoke test.** `chatgpt:smoke` lists models and streams a short reply with the production tool shape, on demand, to catch API drift.
- **Import** (fallback, R20). `chatgpt:import <file>` posts a registration file, made by `chatgpt:login` on a laptop, to the server over `https` (unless loopback).
  - The route checks the record against OpenAI's issuer, form and ID token, and takes identity from the token, not the file. It refreshes once before writing, under the registration's lock, keeping the server's own host id, then activates it as in §4.3 step 5 onward.
  - Once that refresh is sent, the laptop's copy is spent, so the script deletes it on success or on any later failure, and never retries.
- **Pipeline doc.** `docs/v1/course-pipeline.md` becomes `docs/v1.1/course-pipeline.md`, linking to the prompts; the course-creation skill is retired.

---

## 8. Application changes

### 8.1 Routes and actions (additions)

| Route or action | Purpose |
|---|---|
| `/settings` | WF-A1 to WF-A3, WF-F3 |
| `/builds/<id>` | WF-D1 to WF-D4, WF-F2 |
| `/auth/start`, `/auth/callback` | §4.3 |
| `/api/builds/events` | §6.6 |
| `/api/pipeline/requests/<id>/claim` (POST, DELETE), `/api/chatgpt/import` | §7 |
| `/dev/preview/<courseId>` | changed: takes a build `root` (§5.7) |
| `createRequest`, `buildRequest`, `continueBuild`, `startOver`, `cancelBuild` | §6.3 |
| `finishConnect`, `disconnect`, `checkEligibility`, `dismissFirstUse` | §4.3 |
| `claimBuildNews`, `dismissBuiltBanner` | §6.6 |

`app/gate.test.ts` also scans every `route.ts`: each must check the caller, or be listed with a reason. The shell layout becomes gated, since it now reads build state.

### 8.2 Screens

The screens follow the wireframes; decisions they don't settle:
- **Settings.** The ChatGPT row's menu comes from `menuItems(status)`. OpenAI's branded **Continue with ChatGPT** button appears only in the *Not connected* row, never greyed or restyled, with what connecting shares (R33). Its labels are constants checked against spec F10.
- **Usage indicator** (spec F12 rule 2), whenever *Connected*: on the request form, the Requests section, Settings and the build page.
- **Today and Library.** *Builds* and *Requests* replace v1's *Requested* section.
- **Unavailable items** stay focusable with `aria-disabled`, on desktop and phone.
- **Wording** the wireframes lack is written in each screen's task, as constants in one module.

---

## 9. Content changes

- **Two roots.** `lib/content/load.ts` reads the image root and `PLATO_BUILT_DIR`, the image's first. A missing `published.json` in the built root reads as empty. A built-root course that fails to load is logged once and left out, and its request shows *Not built* (§6.2). `not-built.json` exists only in the image root.
- **Memo.** It caches only the image and built roots, so each fix attempt sees current files; an in-app publish clears it.
- **Schema** is unchanged (`schemaVersion: 1`).

---

## 10. Testing

| Layer | Tool | What |
|---|---|---|
| Pure | Vitest, table-driven | Connection status and menu; `machine.ts` (stages, attempts, pauses and exits, restarts, backoff, derived statuses); request status for every §6.2 row |
| Connection | Vitest, against a fake auth server | Every flow and its failures in §4.3, refresh and its locks, file writes, model choice; no token on any log path |
| Responses | Vitest, against a fake API | Every §4.4 row from each error source; stream ends; replay; the field allowlist; the request text as the only learner data sent |
| Builder | Vitest, with a scripted model | A full fixture build; a gate failing then passing; *Not built* after three; claims and blind solve; kill and resume at every step; the sandbox and address checks; hostile content that `course:validate` refuses |
| Runner and DAL | Vitest, on SQLite, with an injected clock | Queue, pauses and resumes, backoff, restarts, cancel races, publish at every crash point, recovery, claims, news across two callers, preview access |
| Client | Vitest, with a fake `EventSource` | `BuildWatcher`'s reconnects, refreshes, banner versus toast; relative times; announcements |
| End to end | Playwright, against the fake OpenAI | The journeys in §15's tasks: connect and build to *Ready*; usage limit; restart mid-step; cancel and start over; disconnect and reconnect; paste mode; no news in the player; switch account; a claimed request; the first-use notice; the usage indicator |
| Accessibility | axe spec | Each screen task adds its rows (v1 §15 rule) |
| Evaluation | `npm run builder:eval`, manual, real account | Each judge's verdict stable in at least 9 of 10 runs; claim quotes found for at least 90% of claims; blind solve matches every fixture key; at most 1 in 5 fixture builds ends *Not built*. Rerun when `builder_version` or the model changes. |
| Real API | `chatgpt:smoke` on demand; T33 | One real build in the app and one with `build-course` before release |

**Fake OpenAI.** One process that outlives Plato restarts, serving auth, models and streamed responses, scripted per journey; the spike's transcripts fix the wire shape. With test hooks on, requests carry a script key, and OpenAI calls go only to the fake.

**Test hooks can't reach production.** The server and every script refuse to start with a test-hook variable set but test hooks off, and the image refuses test hooks at all; CI checks both.

---

## 11. Deployment

| Variable | Default | Purpose |
|---|---|---|
| `PLATO_CHATGPT_DIR` | `<db dir>/chatgpt` | Credential files (§4.1), created `0700`; start-up refuses a group- or world-readable one |
| `PLATO_BUILT_DIR` | `<db dir>/built` | In-app published courses |
| `PLATO_BUILDS_DIR` | `<db dir>/builds` | Work directories |

- **Image.** It carries Playwright's headless shell at the lockfile's version, with its system dependencies, and the parse worker's packages. Node's heap is capped so it doesn't crowd Chromium.
- **Fly VM.** 512 MB to 1 GB (about $3.69 to $6.70 a month on `shared-cpu-1x`). The spike peaked at 417 MB on the 4-lesson fixture, about 500 MB estimated for 12 lessons (spikes §2). T31a re-measures, and passes only if `/unlock` stays within Fly's health-check timeout during a 12-lesson check; otherwise `shared-cpu-2x` (about $7.39).
- **Start-up checks** add: each directory is writable and none contains another or the content root; `host.json` parses; no test-hook variable without test hooks.
- **Backups.** `db:backup` also copies the built root's published courses; credentials are never copied. `db:restore` swaps the built root in with the DB, restartably. Builds that hadn't finished are deleted. A missing active registration file shows *Not connected*. Fly's volume snapshots do include credential files, and restoring one may bring back a spent refresh token, which ends *Needs reconnecting*.
- **Reverse proxies** must forward the original `Host`, which `connectMode` reads; Fly's does.
- **Switching it off.** Disconnect stops all model use, and builds pause. Removing Plato in ChatGPT settings does the same from outside.
- **Runbook.** A stuck build: cancel it. Repeated *Needs reconnecting*: Disconnect, remove Plato in ChatGPT settings, connect. A leaked credential: remove Plato in ChatGPT settings, then Disconnect. Volume full: builds pause `interrupted`; extend the volume, then Continue.
- **Logging.** Every `lib/builds` and `lib/chatgpt` line carries the build and step when it has them. Never logged: tokens, request bodies, emails, the authorize redirect.
- **Upgrading from v1.** Before deploying, publish or mark not built every request being built under v1 (spec §9); the README says so.
- **Rollback to v1.** v1 can't see courses in `PLATO_BUILT_DIR`, so progress on them is orphaned until v1.1 returns, and requests with builds show as *Requested*. The new tables are ignored.

---

## 12. Spec resolutions

| # | Question | Resolution | Basis |
|---|---|---|---|
| R20 | Spec §11 risk 1: connecting a Plato on a server | Paste mode (§4.3): the server exchanges the code itself, using its own host id. `chatgpt:import` is the fallback. Recorded in spec F10 and §11. Still needs a test from a second machine (T23a) and OpenAI's yes (T23b). | OpenAI's [self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) page; loopback-only redirect URIs |
| R21 | Spec §11 risk 2: builds while you're away | Builds run in the server process, so no browser is needed. Locally, they run while `npm start` runs. | D13 |
| R22 | How long is a brief outage? | Up to 10 minutes (§6.4) | OpenAI's errors page treats `usage_unavailable` as transient. 10 minutes lets "Last activity" show a stall before the pause. |
| R23 | Which steps can safely be repeated? | All of them, by the commit rule in §6.4. The "can't safely be repeated" pause is used when one step is interrupted twice. | Spec F11, principle 11 |
| R24 | How does Plato choose a model? | `MODEL_PREFERENCE`, then the first listed (§4.4) | Spec F10 "Model" |
| R25 | When does a stall show? | "Last activity" always shows and ticks on the client. The cause shows while a step waits to retry. A silent stream fails as an outage (§4.4). | Spec F11, WF-D3.1 |
| R26 | A request built in both places | Can't happen: `build-course` claims the request first, the claim refuses a request with an active app build, and the export skips both. Spec §10's "exported" request is, in practice, a claimed one. | Spec §10 |
| R27 | What does cancelling a start-over return to? | The earlier build's *Not built*, whose rows are kept | Spec §4 "Course request" |
| R28 | ChatGPT refuses a request for a reason that isn't usage, eligibility or access | Pause with `refused`, shown under spec F11's last row; the log names the problem. Continue tries again. | Spec F11's last pause row |
| R29 | Where do not-built requests show? | In Requests, with their reason, as in WF-C1. They open the build page when there is a build. | WF-C1.1 |
| R30 | Cancel while a build publishes | Unavailable once a publish step exists (§6.4). The build ends *Done* or *Not built* moments later (§6.5). | Spec F11 offers Cancel while *Building*. Publishing is the one step whose effects can't be discarded. |
| R31 | WF-B3's "Couldn't reach ChatGPT" toast | Unused: starting a build calls no OpenAI endpoint, and failures pause the build instead. Fail soft applies to the connection actions (§6.3). | Spec F12 rule 4 |
| R32 | Spec §10: every check passes on the course exactly as published | The Publish gate re-runs Scope's code checks, `validate --publish` and the display check on the staged copy. The judges and Check's model checks aren't re-run: the staged copy is byte-identical to what they checked. | Spec §10 |
| R33 | The *Not connected* row | Adds what connecting shares and OpenAI's branded button, which WF-A2 lacks | Spec F10 |
| R34 | The usage-limit dialog's "View build" | Kept. It opens the build page, whose only actions are continue and cancel, so spec F12 rule 3 holds. | WF-B3, spec F12 rule 3 |
| R35 | Switching to the same account | Deviation: the build doesn't pause. The running step repeats on the new registration (§6.4 loop step 4). | Spec F10 pauses a running build on any switch; with the same account nothing changes for the learner. |
| R36 | Start over for a request the operator marked *Not built* | Not offered (spec F11: after a failed gate in the app only). The operator can't rebuild it: `not-built.json` is append-only (v1 §5.6). | Spec F11 Start over; v1 §11.5 |
| R37 | Principle 11 after a `builder_version` or model change | Deviation: the running task restarts, not just its step | Items from another prompt or model can't be replayed |

---

## 13. Not building in v1.1

v1 §14 holds, except for these, which v1.1 needs:

| v1 §14 item | v1.1 exception |
|---|---|
| OAuth | ChatGPT's, for plan usage only. The passcode still gates Plato. |
| Queues; more than one process | One in-process build queue. Still one process. |
| Stored derived state | The runner's own state (`build.status`, pause reason). Stage statuses, run time and activity are derived (§6.1). |
| Route Handlers beyond the pipeline | `/auth/start`, `/auth/callback`, `/api/builds/events`, the claim and import routes |
| In-app pipeline triggers; notifications | In-app builds (spec F11), with toasts inside Plato only |
| Timers | Server: the runner's backoff and the SSE heartbeat. Client: relative times and the stream's reconnect, which save nothing. Saving on a timer is still rejected. |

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
| OpenAI treats a self-hosted Plato on a server as "remotely hosted" | Server installs can't use plan usage | Medium | T23b. If so, or with no answer when T33 starts, v1.1 ships local-only, a deviation from spec F10's "On a server" that T33 records: T33 removes paste mode and the import route, and a non-loopback host says to connect from Plato on your own computer. |
| Paste-back is refused | Server installs connect only by `chatgpt:import` | Medium | T23a tests it from a second machine; `chatgpt:import` |
| A build takes a large share of a Plus plan's five-hour limit | Learners hit limits often; builds pause | Medium | Fresh task contexts (§5.3); pauses resume cheaply. T33 measures one build on ChatGPT's usage page. |
| Builds end *Not built* after spending usage | Wasted usage and a poor first experience | Medium | `builder:eval` bar of at most 1 in 5 (§10); tune prompts before release |
| Claim quotes aren't found, or sources can't be read | Claims fail; builds end *Not built* | Medium | Sources' text is cached per build; `builder:eval` bar of 90% (§10) |
| Judges flip | Wasted attempts | Medium | Two judges only; `builder:eval` bar of 9 in 10 (§10) |
| The ID token has no workspace claim | Switching workspaces within one login isn't detected, and a build continues on the other workspace's plan | High: discovery lists none | T23a checks; the README documents it |
| Reconnects pile up Plato entries in ChatGPT settings | Clutter in the learner's ChatGPT settings | Medium | T23b asks OpenAI. Fallback, if OpenAI asks: Disconnect and Switch keep the old file, and connecting the same account reuses it. |
| SSE fails through Fly's proxy | No live updates on Fly | Low | T29. Fallback: the client refreshes every 10 s while a build is in progress. |
| The display check on one shared CPU stalls the health check | Fly stops routing traffic during a check | Medium | T31a's pass bar; `shared-cpu-2x` |
| OpenAI starts rejecting a shape the spike accepted, or changes error codes or SSE events | Every request is refused | Low | Namespaced tools as documented; transcripts in the fake; `chatgpt:smoke` |
| OpenAI's rules for the branded button | A required change to Settings | Low | It appears only in the row, never greyed (§8.2). T23b reads the rules. |

---

## 15. Tasks

Each task is one PR with its tests, and passes CI, except T23a, T23b and T33. A task settles the details in its area that this document leaves open, and records any that change a decision here. Every screen task adds its axe rows and meets WF-G.

| ID | Task | Depends on | Done when |
|---|---|---|---|
| T23a | **Spike leftovers**, in two parts. *Wire* (gates T24): a 3-turn loop with namespaced tools and replay; `web_search` beside namespaced tools (else flat tools, D11); reasoning and `web_search_call` replay; real error bodies for usage limit, not eligible, a `{detail}` 403, context too long and a bad model; `/v1/models` for an ineligible account; the request-id header; the models list's field values; the longest silent gap in a lesson write. *Account* (gates T26 and T33): paste-back from a second machine; `prompt=consent` re-consent; revoke of a valid and an already-revoked token; refresh-token reuse; `earliest_refresh_at`'s type; a workspace claim in the ID token; reconnect after removing Plato in ChatGPT | — | Each recorded in `spikes/README.md` and in this document |
| T23b | **OpenAI's answers**: access for self-hosted apps, servers, paste-back, registrations piling up; `force_reconsent`; the branded-button rules | — | Answers recorded in §14, or their absence when T33 starts |
| T24 | **Connection core and fake OpenAI**: OAuth, credential files and locks, the Responses client, model choice, the fake server, the per-journey server helper, the test-hook guard | T23a (wire), T25 | The Responses and Connection tests pass, including a stalled auth call timing out under the lock and refused models clearing on Continue |
| T25 | **Data model**: §6.1 tables and migrations, request status, two content roots, the memo change, reserved ids | — | Migrations apply; the status, loader, memo and `content:check` tests pass, including a built course that fails to load |
| T26 | **Settings and connection UI**: `/auth/start`, the callback, paste mode, actions, the import route, OpenAI elements (WF-A, WF-F3), the gate test | T23a (account), T24 | The route-level Connection tests pass, including a double submit; e2e paste-mode connect, cancel at ChatGPT then Check eligibility, and the first-use notice pass; the README notes the workspace limit |
| T27 | **Builder core**: `machine.ts`, tasks, loop rules, `BuildStore`, file tools, `fetch_url` and its cache, the scripted model | T24, T25 | The pure, sandbox and kill-and-resume tests pass, including a resume during Research that still finds every cached source |
| T28 | **Stages and checks**: prompts, judges, citations, claims, blind solve, Write, checkpoint and fix tasks, the activity log's lines, constants, `builder:eval`, with the display check stubbed | T27 | A scripted build of the fixture passes every gate; an unsupported claim beside a supported one fails Check; a checkpoint-only fix re-runs its exercises; `builder:eval` reports against its bars |
| T29 | **Runner and publishing**: queue, recovery, backoff, pauses, cancel, §6.5, the bus, the SSE route, the §6.3 actions, news | T27 | The Runner and DAL tests pass, including Publish against a real staging root and a publish that always crashes ending *Not built*; SSE and `connectMode` verified through Fly on a temporary app |
| T30 | **Build UI**: request changes, Today, Library, sidebar, build page, `BuildWatcher`, dialogs (WF-B to WF-D, WF-F1, WF-F2) | T26, T28, T29 | The Client tests and the e2e journeys for not connected, usage limits, restarts, cancel and start over, disconnect, the player, account switch, the indicator and announcements pass, with the display check stubbed; a build cancelled in another tab goes to Today |
| T31a | **In-app display check**: first, the memory and `/unlock` measurement on the fixture courses (needs only T25); then the library change with abort and time limit, preview roots and access, the image's headless shell and parser packages, `fly.toml` and Dockerfile, the CI smoke check | T28, T29 | Memory and `/unlock` latency meet §11's bar; in the image with test hooks off, a PDF and an HTML source parse and a seeded build publishes |
| T31b | **Display-check journey** | T30, T31a | The e2e journey from connect to *Ready*, with the banner, passes |
| T32 | **Operator**: `chatgpt:login`, `build-course`, claim and release, `chatgpt:import`, `chatgpt:smoke`, pipeline doc | T26, T28, T30 | A scripted operator build ends ready for `course:publish`; a re-run after it only re-copies; the claim tests, `chatgpt:smoke` against the fake and the claimed-request journey pass |
| T34 | **Deployment**: §11 variables, start-up checks, backup and restore of the built root, ignore files, logging, the README's §11 notes | T25, T29, T31a | A restore onto a fresh volume serves built courses and shows *Not connected*; the actual cost confirmed against §11 |
| T33 | **Release check**: real builds in the app and from the CLI; usage measured; per-task request cap and idle limit tuned | T23a, T23b, T31b, T32, T34 | Both real builds publish; `builder:eval` meets its bars; usage recorded in §14, raised with the spec owner if one 12-lesson build doesn't fit one five-hour window on Plus |

**Critical path:** T23a → T24 → T27 → T28 → T30 → T31b → T33. T25 and T23b start at once. T26 and T29 run beside T28, and T31a beside T30.
