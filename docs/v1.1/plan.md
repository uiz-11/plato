# Implementation Plan: Plato v1.1

**Baseline** — `main` at `9ff2c74`

**Status** — Planned

**Input** — [v1.1 specification](spec.md) and [wireframes](wireframes/index.html)

## Summary

Plato adds optional ChatGPT plan usage for course building. One server-side builder runs requests in order, saves work across interruptions, and publishes validated courses to the running app. The operator uses the same builder and the v1 release workflow.

## Technical Context

| Area | Approach |
| --- | --- |
| Runtime | Existing TypeScript, Node.js 24, and Next.js App Router app on one persistent-volume deployment. |
| Storage | SQLite holds the queue and build checkpoints. The operator uses a separate SQLite database. Server-only files hold credentials. |
| Model | Stream Responses API calls using the connected plan. Use a fake provider for repeatable testing. |
| Verification | Use Vitest for state and persistence, and Playwright and axe for browser journeys, display checks, and accessibility. |

## Constitution Check

- Keep the Plato passcode as the access gate. Keep credentials out of browser state and logs. Build from the request text and exclude learner progress, notes, and answers from model inputs. Published learning needs no model calls.
- Keep one in-process app runner. Use the same framework-independent build logic in the app and the CLI.
- Apply the v1 editorial and publication rules. Published courses remain immutable. [v1 publication rules](../v1/spec.md#publication-quality-and-topic-policies)

## Project Structure

### Documentation (this feature)

[Specification](spec.md) · [Wireframes](wireframes/index.html) · [Tasks](tasks.md)

### Source Code (repository root)

| Location | Responsibility |
| --- | --- |
| `lib/chatgpt/` | Plan authorization, credential storage, model selection, and Responses transport |
| `lib/builder/`, `lib/builds/` | Shared builder and persistence, plus the app runner and publication |
| `lib/db/`, `lib/dal/`, `lib/content/` | Migrations, transactional request ownership, and catalog loading |
| `app/`, `components/plato/` | Learner-gated connection and build screens, actions, and live updates |
| `scripts/`, `e2e/` | Operator commands, deployment checks, and browser journeys |

## Implementation Details

### ChatGPT connection

Use OpenAI's documented public-client OAuth flow, including loopback callbacks, S256 PKCE, and ID-token validation. Keep a stable host ID and reuse the issued client ID for a saved registration. Separate registrations by verified identity and workspace binding. Require the granted `chatgpt.tokens.use.direct` scope before inference, and request consent again only when the learner chooses to enable plan usage. [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [Consent recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery#chatgpt-plan-use-isnt-enabled)

Keep tokens in protected server-side files, separate from app state. Serialize refresh and credential changes, replace rotating tokens atomically, and redact secrets from browser state and diagnostics. Preserve credentials through temporary failures. Follow OpenAI's revocation and reauthorization rules while retaining the saved registration mapping. [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

For a supported VM, authorize locally and transfer the protected registration over a secure channel. Preserve the VM's host ID and let the VM manage refresh. If remote eligibility is unresolved, settle release scope before offering remote setup. [Self-hosted VM flow](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) · [Deployment eligibility](https://developers.openai.com/siwc/token-sharing-open-source)

Apply approved button assets and web sign-in markup, the first-use notice, and the usage controls in FR-005 and FR-012. The spec and provider requirements take precedence over the wireframes. [UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines) · [Web button markup](https://developers.openai.com/siwc/website#1-add-the-sign-in-button)

### Responses transport and recovery

Select models from the active registration's catalog. Use its OAuth token with the public Responses API, `store: false`, `stream: true`, and explicit input history. Follow the preview's supported fields and tools. Treat only `response.completed` as success. Handle errors before and during streaming without changing billing paths. Keep redacted diagnostics with the request ID for provider failures. [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) · [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)

### Shared course builder

Code owns stage progression, validation, and audit evidence. Give the model bounded tasks with fresh context. Restrict file access to the build workspace and public web fetches to verified destinations. Treat fetched pages and generated content as untrusted.

Use the gates in FR-017. Keep source evidence for claim checks, blind-solve exercises without their keys, and recheck affected lessons and checkpoints after fixes. [Builder requirements](spec.md#shared-builder-and-publication)

### Queue, checkpoints, and recovery

Run one in-process FIFO worker after migrations and recovery. Persist each step's result, activity, and conversation state together. Before another model step, verify the active registration. A switch or disconnect stops in-flight inference in the app.

Recover from durable work and retry temporary failures with bounded backoff. Preserve completed steps when replay is unsafe and require Continue under FR-011. Remember an observed usage limit on the affected registration across reconnects or cancellations so the queue cannot bypass it. [Queue and recovery requirements](spec.md#requests-queue-and-recovery)

### In-app publication

Stage and check the exact course under a separate persistent content root. Reuse audit evidence only for unchanged content. Restrict display previews to authorized build content and isolate them from external requests.

Use noncolliding IDs across content roots. Make the publication manifest the catalog visibility boundary and serialize its commit with cancellation. Recovery completes or discards an interrupted publication without making a partial course visible or duplicating an entry.

### Operator workflow and request ownership

Use one transactional ownership check for export, direct CLI claims, and app builds. Protect operator API routes with the bearer gate. Repeated export or CLI startup can reuse a reservation. Release stops operator work before returning the request to the app.

Keep operator credentials and checkpoints separate from the app. The shared builder hands the validated draft and audit evidence to the v1 release workflow. [v1 operator workflow](../v1/plan.md#operator-workflow)

### Live progress and notices

Use an authenticated shell event stream and refresh from persisted state on reconnect. Persist pending notices so they survive leaving the shell and are shown once across tabs. [Progress and learning requirements](spec.md#progress-and-learning)

### Deployment and restore

Persist credentials, build work, and published courses alongside the database. Back up a consistent database and published catalog without credentials or unfinished work. Restore both before starting the runner. Missing credentials resolve to *Not connected*.
