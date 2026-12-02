# Feature Specification: Plato v1.1

**Feature Branch:** `codex/plato-v1-1-implementation-plan`

**Created:** 2026-11-29

**Status:** Draft

**Baseline:** [Plato v1 specification](../v1/spec.md)

**Input** — Plato v1.1 lets the learner connect an eligible ChatGPT plan and use it to build a course from a request. The learner can keep using Plato while a build runs, follow its progress from the shell, and open the validated course as soon as it publishes. The app and the command-line operator use the same course builder. Published lessons, reviews, and checkpoints continue to work independently of the ChatGPT connection.

## User Scenarios & Testing

### User Story 1 - Connect my ChatGPT plan (Priority: P1)

As a learner, I want to choose whether Plato can use my ChatGPT plan and see which account is active so I can control whose usage a build consumes.

**Why this priority** — The learner has to authorize plan usage before a course can be built in the app.

**Independent test** — Connect a test account from the shell. Exercise cancelled consent, sign-in without plan usage, and granted plan usage. Verify the active account and usage controls, then disconnect and open a published fixture course.

**Acceptance Scenarios**

1. **Given** the learner has never enabled plan usage in Plato, **when** they select a ChatGPT account and workspace and grant plan usage, **then** Plato shows the active account, a plan usage indicator, and a dismissible first-use notice.
2. **Given** the learner signs in but declines plan usage, **when** they return to Plato, **then** the account is shown as _Plan usage off_ and the learner can grant permission later.
3. **Given** the learner disconnects ChatGPT, **when** they open a previously published course, **then** its lessons, reviews, and checkpoints remain usable with the Plato passcode.

### User Story 2 - Request a course and follow it to publication (Priority: P1)

As a learner, I want to submit a request, see where the build stands, and open the course when it is ready.

**Why this priority** — This is the first AI feature and removes the operator handoff from in-app requests.

**Independent test** — With a test connection and known build results, submit two requests. Verify that the second waits while the first runs and starts after the first publishes.

**Acceptance Scenarios**

1. **Given** an in-app build is running, **when** the connected learner submits another request, **then** the second build is _Queued_ and Today and Library show the build statuses for both requests.
2. **Given** an in-app build is at Publish, **when** the final gate passes and the course is available, **then** the build is _Done_, its request is _Published_, and the _Ready_ course opens without an operator action or deploy.
3. **Given** the connection is in a state other than _Connected_, **when** the learner submits a request, **then** Plato saves it as _Not started_ and explains the connection action needed to build it later.
4. **Given** the learner is studying in the player or has left the app, **when** a build pauses, publishes, or ends as _Not built_, **then** the update is shown the next time they visit the shell.

### User Story 3 - Continue an interrupted build (Priority: P1)

As a learner, I want to know why a build paused and continue from saved work so I can control when it uses more of my plan.

**Why this priority** — Builds can encounter usage limits, account changes, outages, and restarts during normal use.

**Independent test** — Interrupt a seeded build after at least one completed step. Exercise a usage limit, a same-account reconnect, an account switch, and a restart. Verify the work and activity log that remain after each recovery.

**Acceptance Scenarios**

1. **Given** a build hits a usage limit, **when** it pauses, **then** it retains its queue position and offers **Manage usage** as the primary action. Plato waits for the learner to continue or cancel.
2. **Given** a build has paused for lost access, **when** the learner reconnects the original account, **then** the build continues automatically. A different account requires the learner to continue explicitly before the build uses its plan.
3. **Given** Plato restarts during a step that is safe to repeat, **when** the build recovers, **then** it retains the completed steps, repeats at most the interrupted step, and records the retry.
4. **Given** a gate has failed on its third attempt, **when** the learner opens the failed build, **then** Plato gives a one-line reason and offers start-over. If the learner chooses that action, Plato explains the fresh plan usage before beginning again at Key questions.

### User Story 4 - Build a course as the operator (Priority: P2)

As an operator, I want to run the same builder from the command line so I can use my own ChatGPT connection and keep the existing publication process.

**Why this priority** — The operator and app need the same quality gates, while responsibility for a request stays with one of them at a time.

**Independent test** — Export a request, run it through the command-line builder with a deterministic connection, and verify that the app cannot build it until the operator resolves the request.

**Acceptance Scenarios**

1. **Given** the operator exported a request, **when** the learner tries to build it in the app, **then** the app leaves it with the operator until publication, a _Not built_ outcome, or explicit release.
2. **Given** an app build is queued, running, or paused, **when** the operator exports requests, **then** that request is excluded.
3. **Given** an operator build passes its gates, **when** the operator deploys the course through the v1 release process, **then** the request becomes _Published_ and the learner can open the course. The operator can verify the same stages and activity in the terminal as the app shows for an in-app build.

