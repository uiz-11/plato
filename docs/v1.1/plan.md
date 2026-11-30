# Implementation Plan: Plato v1.1

**Branch** — `codex/plato-v1-1-implementation-plan` | **Date** — 2026-11-29 | **Spec** — [Plato v1.1](spec.md)

**Input** — [Feature specification](spec.md) and [wireframes](wireframes/index.html)

**Baseline** — `main` at `9ff2c74`

## Summary

Plato adds optional ChatGPT plan usage for course building. One server-side builder runs requests in order, saves work across interruptions, and publishes validated courses to the running app. The operator uses the same builder and the v1 release workflow.

## Technical Context

- **Language/Version** — TypeScript on Node.js 24.
- **Primary Dependencies** — Next.js App Router, SQLite, and the ChatGPT plan-usage Responses API.
- **Storage** — An app database, a separate operator database, and protected credential files.
- **Testing** — Vitest, Playwright, axe, and a fake provider.
- **Target Platform** — One persistent-volume deployment serving desktop and phone browsers.
- **Project Type** — One web application with an operator CLI.
- **Performance Goals** — Keep the learner shell responsive during background builds and display checks.
- **Constraints** — One in-process app runner. Installs on a separate server follow OpenAI's self-hosted VM flow. [Provider findings](research.md)
- **Scale/Scope** — One learner and one active in-app build at a time.

## Constitution Check

