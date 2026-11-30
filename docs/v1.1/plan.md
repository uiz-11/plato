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
- **Constraints** — One in-process app runner and verified provider eligibility for the deployment.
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

Use OpenAI's documented public-client OAuth flow, including loopback callbacks, S256 PKCE, and ID-token validation. Keep a stable host ID and reuse the issued client ID for a saved registration. Separate registrations by verified identity and workspace binding. Require the granted `chatgpt.tokens.use.direct` scope before inference, and request consent again only when the learner chooses to enable plan usage. Use `prompt=consent` for that request until OpenAI confirms `force_reconsent=true` for Plato. [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [Consent recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery#chatgpt-plan-use-isnt-enabled)

Keep tokens in protected server-side files, separate from app state. Serialize refresh and credential changes, replace rotating tokens atomically, and redact secrets from browser state and diagnostics. Preserve credentials through temporary failures. Follow OpenAI's revocation and reauthorization rules while retaining the saved registration mapping. [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

Local installs connect in the app. The callback arrives at `http://127.0.0.1:<port>/auth/callback`, which may not carry the passcode cookie set on `localhost`, so the callback route sits outside the passcode gate and is authenticated by its OAuth state. A server install connects through a command on the learner's computer that authorizes locally and transfers the protected registration over SSH. Preserve the VM's host ID and let the VM manage refresh. If server eligibility is unresolved at release, ship local installs only. [Self-hosted VM flow](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) · [Deployment eligibility](https://developers.openai.com/siwc/token-sharing-open-source)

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

Stage and check the exact course under a separate persistent content root. Reuse audit evidence only for unchanged content. Restrict display previews to authorized build content and isolate them from external requests. Bundle Chromium in the app image and run one display check at a time. Size the VM so the app and one browser fit together.

Use noncolliding IDs across content roots. Make the publication manifest the catalog visibility boundary and serialize its commit with cancellation. Recovery completes or discards an interrupted publication without making a partial course visible or duplicating an entry.

### Operator workflow and request ownership

Use one transactional ownership check for export, direct CLI claims, and app builds. Protect operator API routes with the bearer gate. Repeated export or CLI startup can reuse a reservation. Release stops operator work before returning the request to the app.

After upgrading from v1, the operator runs export once to reserve requests already in progress. Keep operator credentials and checkpoints separate from the app. The shared builder hands the validated draft and audit evidence to the v1 release workflow. [v1 operator workflow](../v1/plan.md#operator-workflow)

### Live progress and notices

Use an authenticated shell event stream and refresh from persisted state on reconnect. Persist pending notices so they survive leaving the shell and are shown once across tabs. [Progress and learning requirements](spec.md#progress-and-learning)

### Deployment and restore

Persist credentials, build work, and published courses alongside the database. Back up a consistent database and published catalog without credentials or unfinished work. Restore both before starting the runner. Missing credentials resolve to *Not connected*.

## Provider Findings (T001)

**Reviewed** — 2026-11-30, from OpenAI's published Sign in with ChatGPT docs ([full export](https://developers.openai.com/siwc/llms-full.txt)). No live account has been tested, and OpenAI has not yet been contacted. The open decisions below record what still needs confirming.

### Eligibility and deployment

- ChatGPT plan usage is available to all open-source apps. The docs cover "open-source and locally hosted apps". Paid or remotely hosted apps must complete OpenAI's [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/). [Overview](https://developers.openai.com/siwc/token-sharing-open-source) · [Quickstart](https://developers.openai.com/siwc/quickstart)
- OpenAI publishes a [self-hosted VM flow](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) for open-source apps, so a single-learner VM under the learner's control matches a documented case. A Fly app is reached at a public URL, however, and the docs do not say whether that counts as "remotely hosted". This is release decision D1.
- Plan usage requires a ChatGPT Plus or Pro plan. Plus has a five-hour usage limit shared across every app that uses the plan, Plato included. Pro has no five-hour limit. [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions#tracking-usage)
- Admission can return `403` when a policy such as the permitted serving region blocks the request. The Fly region (`ams` in `fly.toml`) has to be checked against a live account (D2). [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery#before-a-stream-opens)
- A transferred session has no host-specific usage attribution, and its plan access cannot be revoked remotely. The spec already says this.

### Authorization

These findings confirm the plan's [ChatGPT connection](#chatgpt-connection) design and add the following details. [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)

- **Endpoints** — The authorize endpoint is `https://auth.openai.com/api/accounts/authorize`, the token endpoint `…/api/accounts/oauth/token`, the issuer `https://auth.openai.com`, and the JWKS `…/.well-known/jwks.json`. Load the revocation endpoint from `https://auth.openai.com/.well-known/openid-configuration`. Production needs outbound access to `auth.openai.com` and `api.openai.com`.
- **First registration** — Send `client_id=dynamic_agent_client`, `agent_name_hint=Plato`, and `ext_agent_host_id`. The callback returns the issued `oaiapp_…` client ID. Reauthorization uses the issued ID with `id_token_hint` and `login_hint`, omits `agent_name_hint`, and rejects a callback that returns a different client ID. No client secret is used.
- **Host ID** — Persist one `urn:uuid:<v4>` per host before its first sign-in. A JWK thumbprint is recommended but optional, and OpenAI does not verify the key.
- **Request parameters** — Send the scopes `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, `resource=https://api.openai.com/v1`, `response_type=code`, S256 PKCE, a fresh `state`, and a fresh `nonce`.
- **Redirect** — Use `http://127.0.0.1:<port>/auth/callback`, never `localhost`. Only the port may change between sign-ins. Plato's passcode gate (`proxy.ts`) does not exempt this path yet; T003/T005 adds the exemption and authenticates the route by OAuth state.
- **Validation** — Check the ID token's signature, issuer, audience (the issued client ID), expiry, and nonce. Key identity on `sub` plus the client ID. Plan usage is on only when the token response grants `chatgpt.tokens.use.direct`. `error=access_denied` stops the attempt without a code exchange.
- **Tokens** — Access tokens last one hour. Refresh tokens last 30 days and rotate on every refresh. Refresh with the issued client ID and `resource`, and omit `scope`. `invalid_grant`, `refresh_token_reused`, and related codes mean the token is unusable: clear it and reauthorize with the saved client ID.
- **Disconnect** — Revoke the refresh token by form POST. An empty `200` means success, including for an already-invalid token. Retry network failures and `5xx` with backoff, and keep the account, client, and host mapping. OpenAI does not notify the app when a learner disconnects it in ChatGPT settings, so Plato learns of it only from a failed request or refresh.
- **VM transfer** — The VM keeps its own host ID. Plato copies the issued client ID, tokens, and metadata over SSH, and from then on only the VM refreshes. Because refresh tokens rotate, the computer that authorized must not keep or refresh the transferred session.

### Responses behavior

[Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

- **Models** — `GET https://api.openai.com/v1/models` with the account's token returns `models[]` with `slug`, `display_name`, and `visibility`. Choose from `visibility: "list"` in server order, and reload after an account switch.
- **Inference** — Send `POST https://api.openai.com/v1/responses` with a bearer token, `store: false`, `stream: true`, and the full history as `input` items. Put system guidance in `instructions` or developer messages, because `system`-role items are rejected. Turn off SDK retries, as the docs' example does with `maxRetries: 0`, so Plato's own retry policy is the only one.
- **Unsupported fields** — The preview rejects `background`, `conversation`, `previous_response_id` (over HTTP), `max_output_tokens`, `max_tool_calls`, `metadata`, `prompt`, `temperature`, `top_p`, `truncation`, `user`, and others on the list. The builder cannot use Responses background mode and must cap work in its own code. This confirms the in-process runner.
- **Tools** — Provide function and custom tools in namespaces or as `additional_tools` input items. Image generation, file search, Code Interpreter, computer use, hosted MCP, and `tool_search` are not supported. Hosted web search depends on the model and on account or workspace policy. Plato therefore keeps the source-proposal fallback and detects whether search is available on each account.
- **Success** — Only `response.completed` counts as success. `response.failed`, `response.incomplete`, explicit errors, and an interrupted stream are failures. A usage limit can arrive in the middle of a stream as `response.failed`.
- **Errors** — Admission failures before the stream can return `{"detail": …}` with status `401`, `403`, or `503`. Structured codes map to the spec's states as follows. Keep the status, the response body shape, the error code, and the request ID in redacted diagnostics.

  | Code | Plato handling |
  | --- | --- |
  | `subscription_sharing_usage_limit_exceeded` (429) | Usage-limit pause (FR-011, FR-012). Show no reset estimate. |
  | `subscription_sharing_user_not_eligible` (403) | *Not eligible*. Do not repeat the request or loop through OAuth. |
  | `subscription_sharing_usage_unavailable`, `…_user_unavailable` (503) | Temporary failure. Keep credentials and retry with bounded backoff. |
  | `subscription_sharing_invalid_user` (401) | *Needs reconnecting* after confirmed revocation or a terminal refresh error. |
  | `chatpass_v2_scope_not_authorized`, `chatpass_v2_invalid_authorization_context` (403) | *Plan usage off* or a configuration error. Do not retry. |
  | `subscription_sharing_unsupported_capability` (400) | Builder defect. Read `error.param`, and drop hosted search when it names that tool. |
  | `subscription_sharing_route_not_supported` (403) | Builder defect. Fix the method and endpoint. |

### Branding

[UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines) · [Website](https://developers.openai.com/siwc/website#1-add-the-sign-in-button)

- The approved label is **Continue with ChatGPT** with the ChatGPT logo, in black or white. Add the `data-oai-siwc-button` attribute to each button. The guidelines include a one-time **You're using your ChatGPT plan** notice with a **Got it** action, the **Using ChatGPT plan** label, and a **Manage usage** link to `https://chatgpt.com/settings/usage`. These match FR-005 and FR-012.
- The docs require "approved OpenAI branding and assets" but give no download location (D4).

### Open release decisions

| ID | Decision | Owner | Needed by | Fallback |
| --- | --- | --- | --- | --- |
| D1 | Get written confirmation from OpenAI that a learner-run Fly VM using the VM transfer flow is eligible and does not count as "remotely hosted". Ask through the interest form or an OpenAI contact. | Maintainer | T012 | Ship local installs only, as this plan already allows. |
| D2 | Test admission from the Fly region with a real Plus or Pro account. | Maintainer | T013 | Move `primary_region` to an admitted region. |
| D3 | Ask OpenAI whether `force_reconsent=true` is confirmed for Plato. | Maintainer | T005 | Use `prompt=consent`. |
| D4 | Find the source of the approved ChatGPT logo and button assets. | Maintainer | T005 | None: FR-005 requires the logo, so T005 cannot be signed off without it. |
| D5 | Check hosted web search on the target model with a real account. | T003/T013 | T006 | Source-proposal fallback. |
| D6 | Confirm the host ID for the VM's next authorization. Recommended: the transfer command reads the VM's host ID over SSH and sends it in the local authorization. | Maintainer | T012 | Authorize with the computer's host ID and keep the VM's host ID on import. |

Live checks remain for T013: first registration, declined consent, refresh rotation, revocation, model listing, one streamed completion, a forced usage limit if possible, and admission from Fly.
