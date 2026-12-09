# Implementation Plan: Plato v1.2

**Branch** — `docs/v1.2-plan` | **Date** — 2026-12-08 | **Spec** — [Plato v1.2](spec.md)

**Input** — [Feature specification](spec.md) and [wireframes](wireframes/index.html)

**Baseline** — `main` at `3d18f28`

## Summary

In-app builds publish the course outline first and then build one lesson or checkpoint at a time. Each build has a target: an outline, a lesson, a checkpoint, or a whole course (operator only). A published course can be partial: its outline lists every lesson, and lessons and checkpoints appear as their builds publish. The release also gives the build light colour ([#69](https://github.com/uiz-11/plato/issues/69)) and straightens the Sources dividers ([#68](https://github.com/uiz-11/plato/issues/68)).

## Technical Context

As in [v1.1](../v1.1/plan.md#technical-context). Changes:

- **Storage** — A per-course source store beside the database keeps what lesson builds need until the course is fully built (FR-009).
- **Scale/Scope** — One learner, one running in-app build, and any number of queued lesson and checkpoint builds.

## Constitution Check

- Published content is immutable: a lesson publication only adds files, and nothing published is rewritten (FR-002).
- Model inputs exclude learner progress, notes and answers (FR-005). Published learning needs no model calls.
- One in-process runner; the app and the CLI share the builder. The operator keeps whole-course builds (FR-014).

## Project Structure

### Documentation (this feature)

```text
docs/v1.2/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
└── wireframes/      # Partial course, Today, Syllabus, build light
```

### Source Code (repository root)

```text
lib/content/        Partial courses: loader, validator, checkpoint files, audit layout
lib/db/             Migration 0009: build targets
lib/builder/        Outline, lesson and checkpoint targets
lib/builds/         Per-target queue, lesson publication, source store, recovery
lib/engine/, lib/dal/  Learning with unbuilt content
app/, components/plato/  Syllabus, course page, Today, build light, Sources
```

**Structure Decision** — Extend the v1.1 builder and runner with build targets; no new service.

## Implementation Details

### Partial course format

- **Outline** — Today `course.yaml` lists lesson ids only; titles, concepts and key questions live in the lesson files. An in-app outline therefore adds, for each lesson, its title, concepts, key questions, minutes and sources (FR-005), so that *Syllabus*, *Answers* and the course length work before any lesson is built. It is published once and never changes. Operator and pre-v1.2 courses keep today's form.
- **Built list** — Each in-app course gets a file in its folder that lists its published lessons and checkpoints, in publication order. It is the visibility boundary for lessons, as `published.json` is for courses: a lesson whose files exist but which is not listed is not shown, and recovery removes it. The list only grows. A course without one (operator and pre-v1.2 courses) is complete.
- **Checkpoints** — A checkpoint becomes its own file per module (`checkpoints/<module-id>.yaml`), because today its exercises live inside lesson files, which a checkpoint build may not change. Operator and pre-v1.2 courses keep the v1 form; the loader accepts both.
- **Audit** — Each target writes its own audit folder under `_audit/`, at publication. Factual errors found in other lessons (FR-008) go into the finding build's audit, naming lesson and passage. A build that ends *Not built* still records them, so "at once" holds.
- **Loaded course** — `lessons` keeps meaning built lessons, so code outside `lib/content/` is unchanged until T008; a new outline list holds every lesson. Course length comes from the outline, not from what is built.
- **Loader and validator** — A partial mode: a listed lesson without files is unbuilt, not an error. Rules that need the whole course (every key question advanced, every source cited, checkpoint size, hooks) apply to the outline and to built parts, and in full once the course is complete. The catalog memo is invalidated when the built list changes, not kept forever.

The exact file names and the partial-mode rule list are settled in `decisions.md` before T001's code.

### Build targets and queue

- `build` gains `target_kind` (`course`, `outline`, `lesson`, `checkpoint`) and a target id. `course` is the operator's whole-course build (FR-014). App requests start with an `outline` build.
- The one-active-build-per-request index becomes one active build per target (FR-004). The runner still runs one build at a time, in queue order; a paused build still blocks the queue (v1.1 FR-011).
- Build status per lesson and checkpoint (FR-011) is derived: built if listed; otherwise from its latest build (*Queued*, *Building*, *Paused*, *Not built*); otherwise *Planned*.
- Migration 0009 turns each v1.1 build into a `course` target. A v1.1 app build still *Queued* at Key questions, Scope or Research, with any carried results, becomes an `outline` build. A *Queued* start-over at Write or Check stays a `course` build and finishes as in v1.1. Builds past *Queued* must finish or be cancelled before the upgrade (extends v1.1 D12; README says so). After v1.2, queued lesson and checkpoint builds are database rows like any queued build, so they survive later upgrades (FR-009).

### Builder

- **Outline build** — Key questions, Scope and Research as in v1.1, then an outline step writes `course.yaml` and Publish publishes it. Today Write produces `course.yaml` along with the lessons; T004 decides in `decisions.md` whether code can build it from Scope and Research or a short model step is needed, and what gate it passes.
- **Lesson and checkpoint builds** — Write, Check and Publish for one target, with the inputs in FR-005. Check's claim checks, blind solves and display check cover the new target; editorial review covers it together with the module's built lessons (FR-008).
- **Fix scope** — A fix changes only the new target's files and passages. This narrows v1.1 D18: a blind-solve problem no longer reaches lessons already published. A finding whose only fix lies in another lesson is recorded in the audit (FR-008), not fixed.
- **Passages** — Stored per course in the source store; a lesson build replaces only its own lesson's entries (v1.1 D14–D17).
- **Try again** (FR-006) is a new lesson build with fresh attempts; **Start over** stays for the outline only.

### Source store and backup

- On publishing the outline, the outline build moves its outline JSON, kept source text and notes into `<database folder>/course-sources/<course-id>/`, outside the build workspace, which is deleted as before. The store is removed once every lesson and checkpoint is built.
- `db:backup` and `db:restore` include the store and the built lists. A partial course folder grows while the server runs, and the backup process cannot take the publication lock, so the backup copies a course's store, then reads its built list and copies only the lessons and checkpoints it lists (D22). Active builds are not backed up (v1.1), so after a restore unbuilt lessons show *Planned* or their last *Not built* reason.
- T003 measures the store's size for the fixture courses and the T012 real build (spec Assumptions). Fixtures (T003): `leap-years` 3.5 kB in 10 files, `how-encryption-works` 11 kB in 22 files. Their source pages are short stand-ins; a real store holds up to 10 sources of up to 120,000 characters each, which T012 measures.

### Publication

A lesson publication stages the target's files, checks the partial course (FR-010), then adds the files and appends the target to the built list under the publication lock. Recovery completes a publication whose list entry is written and removes files without one. Cancelling (FR-007) shares the lock, as in v1.1.

### Learning with a partial course

- The engine takes a built set. `nextTarget` returns an unbuilt lesson with its status instead of skipping it silently, so the course page and Today can show it (FR-011).
- FR-003 queuing happens where a lesson starts. It needs a usable connection; otherwise nothing is queued and the course shows the connection action once (FR-003).
- After a session's reviews, the session picks its next activity again within the remaining session budget (FR-012, K1).
- *Answers* reads the outline's lessons; *Sources* reads the outline's sources (FR-013).

### Build light and Sources dividers

- **#69** — The building dot takes an accent colour that reads in light and dark modes; queued and paused keep distinct shapes; pulse and reduced motion stay. The label stays visible.
- **#68** — Move the rounded highlight off the list item so the divider stays straight.

## Release checks

- CI, `builder:eval` with new scenarios, and an e2e journey for a partial course: outline, Lesson 1, Lesson 2 failing then retried, a checkpoint, then backup and restore, after which the restored course builds its next lesson.
- One real app build of the v1.1 tides request (T012), run once. Failures and reruns go to the maintainer first.
- QA sets the time reserved for acceptance and the real build in `tasks.md`; it is not cut.

## Real build record (T012)

Run once on 2026-12-09 on `main` at 7ff556d, on the maintainer's Mac against the T014 app database, with the model gpt-6.2-sol for every step. The request is the v1.1 tides request (299 characters, unchanged). Numbers come from `npm run build:report`. Lesson 1 was completed in the app by script, and Lesson 2 was then started so that the checkpoint built.

| Build        |        Time | Model requests |    Tokens (input / output) | Check attempts |
| ------------ | ----------: | -------------: | -------------------------: | -------------: |
| Outline      |  2 min 13 s |              8 |    45,172 (39,816 / 5,356) |        not run |
| Lesson 1     | 16 min 30 s |             59 | 423,302 (380,519 / 42,783) |              3 |
| Lesson 2     |   6 min 8 s |             22 | 186,370 (170,921 / 15,449) |              2 |
| Checkpoint 1 |   7 min 5 s |             35 | 359,013 (341,648 / 17,365) |              3 |

The four builds used 1,013,857 tokens. None paused or ended _Not built_, and none was run again.

- **SC-001 — recorded.** Submitted 11:24:39, Lesson 1 published 11:43:23: 18 min 44 s, against the 9 min 15 s target SC-001 had at the time. The outline took 2 min 13 s, as planned. Lesson 1's Write passed first time in 5 min 10 s; its Check took 11 min 20 s and three attempts: a blind solve of one exercise did not finish and was retried after a temporary problem reaching ChatGPT, then the gate named a factual error in the brief (the length of a lunar day) and two more problems, then the editorial review failed the policy check once.
- **SC-002 — met.** After Lesson 1 was completed and the queue was empty, `build:report` listed exactly the outline, Lesson 1 and Lesson 2. The course has one module of two lessons, so the checkpoint was not queued then.
- **Backup and restore — met.** With Lesson 2 built and the checkpoint not, `db:backup` and `db:restore` into a separate data folder gave a server that started on the restored files: five builds, both lessons in `built.json`, and the source store (16 files, 75,669 bytes) present; the course page loaded with Lesson 1 completed and Lesson 2 not started, and Checkpoint 1 as waiting for ChatGPT, since a backup holds no connection.
- **Checkpoint — met.** Lesson 2 is the last lesson of the course's only module and its checkpoint was not built. Starting Lesson 2 queued the checkpoint alone: no other build was created. It finished in 7 min 5 s on three Check attempts. The source store was removed from the data folder when it published, as D40 describes.
- **T013 count.** 18 choice and spot-the-error exercises were read in every pool: 4 guesses, 3 multiple-choice, 9 scenario (4 of them in the checkpoint) and 2 spot-the-error. Rule 1 (the prompt gives no answer, and no wrong option contradicts its premise) is broken by 3: `g-timing` (the prompt asks whether the time is shorter or longer, and an option says "exactly 24 hours"), `e-trace-coast` (the prompt asks for the next high tide, and an option is the low-water region) and `x-compare-arrow-spreads` (an option contradicts the sketch's "change less"). Rule 2 (the fixes do not reveal the wrong sentence) holds for both spot-the-error exercises: each fix edits a different sentence. One reader judged each exercise; it was not tested with a learner who did not know the topic.

After this build the maintainer dropped SC-001's target, so T012 passes. Exercises that break T013's rules are tracked in [#136](https://github.com/uiz-11/plato/issues/136), which does not block the release.

## Open questions

- **K2 — A lesson that cannot be built blocks the course.** If a lesson ends *Not built* and the learner does not retry it, the course cannot pass it. v1.2 leaves this; v1.3 can take it with replacing unstarted lessons ([#92](https://github.com/uiz-11/plato/issues/92)).