- Keep the Plato passcode as the access gate. Keep credentials out of browser state and logs. Build from the request text and exclude learner progress, notes, and answers from model inputs. Published learning needs no model calls.
- Keep one in-process app runner. Use the same framework-independent build logic in the app and the CLI.
- Apply the v1 editorial and publication rules. Published courses remain immutable. [v1 publication rules](../v1/spec.md#publication-quality-and-topic-policies)

## Project Structure

### Documentation (this feature)

```text
docs/v1.1/
├── spec.md              # Learner and operator requirements
├── plan.md              # Design decisions
├── research.md          # Provider findings and open release decisions
├── tasks.md             # Implementation and release checks
└── wireframes/          # Shell and build journeys
```

### Source Code (repository root)

```text
app/ and components/plato/  Connection, request, and build UI
lib/chatgpt/                Authorization and Responses transport
lib/builder/ and lib/builds/ Shared builder, app runner, and publication
lib/db/, lib/dal/, lib/content/ Persistence, ownership, and catalog loading
scripts/                    Operator commands and deployment tooling
e2e/                        Browser journeys and display checks
```

**Structure Decision** — Extend the existing Next.js application and reuse the shared builder in the operator CLI.

## Implementation Details

### ChatGPT connection

Use OpenAI's documented public-client OAuth flow, including loopback callbacks, S256 PKCE, and ID-token validation. Keep a stable host ID and reuse the issued client ID for a saved registration. Separate registrations by verified identity and workspace binding. Require the granted `chatgpt.tokens.use.direct` scope before inference, and request consent again only when the learner chooses to enable plan usage. Use `prompt=consent` for that request. OpenAI's docs reserve `force_reconsent=true` for integrations it has confirmed, and Plato does not need it. [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [Consent recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery#chatgpt-plan-use-isnt-enabled)

Keep tokens in protected server-side files, separate from app state. Serialize refresh and credential changes, replace rotating tokens atomically, and redact secrets from browser state and diagnostics. Preserve credentials through temporary failures. Follow OpenAI's revocation and reauthorization rules while retaining the saved registration mapping. [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

Local installs connect in the app. The callback arrives at `http://127.0.0.1:<port>/auth/callback`, which may not carry the passcode cookie set on `localhost`, so the callback route sits outside the passcode gate and is authenticated by its OAuth state. A server install connects through a command on the learner's computer that authorizes locally and transfers the protected registration over SSH. The command reads the server's host ID over SSH and sends it in the local authorization. Preserve the server's host ID on import and let the server manage refresh. [Self-hosted VM flow](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) · [Deployment eligibility](https://developers.openai.com/siwc/token-sharing-open-source)

Apply approved button assets and web sign-in markup, the first-use notice, and the usage controls in FR-005 and FR-012. The spec and provider requirements take precedence over the wireframes. [UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines) · [Web button markup](https://developers.openai.com/siwc/website#1-add-the-sign-in-button)

### Responses transport and recovery

Select models from the active registration's catalog. Use its OAuth token with the public Responses API, `store: false`, `stream: true`, and explicit input history. Follow the preview's supported fields and tools. Give builder tools to the model as namespaced function tools. Treat only `response.completed` as success. Handle errors before and during streaming without changing billing paths. Keep redacted diagnostics with the request ID for provider failures. [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) · [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)

### Shared course builder

Code owns stage progression, validation, and audit evidence. Give the model bounded tasks with fresh context. Restrict file access to the build workspace and public web fetches to verified destinations. Treat fetched pages and generated content as untrusted. Use hosted web search when the account allows it. Otherwise the model proposes sources and code fetches each one, keeping only those that load and support the notes.

Use the gates in FR-017. Keep source evidence for claim checks, blind-solve exercises without their keys, and recheck affected lessons and checkpoints after fixes. [Builder requirements](spec.md#shared-builder-and-publication)

### Queue, checkpoints, and recovery

Run one in-process FIFO worker after migrations and recovery. Persist each step's result, activity, and conversation state together. Before another model step, verify the active registration. A switch or disconnect stops in-flight inference in the app.

Recover from durable work and retry temporary failures with bounded backoff. An interrupted step repeats automatically once. If the same step is interrupted again, preserve completed steps and require Continue under FR-011. Remember an observed usage limit on the affected registration across reconnects or cancellations so the queue cannot bypass it. [Queue and recovery requirements](spec.md#requests-queue-and-recovery)

### In-app publication

Stage and check the exact course under a separate persistent content root. Reuse audit evidence only for unchanged content. Restrict display previews to authorized build content and isolate them from external requests. Bundle Chromium in the app image and run one display check at a time. Document the server memory needed for the app and one browser together.

Use noncolliding IDs across content roots. Learner progress is keyed by course ID, and neither the operator nor the app can see the IDs the other will mint, so both append a random suffix to a readable slug, such as `tides-7f3k`. `course:publish` adds it, and `content:check` rejects a newly published ID without one. Courses published before v1.1 keep their IDs. The app also checks the deployed catalog before it publishes, and the catalog refuses an ID listed in both roots. Publish into `PLATO_BUILT_DIR`, which defaults to `built/` beside the database on the same volume. Make the publication manifest the catalog visibility boundary and serialize its commit with cancellation. Recovery completes or discards an interrupted publication without making a partial course visible or duplicating an entry.

### Operator workflow and request ownership

Use one transactional ownership check for export, direct CLI claims, and app builds. Database triggers refuse an app build on a reserved request and a reservation on a request with an active app build, so of two racing claims exactly one commits. Protect operator API routes with the bearer gate. Repeated export or CLI startup can reuse a reservation. Release stops operator work before returning the request to the app.

After upgrading from v1, the operator runs export once to reserve requests already in progress. Keep operator credentials and checkpoints separate from the app. The shared builder hands the validated draft and audit evidence to the v1 release workflow. [v1 operator workflow](../v1/plan.md#operator-workflow)

### Live progress and notices

Use an authenticated shell event stream and refresh from persisted state on reconnect. Persist pending notices so they survive leaving the shell and are shown once across tabs. [Progress and learning requirements](spec.md#progress-and-learning)

### Deployment and restore

Plato runs on the learner's computer or on a server they run themselves. V1.1 retires the v1 Fly.io configuration (T012). Persist credentials, build work, and published courses alongside the database. Back up a consistent database and published catalog without credentials or unfinished work. Restore both before starting the runner. Missing credentials resolve to *Not connected*.
