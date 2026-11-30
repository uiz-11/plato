# Feature Specification: Plato v1.1

**Feature Branch:** `codex/plato-v1-1-docs`

**Created:** 2026-11-29

**Status:** Draft

**Baseline:** [Plato v1 specification](../v1/spec.md)

Plato v1.1 lets learners build courses on an eligible ChatGPT plan and follow progress from the shell. In-app builds publish validated courses directly. The operator uses the same builder with the v1 release workflow.

## User Scenarios & Testing

### User Story 1 — Connect my ChatGPT plan (P1)

As a learner, I want to control whose ChatGPT plan a build uses.

- Grant plan usage and verify the active registration, usage link, and first-use notice.
- Sign in without granting plan usage and verify Plato offers a way to enable it later.
- Disconnect and verify a published course remains usable.

### User Story 2 — Request a course and follow it to publication (P1)

As a learner, I want to submit a request, follow its build, and open the course when it is ready.

- Submit two requests while connected. The second waits while the first builds, and the first course opens as *Ready* without a deploy.
- Submit a request while disconnected. The request is saved and can be built after connecting.
- Leave the shell during a build. The outcome is shown on return.

### User Story 3 — Continue an interrupted build (P1)

As a learner, I want to understand a pause and control when the build uses more of my plan.

- Hit a usage limit. The build keeps its place and waits for Continue or Cancel.
- Restore access to the original registration, then exercise a switch to a different one. Verify automatic recovery for lost access and explicit Continue before switching a build to the new plan.
- Restart during a build and verify completed work survives. A gate that exhausts its attempts offers start-over with a usage warning.

### User Story 4 — Build a course as the operator (P2)

As an operator, I want to build requests with my own ChatGPT connection and publish through the existing release process.

- Export a request and verify the app leaves it with the operator. Requests with active app builds are excluded from export.
- Build and publish the exported request through the v1 workflow. Verify that the learner can open the course.

## Requirements

### Functional Requirements

#### ChatGPT connection and plan usage

