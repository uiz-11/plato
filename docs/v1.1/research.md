# Research: Plato v1.1 Provider Findings

**Task** — T001 · **Plan** — [Implementation plan](plan.md) · **Spec** — [Plato v1.1](spec.md)

**Reviewed** — 2026-11-30, from OpenAI's published Sign in with ChatGPT docs ([full export](https://developers.openai.com/siwc/llms-full.txt)) and one [live check](#live-probe-2026-11-30) with a real account.

## Eligibility and deployment

- ChatGPT plan usage is available to all open-source apps. The docs cover "open-source and locally hosted apps". Paid or remotely hosted apps must complete OpenAI's [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/). [Overview](https://developers.openai.com/siwc/token-sharing-open-source) · [Quickstart](https://developers.openai.com/siwc/quickstart)
- **Decision** — Plato on a separate server the learner owns and runs, such as a machine on their home network, uses OpenAI's [self-hosted VM flow](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms), which is written for "an open-source app on a remote virtual machine". The flow applies to any machine other than the one running the browser, because the `127.0.0.1` callback reaches only the browser's machine. The learner is the only user of the server. Plato is not offered as a hosted service, so the interest form for "paid or remotely hosted" apps does not apply, and Plato needs no separate approval from OpenAI.
- Plan usage requires a ChatGPT Plus or Pro plan. Plus has a five-hour usage limit shared across every app that uses the plan, Plato included. Pro has no five-hour limit. [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions#tracking-usage)
- Admission can return `403` when a policy such as the permitted serving region blocks the request. Requests from the server's network location have to be checked against a live account (D1). [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery#before-a-stream-opens)
- A transferred session has no host-specific usage attribution, and its plan access cannot be revoked remotely. The spec already says this.

## Authorization

These findings confirm the plan's [ChatGPT connection](plan.md#chatgpt-connection) design and add the following details. [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)

- **Endpoints** — The authorize endpoint is `https://auth.openai.com/api/accounts/authorize`, the token endpoint `…/api/accounts/oauth/token`, the issuer `https://auth.openai.com`, and the JWKS `…/.well-known/jwks.json`. Load the revocation endpoint from `https://auth.openai.com/.well-known/openid-configuration`. Production needs outbound access to `auth.openai.com` and `api.openai.com`.
- **First registration** — Send `client_id=dynamic_agent_client`, `agent_name_hint=Plato`, and `ext_agent_host_id`. The callback returns the issued `oaiapp_…` client ID. Reauthorization uses the issued ID with `id_token_hint` and `login_hint`, omits `agent_name_hint`, and rejects a callback that returns a different client ID. No client secret is used.
- **Host ID** — Persist one `urn:uuid:<v4>` per host before its first sign-in. A JWK thumbprint is recommended but optional, and OpenAI does not verify the key.
- **Request parameters** — Send the scopes `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, `resource=https://api.openai.com/v1`, `response_type=code`, S256 PKCE, a fresh `state`, and a fresh `nonce`.
- **Redirect** — Use `http://127.0.0.1:<port>/auth/callback`, never `localhost`. Only the port may change between sign-ins. Plato's passcode gate (`proxy.ts`) does not exempt this path yet; T003/T005 adds the exemption and authenticates the route by OAuth state.
- **Validation** — Check the ID token's signature, issuer, audience (the issued client ID), expiry, and nonce. Key identity on `sub` plus the client ID. ID tokens carry no workspace claim: OpenAI binds each issued client ID to one user and the workspace chosen at registration, so the client ID alone separates two workspaces of one person, and migration 0004 drops T002's `workspace_id`. Plan usage is on only when the token response grants `chatgpt.tokens.use.direct`. `error=access_denied` stops the attempt without a code exchange.
- **Tokens** — Access tokens last one hour. Refresh tokens last 30 days and rotate on every refresh. Refresh with the issued client ID and `resource`, and omit `scope`. `invalid_grant`, `refresh_token_reused`, and related codes mean the token is unusable: clear it and reauthorize with the saved client ID.
- **Disconnect** — Revoke the refresh token by form POST. An empty `200` means success, including for an already-invalid token. Retry network failures and `5xx` with backoff, and keep the account, client, and host mapping. OpenAI does not notify the app when a learner disconnects it in ChatGPT settings, so Plato learns of it only from a failed request or refresh.
- **Server transfer** — The server keeps its own host ID, and the transfer command sends that ID in the local authorization, as the guide's "use its own host ID" instruction requires. Plato copies the issued client ID, tokens, and metadata over SSH, and from then on only the server refreshes. Because refresh tokens rotate, the computer that authorized must not keep or refresh the transferred session.

## Responses behavior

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

## Web search

[Web search guide](https://developers.openai.com/api/docs/guides/tools-web-search) · [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

- The plan-usage docs say only that web search "remains subject to model and account/workspace policy". They neither list it as unsupported nor promise it.
- On the standard API, the tool is `{"type": "web_search"}`, with `tool_choice: "required"` when a search must run. It accepts `filters.allowed_domains` (up to 100), `external_web_access`, and `search_context_size`. Citations arrive as `url_citation` annotations, and `include: ["web_search_call.action.sources"]` returns every URL consulted. Search context is capped at 128k tokens.
- OpenAI recommends background mode for long searches, but plan usage rejects `background`. Research therefore runs as several short streamed requests.
- **Confirmed on a live account** — Hosted `web_search` works on plan usage with `gpt-6.2-sol`, including `tool_choice: "required"`, `filters.allowed_domains`, and `include: ["web_search_call.action.sources"]`. Research can use hosted search, with the source-proposal fallback kept for accounts or models that refuse it (`subscription_sharing_unsupported_capability`).
- A search request used 15,000–19,000 input tokens, compared with 36 tokens for a plain request. Research should keep the number of searches small.
- Cited URLs can carry `?utm_source=openai`. Remove that parameter before recording a course source.

## Branding

[UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines) · [Website](https://developers.openai.com/siwc/website#1-add-the-sign-in-button)

- The approved label is **Continue with ChatGPT** with the ChatGPT logo, in black or white. Add the `data-oai-siwc-button` attribute to each button. The guidelines include a one-time **You're using your ChatGPT plan** notice with a **Got it** action, the **Using ChatGPT plan** label, and a **Manage usage** link to `https://chatgpt.com/settings/usage`. These match FR-005 and FR-012.
- **Assets** — OpenAI's docs pages serve the approved logo as SVG files, with no separate download page:
  - `https://developers.openai.com/assets/siwc/sign-in-buttons/chatgpt-logo-black.svg`, for the white button
  - `https://developers.openai.com/assets/siwc/sign-in-buttons/chatgpt-logo-white.svg`, for the black button

  Each is 21 × 21 px. Vendor both files into `public/` instead of linking to OpenAI's site.
- **Button styling** — The approved buttons on the [website guide](https://developers.openai.com/siwc/website#1-add-the-sign-in-button) are 45 px tall and 242 px wide (shrinking to fit), with a 12 px corner radius, 20 px side padding, a 12 px gap between logo and label, and a 15 px label at weight 500. The black button is `#000` with white text and the white logo. The white button is `#fff` with black text and the black logo. OpenAI's font is "SIWC Inter", which is not published, so fall back to Plato's sans-serif font.

## Open release decisions

| ID | Decision | Owner | Needed by | Fallback |
| --- | --- | --- | --- | --- |
| D1 | Test admission from the server with a real Plus or Pro account. | Maintainer | T014 | Ship installs on the learner's computer only. |

T014 still needs a forced usage limit, if possible, and admission from the server (D1).

## Live probe (2026-11-30)

The maintainer ran a one-off probe script on their own computer with a real ChatGPT account.

- **Sign-in** — Dynamic registration and the code exchange succeeded on `http://127.0.0.1:1455/auth/callback`, and the grant included `chatgpt.tokens.use.direct`.
- **Models** — The catalog listed ten models, first `gpt-6.2-sol`, then `gpt-6.2-astra` and `gpt-6.1-terra`. The rest are older `gpt-6` and `gpt-5.6` models.
- **Inference** — A plain streamed request completed in 1.9 seconds, ending with `response.completed`. The stream also sent a `response.metadata` event, which the docs do not describe, so the transport must ignore unknown event types.
- **Web search** — Both search requests completed in 8–11 seconds with a `web_search_call` and one `url_citation` each.
- **Request IDs** — No response carried an `x-request-id` header. OpenAI's token-exchange example reads `openai-request-id`, then `x-request-id`, so T003 records that header when present and falls back to the `response.id` from `response.created`.
- **Not yet exercised** — Declined consent, refresh rotation, revocation, a usage limit, and admission from the server.
