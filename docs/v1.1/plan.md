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

Stage and check the exact course under a separate persistent content root. Reuse audit evidence only for unchanged content; a blind solve stays valid when only citation or label markup changed (T016). Restrict display previews to authorized build content and isolate them from external requests. Bundle Chromium in the app image and run one display check at a time. Document the server memory needed for the app and one browser together.

Use noncolliding IDs across content roots. Learner progress is keyed by course ID, and neither the operator nor the app can see the IDs the other will mint, so both append a random suffix to a readable slug, such as `tides-7f3k`. `course:publish` adds it, and `content:check` rejects a newly published ID without one. Courses published before v1.1 keep their IDs. The app also checks the deployed catalog before it publishes, and the catalog refuses an ID listed in both roots. Publish into `PLATO_BUILT_DIR`, which defaults to `built/` beside the database on the same volume. Make the publication manifest the catalog visibility boundary and serialize its commit with cancellation. Recovery completes or discards an interrupted publication without making a partial course visible or duplicating an entry.

### Operator workflow and request ownership

Use one transactional ownership check for export, direct CLI claims, and app builds. Database triggers refuse an app build on a reserved request and a reservation on a request with an active app build, so of two racing claims exactly one commits. Protect operator API routes with the bearer gate. Repeated export or CLI startup can reuse a reservation. Release stops operator work before returning the request to the app.

