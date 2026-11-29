# v1.1 spikes (2026-11-27)

Throwaway checks for the [v1.1 technical design](../docs/v1.1/technical-design.md). Not production code.

## 1. Runner, event bus and SSE in Next 16.4.6 — done

Temporary routes and an instrumentation hook, now removed. Results:

| Check | Result |
|---|---|
| Module state shared between `instrumentation.ts`, a Route Handler and a Server Component (standalone build) | **No.** Three separate module instances. Only `globalThis` is shared. |
| Loops started | One under `next start`. `next build` started none. |
| Dev: editing a module the loop imports | Routes and pages reload. `register()` does **not** re-run, so the loop keeps running old code until restart. |
| SSE from a Route Handler | Events arrive live, one per second. No buffering, and no gzip even with `Accept-Encoding: gzip`, when sent with `Cache-Control: no-cache, no-transform`. |
| SSE through Fly's proxy | Not tested: it needs a deploy. |

**Design impact:** the runner and bus must live on `globalThis` (TDD D13, §6.4). In dev, restart after changing builder code.

## 2. Chromium memory — done

[`chromium/`](chromium/): the app image plus Playwright's headless shell. The display check ran on the fixture courses with `--memory` limits (Docker on arm64). Peak is cgroup `memory.current`, page cache included. Each check ran its own Next server and Chromium.

| Course | Items | Peak (1 GB limit) | Under a 384 MB limit |
|---|---|---|---|
| leap-years | 17 | 390 MB | passed (328 MB) |
| how-encryption-works | 63 | 417 MB | passed (357 MB) |

About 0.6 MB per item. A 12-lesson course (about 200 items) would peak at roughly 500 MB, so it fits a 1 GB VM with room to spare. Use Playwright's headless shell, not Debian's `chromium`.

## 3. Builder context size — estimate from real files

The worked example lesson written by an agent is 20 KB (YAML 13.8 KB, brief 6.1 KB), about 5–6k tokens. A 12-lesson course is about 240 KB, or roughly 65k tokens of `write_file` output.

| Shape | Input tokens per build (rough) | Context per request |
|---|---|---|
| As drafted: one conversation per stage, kept across attempts | 5–15M | Write grows past 100k; Research overflows once a few fetched pages stay in history |
| Fresh context per lesson and per attempt, tool output paged, Check run by code | 1–1.5M | under about 40k |

**Design impact:** use the second shape (review findings 1–2 on the builder). Measure the real numbers with spike 4.

## 4. ChatGPT plan usage — done (loopback sign-in, one Plus account)

| Check | Result |
|---|---|
| Sign-in with `dynamic_agent_client` | **Works.** All six scopes granted, including `chatgpt.tokens.use.direct`. |
| Refresh | 200. The refresh token rotates. Fields: `access_token`, `token_type`, `expires_in`, `scope`, `id_token`, `earliest_refresh_at`, `refresh_token`. |
| `GET /v1/models` | `{ models: [...] }`, 10 listed (`gpt-6.2-sol` first). Each entry has `context_window`, `max_context_window`, `supports_search_tool`, `web_search_tool_type` and `supports_parallel_tool_calls`, so the model can be chosen and limits read at run time. |
| `system` item, `temperature` | 400 before the stream, with `{"detail": "…"}` and **no `error.code`**. |
| `developer` item, `include: ["reasoning.encrypted_content"]` | Accepted |
| Function tools | Both a **flat `tools` array** and `{type: "namespace"}` accepted. The `additional_tools` input item as guessed is rejected (`missing_required_parameter`). |
| 3-turn tool loop, with history replayed in `input` | Works. The model produced no reasoning items here, so replaying encrypted reasoning is still untested. |
| Hosted search | `{type: "web_search"}` works, with cited URLs. `web_search_preview` gets a 400. With search, `response.completed` carried an **empty `output`**, so collect items from `response.output_item.done`. One search call used 8,485 input tokens. |
| One lesson-sized write | 5.5k input, 4.8k output tokens (224 reasoning). **98 s.** |
| Paste-back, reused refresh token | Not run |

**Design impact:**
- Map errors from `{detail}` bodies by HTTP status as well as from `error.code`.
- Build output from `output_item.done` events.
- Use flat tools.
- Read `context_window` from the models list.
- Expect about 20 minutes of pure generation for Write on 12 lessons, before any fixes.
- Plan usage as a share of the five-hour limit isn't measurable from the API. Check ChatGPT's usage page.

### How to run it

[`chatgpt/spike.ts`](chatgpt/spike.ts). You sign in yourself in the browser. Tokens stay in `chatgpt/.creds.json` (0600, gitignored) and are never printed.

```bash
node spikes/chatgpt/spike.ts login            # loopback sign-in on 127.0.0.1:1455
node spikes/chatgpt/spike.ts login --paste    # paste-back flow (R20)
node spikes/chatgpt/spike.ts probe            # writes chatgpt/report.json
```

`probe` records:
- refresh rotation;
- the models list shape;
- whether `system` items and `temperature` are rejected;
- `include: ["reasoning.encrypted_content"]`;
- which tool shape is accepted (flat, `namespace`, `additional_tools`);
- a 3-turn tool loop with history replayed;
- hosted web search (`web_search`, `web_search_preview`);
- the usage of one lesson-sized write.

Set `SPIKE_REUSE=1` to also test reusing a replaced refresh token, which may force a new sign-in. When done, delete `.creds.json` and remove Plato in ChatGPT settings.

Questions only OpenAI can answer:
- Is `dynamic_agent_client` open to self-hosted open-source apps?
- Does a self-hosted Plato on a server count as "remotely hosted"?
- Is paste-back acceptable?