### Edge Cases

- Cancelling initial authorization leaves Plato _Not connected_. Cancelling an account switch preserves the active account.
- A queued build pauses at the front of the queue if the connection is unavailable. A paused build blocks the builds behind it.
- A stall can occur without a pause. A stage retry shows _Fixing_, and the build’s displayed progress stays at least where it was before the retry.
- If the usage limit still applies when the learner continues, the build pauses again immediately.
- A request submitted while the active registration has an observed usage limit is queued and shows the usage-limit message. It pauses for the limit when it reaches the front.
- Cancelling a start-over restores the previous _Not built_ reason. A decline during Key questions does not offer start-over.

## Requirements

### Functional Requirements

#### ChatGPT connection and plan usage

- **FR-001** — The Plato passcode MUST continue to protect the app. The ChatGPT connection MUST be available from every shell page and used only for AI work. Plato MUST support one active account and workspace at a time. The learner can select a saved registration or add another.
- **FR-002** — Connecting a new account or workspace MUST take the learner to ChatGPT to choose the account and workspace and grant permissions. Before connecting, Plato MUST explain that it receives basic account details such as email and profile and can request permission to use the plan. The connection provides no access to ChatGPT conversations. [OpenAI plan usage](https://developers.openai.com/siwc/token-sharing-open-source)
- **FR-003** — Plato MUST present the connection state and its recovery action.

  | State                | Behavior                                                                                                                                                                 |
  | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | _Not connected_      | Offer to connect a ChatGPT plan.                                                                                                                                         |
  | _Connected_          | Show the active account and the plan usage indicator.                                                                                                                    |
  | _Plan usage off_     | Show the account and offer to grant plan usage in ChatGPT.                                                                                                               |
  | _Needs reconnecting_ | Explain that ChatGPT no longer accepts the account session and offer to reconnect the same account. A temporary network failure preserves the existing connection state. |
  | _Not eligible_       | Explain that ChatGPT refused usage for the account, workspace, or policy when Plato tried the plan. Offer to check again or switch accounts.                             |

- **FR-004** — A learner can switch from _Connected_ or _Not eligible_ and can disconnect whenever an account is linked. The current account MUST remain active until the new registration is validated and grants plan usage. Successful switching or disconnecting MUST pause a running build. Before disconnecting, Plato MUST explain the pause, continued access to published courses, and how to remove the app’s grant from ChatGPT settings. On disconnect, Plato MUST stop using the session, attempt revocation where supported, and clear local tokens. If revocation is unavailable or unconfirmed, direct the learner to ChatGPT settings. [OpenAI accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- **FR-005** — Plato MUST offer plan usage on the first shell visit and in Settings, using the approved **Continue with ChatGPT** branding and logo. The first time the learner enables plan usage, Plato MUST show a dismissible notice explaining that eligible work uses their plan and that they can manage usage in ChatGPT settings. While _Connected_, each AI entry point MUST show **Using ChatGPT plan** with **Manage usage** linking to [ChatGPT usage settings](https://chatgpt.com/settings/usage). In every other connection state, entry points MUST stay visible and offer the appropriate remedy. When Plato runs on a server, ChatGPT cannot return to it, so every action that opens ChatGPT MUST instead explain how to connect from the learner's computer and transfer the session. [OpenAI UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines)
- **FR-006** — Every in-app build MUST start with a learner action. The AI entry points are submitting a request, building a saved request, continuing a paused build, and starting over. An existing build can recover automatically under FR-011 and FR-013. Plato MUST verify granted plan-usage permission before inference. Plato selects an available model automatically and uses the connected plan as its sole billing path. Plato MUST send only the data needed to build the course. This excludes learner progress, notes, and answers.

#### Requests, queue, and recovery

- **FR-007** — Sending a v1-style free-text request while _Connected_ MUST start or queue a build. Otherwise Plato MUST save the request as _Not started_, explain how to enable building, and allow the learner to build the saved request later.
- **FR-008** — Plato MUST run one in-app build at a time, in the order the builds were submitted. A request can have at most one active build. A paused build keeps its place and blocks later builds. If a queued build reaches the front when the connection is outside _Connected_, Plato MUST pause it and show the reason.
- **FR-009** — Existing requests that were _Requested_ in v1 MUST appear as _Not started_. Previously _Published_ and _Not built_ requests retain their outcomes. Today and Library MUST show the build status for requests with a _Queued_, _Building_, or _Paused_ build. The request status in each case is _Building_. A _Done_ build changes the request to _Published_ and lets the learner open the course. A _Not built_ build changes the request to _Not built_ and shows a one-line reason.
- **FR-010** — A learner MUST be able to cancel a queued, running, or paused build until publication commits. Before cancelling, Plato MUST warn that usage already spent still counts. Cancellation discards the build, prevents it from later publishing, and restores the request to _Not started_ or, for a start-over, its previous _Not built_ status and reason. Plato MUST offer start-over only after a gate uses all its attempts. A start-over MUST keep the stages that passed and begin at the failed stage with fresh attempts; it begins at Key questions when that stage was Key questions or Publish, or the failed build's work is gone. Before a start-over begins, Plato MUST tell the learner where it begins and that it will use their plan again.
- **FR-011** — Plato MUST give each paused build a reason and a recovery action.

  | Reason                                                           | Recovery                                                                                                                                                                                                                                                                                                   |
  | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Plan or app usage limit                                          | Offer **Manage usage** and wait for the learner to continue or cancel. If the limit persists when they continue, pause again immediately. Reconnecting or cancelling the paused build leaves the usage limit in place. Require Continue before sending another model request on the affected registration. |
  | Disconnected, permission off, or access lost                     | Connect, grant plan usage, or reconnect. Resume automatically when the original account is usable again.                                                                                                                                                                                                   |
  | Account or workspace ineligible                                  | Check again or switch accounts. Resume automatically if the original account becomes eligible.                                                                                                                                                                                                             |
  | Different account active                                         | Identify the account that started the build. Wait for the learner to continue explicitly before using the new plan.                                                                                                                                                                                        |
  | Extended outage or interrupted step requiring approval to repeat | Explain the interruption and wait for the learner to continue.                                                                                                                                                                                                                                             |

- **FR-012** — When plan usage reaches a limit, all AI entry points MUST use the same message. Keep the ChatGPT identity visible if the message is compact. Explain that the limit may apply to the plan or to Plato, make **Manage usage** the primary action, and omit reset-time estimates. Continue and cancel remain available for existing paused work. For any AI failure, Plato MUST keep the learner’s input and explain the available recovery action. [OpenAI errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
- **FR-013** — A brief outage is one where temporary failures clear within 2 minutes of bounded retries. A longer outage pauses the build as an extended outage under FR-011. If a brief outage or restart interrupts a _Building_ build, Plato MUST resume automatically when it can continue safely. Plato MUST retain completed work, repeat at most the interrupted step, and log every retry. If replay requires approval, Plato MUST pause until the learner continues. An existing _Paused_ build follows its recovery rule in FR-011. Changing the active registration alone does not clear a requirement for Continue.

#### Progress and learning

- **FR-014** — Every shell page MUST indicate queued, running, or paused work. Displayed progress MUST never go backward within a build. Plato MUST notify the learner in the shell when a build pauses, publishes, or ends as _Not built_. If the learner is in the player or away, Plato MUST show the update on their next visit to the shell.
- **FR-015** — The build page MUST show the request, elapsed time, status, available actions, each stage and its status, stage results after passing, current activity, and the time since progress. If a running build makes no progress for 5 minutes, it has stalled, and the page MUST say so and give the cause when known. The activity log MUST describe the steps, problems, retries, and fixes in plain language without exposing credentials or account identifiers.
- **FR-016** — The build page MUST update live, announce status changes to screen readers, and remain available after completion or failure. Published lessons, reviews, and checkpoints MUST work independently of the connection and any running builds.

#### Shared builder and publication

- **FR-017** — The app and operator MUST use the same builder with six ordered stages. Each stage MUST pass its gate before the next starts. Two builds of the same request can differ in wording or outline while meeting the same rules.

  | Stage         | Gate                                                                                                                                                                                      |
  | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Key questions | Derive 3–5 specific, self-contained, answerable questions and identify applicable topic policies. The stage can decline the request with a one-line reason.                               |
  | Scope         | Fit the time budget, cover each question, assign each concept to one lesson, and document scope exclusions and policy notes.                                                              |
  | Research      | Prefer suitable learner-named sources, then authoritative, open-access and recent material. Balance sources for contested topics.                                                         |
  | Write         | The draft passes structural validation.                                                                                                                                                   |
  | Check         | Claims evidence, blind-solve results, editorial review, and desktop and phone display checks pass under the [v1 publication rules](../v1/spec.md#publication-quality-and-topic-policies). |
  | Publish       | The app checks that the exact course it publishes passes all earlier checks. Operator publication retains the release CI gate.                                                            |

  On its third attempt, Check MUST publish what its fixes could not clear, marked, instead of failing: claims a source does not confirm are labelled uncertain in the lesson, exercises that fail the blind solve are shown with a note and never scored (not in the checkpoint score, the first review interval, or reviews), and open review findings are kept in the course audit. Format errors and checks that did not run still fail.

- **FR-018** — Each gate MUST have at most three attempts, including the first. Stages can be _Waiting_, _Running_, _Fixing_, _Paused_, _Passed_, or _Failed_. The build MUST end as _Not built_ when a gate fails its third attempt or Key questions declines the request. Plato MUST show the one-line reason.
- **FR-019** — The builder MUST persist progress and append to its activity log after each model request or tool use. The operator can see the same stage and log information in the terminal.
- **FR-020** — In-app builds MUST publish automatically when the Publish gate passes. Once the validated course is openable, Plato MUST show the course as _Ready_, the build as _Done_, and the request as _Published_. Publication requires no operator action or deploy.
- **FR-021** — The operator MUST be able to invoke the shared builder for a request with one command and use a ChatGPT connection separate from the app’s. The export, publish, and not-built commands MUST remain available. Operator publication uses the v1 PR, CI, and deployment workflow. The request stays _Not started_ while an operator-authored course is awaiting deployment. [v1 operator workflow](../v1/plan.md#operator-workflow)
- **FR-022** — A request MUST be built in only one place at a time. Export excludes requests that have a queued, running, or paused app build. Export reserves the requests it returns. Today and Library MUST show when a request is reserved by the operator. An exported request is unavailable to the app builder until the operator publishes it, marks it _Not built_, or explicitly releases it.

### Key Entities

- **ChatGPT connection** — The selected account and workspace, their authorization state, and whether Plato has permission to use the plan.
- **Course request** — A learner’s description and its visible status, plus the course that fulfils it if published.
- **Build** — One run against a request, with its origin, account, state, stage progress, and pause or failure reason when applicable.
- **Stage and gate** — One of six ordered parts of a build and the checks it must pass before the next starts.
- **Build step and activity log** — A step is one model request or tool use. The activity log records work and retries so the learner can follow a build and Plato can recover it.
- **Shell and player** — The shell contains all app pages outside the player. The player is where the learner runs sessions, lessons, reviews, and checkpoints.

## Success Criteria

### Measurable Outcomes

- **SC-001** — Connection controls identify the active account. Every connected AI entry point offers a direct route to ChatGPT usage settings. Repeated connections show the first-use notice exactly once after plan usage is first enabled.
- **SC-002** — With an eligible connection, two valid app requests run in order with at most one build running. A successful app build produces a _Ready_ course with zero operator actions or deploys.
- **SC-003** — For each interruption, recovery preserves every completed step and repeats at most the step that was in progress. A usage-limited build starts no new model requests until the learner continues. Switching accounts starts no new model requests for that build on the new account until the learner continues.
- **SC-004** — The build page shows all six stages and an activity entry for each completed build step. A gate that fails all three attempts ends with a one-line _Not built_ reason. The build page announces status changes to screen readers, while the player defers build notices until the learner returns to the shell.
- **SC-005** — Exporting a request first blocks an app build. Starting the app build first excludes the request from export. If both workflows try to claim an eligible, unclaimed request at the same time, exactly one succeeds.
- **SC-006** — A learner can complete the lessons and checkpoints of a published course and take its scheduled reviews with zero ChatGPT usage from those learning activities.

## Assumptions

- V1.1 serves one learner on an open-source Plato installation they run themselves. Course building is the only AI feature. Tutor chat, answer polishing, Plato-funded usage, and notifications outside the app are outside this release.
- Course content follows the v1 editorial policies and quality rules. The operator retains the existing release path. The app publication path is the v1.1 change.
- **Self-hosted authorization** — Plato on the learner's computer connects in the app. Plato on a separate server the learner runs uses OpenAI’s self-hosted VM flow, which authorizes on the learner's computer and transfers the session. Tell the learner that host-specific usage attribution and revocation are unavailable for transferred sessions. [OpenAI self-hosted VM guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)
- **Background builds and recovery** — Verify that a build can continue after the browser closes and retain completed steps across a restart. FR-013 and FR-015 define the brief-outage and stall thresholds. [OpenAI plan-usage limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- **Publication** — Verify that in-app publication exposes only the validated course, remains consistent after an interruption, and survives a deploy. Exercise concurrent operator export and app start to confirm that each request has one owner.