- **FR-001** — Keep the Plato passcode as the access gate. Make the ChatGPT connection available from every shell page. Support one active registration and let the learner select a saved registration or add another.
- **FR-002** — Use ChatGPT to authorize new or returning registrations. Explain what account details Plato receives and that using the plan requires permission. The connection provides no access to ChatGPT conversations. [OpenAI plan usage](https://developers.openai.com/siwc/token-sharing-open-source)
- **FR-003** — Show the connection state and its recovery action.

  | State | Behavior |
  | --- | --- |
  | *Not connected* | Offer to connect a ChatGPT plan. |
  | *Connected* | Identify the active registration and show the usage indicator. |
  | *Plan usage off* | Identify the registration and offer to enable plan usage. |
  | *Needs reconnecting* | Offer to reconnect the same registration. Temporary outages preserve the current connection state. |
  | *Not eligible* | Explain the restriction and offer to check again or switch. |

- **FR-004** — Allow switching from *Connected* or *Not eligible* and disconnecting whenever a registration is linked. Keep the active registration until the target is validated and grants plan usage. Cancelling sign-in leaves the active registration unchanged. A successful switch or disconnect pauses a running build. Before disconnecting, explain the pause and continued access to published courses. Stop using the session, attempt revocation where supported, and clear local tokens. If revocation is unconfirmed or unavailable, direct the learner to ChatGPT settings. [OpenAI accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- **FR-005** — Offer plan usage on the first shell visit and in Settings. Use the approved **Continue with ChatGPT** button and logo. Show a dismissible explanation of plan usage and where to manage it once, after plan usage is first enabled. When connected, show **Using ChatGPT plan** and link **Manage usage** to ChatGPT usage settings at each AI entry point. Otherwise, keep the entry points visible and offer the relevant remedy. [OpenAI UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines) · [ChatGPT usage settings](https://chatgpt.com/settings/usage)
- **FR-006** — Require a learner action to submit a request, build a saved request, continue, or start over. Automatic recovery of existing builds follows FR-011 and FR-013. Verify plan-usage permission before inference, select an available model automatically, and use the connected plan as the sole billing path. Send only information needed for the build. Learner progress, notes, and answers stay out of model inputs.

#### Requests, queue, and recovery

- **FR-007** — A request submitted while connected starts or queues a build. Otherwise, save it as *Not started* and explain how to build it later.
- **FR-008** — Run one app build at a time in submission order, including when the browser is closed. Each request can have one active build. A paused head blocks later builds. Pause the head with a reason if plan usage is unavailable.
- **FR-009** — Migrate v1 *Requested* to *Not started* and preserve prior outcomes. Today and Library show the build status for requests with an active build. The request is *Building* while it has an active build. Show a one-line reason for *Not built*.
- **FR-010** — Allow cancellation until publication commits. Warn that usage already spent still counts. Cancellation removes the build and restores *Not started* or the previous *Not built* outcome after a start-over. Offer start-over only after a gate exhausts its attempts, and warn that the new build uses the learner’s plan.
- **FR-011** — Show why a build paused and what the learner can do.

  | Reason | Recovery |
  | --- | --- |
  | Plan or app usage limit | Offer **Manage usage**. Require Continue before another plan request on the affected registration, even after reconnect or cancellation. If the limit persists, pause again. |
  | Access lost or registration ineligible | Offer the relevant connection action. Resume when the original registration is usable, provided it is waiting on access alone. |
  | Different active registration | Identify the registration that started the build. Require Continue before using the new plan. |
  | Extended outage or unsafe replay | Explain the interruption and require Continue. |

- **FR-012** — Use the same ChatGPT usage-limit message at all AI entry points. Explain that the limit may apply to the plan or Plato, make **Manage usage** primary, and omit reset estimates. Preserve learner input on failure and explain the available recovery action. [OpenAI errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
- **FR-013** — Recover automatically from a brief outage or restart when safe. Preserve completed steps, repeat at most the interrupted step, and log retries. A connection change alone leaves existing Continue requirements in place.

#### Progress and learning

- **FR-014** — Show active work across the shell and keep displayed progress monotonic. Notify the learner of pauses, publication, and failures in the shell, including on return from the player or after being away.
- **FR-015** — The build page shows the request, elapsed time, status, available actions, each stage’s status and result, current activity, and time since progress. Show when work stalls and explain the cause when known. Log problems, retries, and fixes in plain language without exposing credentials or account identifiers.
- **FR-016** — Update the build page live and announce status changes to screen readers. Keep the build page available after completion or failure. Published lessons, reviews, and checkpoints work independently of builds and the connection.

#### Shared builder and publication

- **FR-017** — The app and operator use the same stages and quality gates. Each gate passes before the next stage begins.

  | Stage | Gate |
  | --- | --- |
  | Key questions | Derive 3–5 answerable questions and identify topic policies. Decline unsuitable requests with a reason. |
  | Scope | Fit the time budget, cover each question, assign each concept to one lesson, and record exclusions and policy notes. |
  | Research | Prefer suitable learner-named sources, then authoritative, open-access, recent material. Balance sources for contested topics. |
  | Write | Pass structural validation. |
  | Check | Meet the v1 requirements for claim evidence, blind solving, editorial review, and desktop and phone display. |
  | Publish | Validate the exact artifact the app publishes. The operator uses the existing release CI gate. |

  [v1 publication rules](../v1/spec.md#publication-quality-and-topic-policies)

- **FR-018** — Limit each gate to three attempts. A gate that exhausts them or a decline during Key questions ends the build as *Not built* with a one-line reason.
- **FR-019** — Persist progress and activity after each model request or tool use. The CLI reports the same stages and activity.
- **FR-020** — Publish an in-app course automatically after its final gate. Once it can be opened, show *Ready* for the course, *Done* for the build, and *Published* for the request.
- **FR-021** — Provide one CLI command to build a request using the operator’s separate connection. Keep the v1 export, publish, and not-built commands and release workflow. A request built by the operator stays *Not started* until its outcome ships. [v1 operator workflow](../v1/plan.md#operator-workflow)
- **FR-022** — Allow one owner per request. Export reserves available requests and excludes requests with an active app build. Show the operator reservation in Today and Library and keep the app build action unavailable while the reservation holds. Publication or a *Not built* outcome resolves the request.

### Key Entities

- **Registration** — A ChatGPT account and workspace authorization.
- **Course request** — Learner input, its outcome, and the app or operator reservation while work is active.
- **Build** — One run of the stages, with saved steps and activity that support resuming it.

## Success Criteria

### Measurable Outcomes

- **SC-001** — Connection controls identify the active account. Every connected AI entry point offers a direct route to ChatGPT usage settings. The first successful plan-enabled sign-in shows the notice. Later sign-ins skip it.
- **SC-002** — With an eligible connection, two valid app requests run in order with at most one build running. A successful app build produces a *Ready* course with zero operator actions or deploys.
- **SC-003** — For each interruption, recovery preserves every completed step and repeats at most the step that was in progress. A usage-limited build starts no new model requests until the learner continues. Switching accounts starts no new model requests for that build on the new account until the learner continues.
- **SC-004** — The build page shows all six stages and an activity entry for each completed build step. A gate that fails all three attempts ends with a one-line *Not built* reason. The build page announces status changes to screen readers, while the player defers build notices until the learner returns to the shell.
- **SC-005** — Exporting a request first blocks an app build. Starting the app build first excludes the request from export. If both workflows try to claim an eligible, unclaimed request at the same time, exactly one succeeds.
- **SC-006** — A learner can complete the lessons and checkpoints of a published course and take its scheduled reviews with zero ChatGPT usage from those learning activities.

## Assumptions

- Plato serves one learner on an open-source installation they run themselves. Course building is the only AI feature. Notifications stay inside the app.
- Verify deployment eligibility before offering the self-hosted VM flow. Use local authorization and secure session transfer, and disclose the limits on host-specific attribution and revocation. [OpenAI self-hosted VM guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