After upgrading from v1, the operator runs export once to reserve requests already in progress. Keep operator credentials and checkpoints separate from the app. The shared builder hands the validated draft and audit evidence to the v1 release workflow. [v1 operator workflow](../v1/plan.md#operator-workflow)

### Live progress and notices

Use an authenticated shell event stream and refresh from persisted state on reconnect. Persist pending notices so they survive leaving the shell and are shown once across tabs. [Progress and learning requirements](spec.md#progress-and-learning)

### Deployment and restore

Plato runs on the learner's computer or on a server they run themselves. V1.1 retires the v1 Fly.io configuration (T012). Persist credentials, build work, and published courses alongside the database. Back up a consistent database and published catalog without credentials or unfinished work. Restore both before starting the runner. Missing credentials resolve to *Not connected*.

## Release record (T014)

Recorded 2026-12-06 on the maintainer's Mac (Node 26), with one real ChatGPT Plus/Pro account. Both builds ran against a production-mode standalone server on `localhost`, with its own database. Numbers come from `npm run build:report` (D1 in [decisions](decisions.md)). Token counts are a lower bound, because an interrupted request reports no usage. Request counts are approximate. The model that served each build was not recorded.

### Checks

- CI passed on 156fdcb (run 47755927982) and on the final commit of PR #87: unit tests, the Docker drill, and 168 e2e tests. The drill now also runs the display check in the image, with its own Chromium, on a fixture course: 63 items passed. `content:check` passed with no newly published course. A new e2e test confirms SC-006: a lesson, its reviews and the checkpoint send no model requests.
- SC-001 to SC-005 each map to passing e2e or unit tests from T002–T011. Untested paths: claim checks that find no checkable claim or confirm a quote missing from the source, blind solves where no option or two options are defensible, and a display check that fails inside a build.
- `npm run builder:eval` passes 11 of 11 scenarios.
- **Authorization scope** — Both connections were granted `chatgpt.tokens.use.direct`, and every model request used it.
- **Admission from the server (research D1)** — Not tested. No server was available, so v1.1 is verified for installs on the learner's computer only (D4).

### App build: "How do tides form?"

*Done* in 18 min 30 s, with no queue wait. A mini course: one module, two lessons, about 1,200 words, 16 exercises including a 4-exercise checkpoint, and 4 sources from NOAA, NASA and OpenStax. The audit's 11 claims are confirmed, and two sentences that no source confirmed were published labelled *uncertain*. Of the 22 brief body paragraphs (FR-028, so not headings or directive blocks), 7 cite a source, 13 are labelled general knowledge, and 2 are labelled uncertain. Editorial review found nothing that needed a change. The display check passed.

| Stage | Attempts | Model requests | Tokens | Time |
| --- | --: | --: | --: | --: |
| Key questions | 1 | 1 | 535 | 5 s |
| Scope | 1 | 1 | 1,122 | 13 s |
| Research | 1 | 6 | 120,183 | 1 min 28 s |
| Write | 2 | 12 | 175,302 | 5 min 24 s |
| Check | 3 | 87 | 872,305 | 11 min 20 s |
| Publish | 1 | 0 | 0 | 0 s |
| **Total** | | **about 107** | **1,169,447** (96% input) | **18 min 30 s** |

- **Write** — The first draft failed structural validation: `course.yaml` gave `keyQuestions` as an object, along with 155 other problems. The second draft passed.
- **Check** — Every failure was a claim check. Blind solving and review passed on every attempt.
  - Attempt 1 (131k tokens) found 70 problems: 62 claims that their source did not support, and 8 quoted passages that are not in the source text.
  - The first fix broke the format of 12 paragraphs, which the repair step restored within the attempt. Attempt 2 (511k) left 7 quoted passages that are not in the source text.
  - Attempt 3 (231k) passed, with the two claims marked *uncertain*.
- **Where usage goes** — The fix loop used about 548k tokens, 47% of the build, because each turn resends the growing history and the files it read. Claim checks used about 233k (20%), since each one includes the source text. Each attempt blind-solved all 16 exercises again, because every fix changed the lesson briefs that the exercises' hashes cover.
- **Judge consistency** — Problems fell from 70 to 7, and to 0 once the last two were labelled. No finding came back after a fix cleared it.

### CLI build: "What is compound interest?"

*Not built* after 11 min 13 s and 568,511 tokens across about 58 model requests.

- **Stages** — Key questions, Scope and Research passed on their first attempt, using 556, 1,178 and 62,259 tokens. Write passed on its second attempt and used 366,668 tokens; its first draft had the same `keyQuestions` error as the app build. Check used 137,850 tokens over three attempts.
- **Check** — Attempts 1 and 2 failed on editorial review: no pointer to personalized financial advice, then a loose explanation of the formula. Fixes cleared both.
- **Judge consistency** — The review was inconsistent between attempts. The first fix changed only `course.yaml`, yet attempt 2's review flagged the formula explanation, which attempt 1 had passed unchanged.
- **Failure** — Attempt 3 then ran the display check for the first time, and it failed on the phone. The brief wrote amounts such as "5% of $100 is $5", and the renderer read the text between the two `$` signs as math. The result is an unbreakable span 167 px wider than the column.
- **Recovery** — The build was stopped with Ctrl-C during Check and run again. It resumed and repeated only the interrupted blind solve. The terminal showed the same stages and activity as the app.

Publication through `course:publish` was not exercised. T015 does it (D5).

### Findings carried forward

- T015: stop reading currency as math, run the display check on every Check attempt, state the `keyQuestions` shape in the prompts, and log the model.
- T016: ground Write in the source text, scope fixes to the files a finding names, and keep blind solves whose visible text is unchanged.
- Review findings can appear on text an earlier attempt passed. One build per course cannot measure how much the judges vary between runs.
- The untested Check paths listed under Checks.
- When a CLI build ends *Not built*, the CLI deletes its workspace, so a start-over begins at Key questions. The app keeps the workspace (FR-010).
- Rarely, an axe check reports `document-title` while a page's `<title>` is momentarily missing (journey-2 in CI, journey-7 locally at 1 in 50). The cause is not known yet.

## Real builds after T016 (T016, T015)

Run once each on 2026-12-07 on `main` at dfb53da (D13, D20), on the maintainer's Mac against the T014 app database, with the model gpt-6.2-sol for every step. Numbers come from `npm run build:report`; paragraph counts are of brief body paragraphs (FR-028).

### App build: "How do tides form?" (T016)

*Done* in 18 min 59 s with no interruption: 89 model requests, 836,115 tokens (787,039 input). Every T016 target was met.

| Measure | Target | This build | T014 |
| --- | --- | --: | --: |
| Check attempts | at most 2 | 2 | 3 |
| Check tokens | at most 436k | 255,497 | 872,305 |
| Build tokens | at most 877k | 836,115 | 1,169,447 |
| Paragraphs citing a source, not labelled uncertain | at least 7 | 10 | 7 |
| Paragraphs labelled uncertain | at most 4 | 2 | 2 |

- Of 28 paragraphs, 16 are general knowledge (T014: 13 of 22). Both uncertain labels are code's, for blocks without a passage. The claims audit has 39 confirmed and 4 labelled uncertain, and the display check passed.
- **Write** took 3 attempts and 535,590 tokens (T014: 2, 175,302), leaving 41k under the build target. The first draft had `recallPrompts` as strings among 171 problems; the second left an analogy unreferenced.
- **Check** failed its first attempt on 13 problems, the first an unsupported claim.

### CLI build: "What is compound interest?" (T015)

*Not built* after 10 min 40 s: 30 model requests, 520,515 tokens. Key questions, Scope and Research passed first time; Write failed its three attempts (475,167 tokens). Nothing was published, and the build was not run again. T015 stays unchecked.

- Attempt 1, 86 problems, and attempt 2, 18: guessed key names and shapes, such as an unknown `slug`, missing keys, and links without `adds`, `minutes` or `level`.
- Attempt 3, 5 problems, all in plain-text fields: four `\$` and one formula. They surfaced only once the files matched the schema, with no attempt left.
- One step of the second attempt's fix was retried after a temporary failure to reach ChatGPT; it used no gate attempt.
- **Fix** — the prompts now show the YAML's shape (D21), and code unescapes dollars in plain text (D22).

### CLI build run again (T015)

Run once on 2026-12-07 on `main` at fe531f1, after D21 and D22. It published `compound-interest-1rg9` without interruption: *Done* in 14 min 14 s, 60 model requests, 364,973 tokens, model gpt-6.2-sol. `content:check` passed with 1 newly published course, left uncommitted (D2), and the display check passed.

| Stage | Attempts | Model requests | Tokens |
| --- | --: | --: | --: |
| Key questions | 1 | 1 | 555 |
| Scope | 1 | 1 | 1,165 |
| Research | 1 | 3 | 37,854 |
| Write | 2 | 8 | 117,554 |
| Check | 3 | 47 | 207,845 |
| Publish | 1 | 0 | 0 |

- **Write** — The first draft failed on one problem, two accepted answers that are the same number (`1,051.16` and `1051.16`). No key was unknown or missing, and code removed no backslash.
- **Check** — Two attempts failed on editorial review findings, fixed by the third. The claims audit has 13 confirmed, no exercise is unresolved and no finding is left open.
- Of 22 brief paragraphs, 4 cite a source, none is labelled uncertain, and 18 are general knowledge.
