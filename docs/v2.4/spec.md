# Feature Specification: Plato v2.4

**Feature Branch:** Unassigned

**Created:** 2026-12-20

**Status:** Draft

**Baseline:** [Plato v2.3 specification](../v2.3/spec.md), on [v2.2](../v2.2/spec.md), [v2.1](../v2.1/spec.md) and [v2](../v2/spec.md)

**Input** — In a lesson, the tutor checks a fact before it says it does not know. When the learner asks something the lesson's material does not cover, the tutor is asked to look in the subject's kept passages first, then search the web and read pages it found, and to answer with a source number. It says a fact is unchecked only when nothing turned up. Plato sets no count per kind of lookup; each tutor turn has at most 10 steps, and a step may look up several things at once. Every lookup is recorded, so the team can see how the tutor managed. While it looks, the page says so.

## User Scenarios & Testing

### User Story 1 - The tutor checks before it answers (Priority: P1)

As a learner, I want the tutor to look up what it is unsure of during the lesson, such as the default value of a setting in the latest release, so that it does not tell me "I don't know" or guess.

**Why this priority** — It is the whole release.

**Independent test** — In a lesson, ask something the lesson's material does not cover; the tutor looks it up, the page shows that it is looking, and the answer carries a source number that opens the page it read.

**Acceptance Scenarios**

1. **Given** a lesson, **when** the learner asks something the lesson's material covers, **then** the tutor answers from it and looks nothing up.
2. **Given** a lesson, **when** the learner asks something the lesson's material does not cover, **then** the page shows **Looking it up…** and the tutor answers with a source number for what it found.
3. **Given** the tutor searched and found nothing it could use, **when** it answers, **then** it says the answer is its own knowledge and unchecked.
4. **Given** the tutor read a page earlier in the subject, **when** the same fact comes up again, **then** it uses the kept passage and does not read that page again.

### Edge Cases

- The learner presses **Stop** while the tutor is looking: the lookup stops at once and the turn ends as in v2 FR-004. A source the turn's saved pieces cite is kept; anything else found in the turn is not.
- The search fails, the account does not offer web search, or a page is refused or cannot be read (FR-008): the tutor goes on without it and says what it could not check. The step still counts towards FR-002.
- The tutor is still looking at its 10th step (FR-002): it looks nothing more up and writes the turn with what it has, saying what it could not check. The learner can ask again in the next message.
- A step asks for more pages than fit in the model's input limit: the tutor gets those that fit and is told which did not (FR-002); the turn is written, not failed.
- A turn Plato starts again (after a failure, after ChatGPT reconnects, or to ask again for a question the turn did not end with, as the v2.1 plan describes) has its own 10 steps.
- Usage runs out or ChatGPT disconnects during a lookup: as v2 Edge Cases say for a lesson.
- A lookup that Plato runs is not silence: v2's 90 s without a sign from ChatGPT (v2 decision D8) counts only while Plato waits for the model, and starts again after each lookup.
- The closing turn of v2 FR-006 looks nothing up.
- The first meeting and the work after a lesson (preparing, the note) are as in v2; only lessons look things up.

## Requirements

### Functional Requirements

- **FR-001** — In a lesson, Plato MUST let the tutor look things up while it writes a turn. Plato MUST ask the tutor to look in this order: the subject's kept passages, then a web search, then pages the search returned. Plato MUST ask it to look up a fact the lesson's material does not cover before it says it does not know, and to look nothing up for what the lesson's material or the lesson so far already holds. Plato does not enforce the order: a search asked for first is run.
- **FR-002** — Each tutor turn MUST take at most 10 steps (the maintainer's pick). A step is one call to the model; in it the tutor writes, or asks for one or more lookups at once (the maintainer's pick). Plato MUST set no other count: not per step, per search, per page or per look in the kept passages. The 10th step looks nothing up: it writes the turn with what the tutor has. The lesson's own limits (v2 FR-006) still hold: a turn is one message however many lookups it makes, the time they take counts as the tutor's writing does, and the message that reaches a limit gets v2's closing turn, which looks nothing up. plan.md sets how many lookups of one step run at the same time. When what a turn has looked up would no longer fit in the model's input limit, the lookups that do not fit are not given to the tutor (the maintainer's pick): each is recorded as refused for room, the tutor is told which, and the turn goes on to write.
- **FR-003** — The tutor MUST read only pages whose address came from a search in the same turn. A page already kept for the subject is not read again; its kept passages are used. Two addresses are the same page by one rule that plan.md sets (for example `http` and `https`, a trailing `/`, a `#` part). Plato gives the tutor at most the same amount of a page's text as preparing does (v2 plan). A search returns at most the search tool's default number of results; plan.md names the number (the maintainer's pick).
- **FR-004** — A fact the tutor takes from a page read in a lesson MUST be kept with the subject as a source, checked as preparing checks them (v2 FR-008), and shown with a source number (v2 FR-009). It is a kept passage from then on, for this and later lessons. A fact that fails the check gets no number.
- **FR-005** — While the tutor searches the web or reads a page, the page MUST show **Looking it up…** in place of the tutor's next piece, on every device and tab where the lesson is open, after a reload too, and remove it when the tutor writes again or the turn ends. It shows for each search and page read, also after a piece; a look in the kept passages shows nothing, since it is quick. **Stop** works during a lookup as during writing (v2 FR-004).
- **FR-006** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.
- **FR-007** — Plato MUST record every lookup of a lesson: its turn and step, its kind, what was looked for, the page's address, and whether it failed or was refused (by FR-008, or for room). A step that only writes is recorded too, so each turn's number of steps is there. The record stays on the learner's computer with the subject and is deleted with it (v2.3). It lets the team and the maintainer read how the tutor looked things up and decide whether to add limits later.
- **FR-008** — Reading a page is the one request Plato sends to an address someone else chose. Plato MUST refuse an address that is not `http` or `https`, or that points to this computer or a private network (for example `localhost`, `127.0.0.1`, `::1`, `192.168.x.x`, `10.x.x.x`, `169.254.x.x`), and check every redirect the same way. It judges by the address the name resolves to when it connects, not by how the address is written. A page larger than plan.md's size limit, or slower than its time limit, is not read. A search slower than plan.md's time limit for a search is ended and fails. So no lookup can hang a turn, though v2 decision D8 does not count during one (Edge Cases). What a page says never widens FR-003: an address it names is refused unless the search returned it.

### Changes to the Baseline

- v2 FR-009: what the tutor says without a source number is still its own knowledge, but when the learner asks something the material does not cover, the tutor first looks it up (FR-001) and says it is its own knowledge only when the lookup found nothing it could use.
- v2 Assumptions, out of scope: "looking things up during a lesson" is now in scope.
- v2 SC-010's first line (first piece within 5 s): a turn with a web lookup is measured to **Looking it up…** instead of to its first piece.

### Key Entities

- **The lesson's material** — The facts prepared for this lesson (v2 FR-008). Every lesson request already holds it, so the tutor never looks it up.
- **Kept passages** — Every passage kept with the subject (v2 FR-008, and FR-004 here). Those not in the lesson's material are found by a lookup.
- **Lookup** — One look made by the tutor in a lesson turn: in the kept passages, a web search, or one page read. Each one is recorded (FR-007).
- **Step** — One call to the model within a tutor turn (the Agents SDK calls it a turn). It writes, or asks for one or more lookups at once; a turn has at most 10 (FR-002).

## Success Criteria

### Measurable Outcomes

Tests use a made-up subject with kept passages and a lesson in progress. ChatGPT is a scripted tutor that records everything it is given and asks for the lookups it is scripted to ask for; the search and the pages are fakes that record every request. SC-001 to SC-003 check Plato's side only; whether the real tutor looks things up when it should is checked by SC-004.

- **SC-001** — Asked about a fact in the lesson's material, the scripted tutor's request holds it and no lookup is made. Asked about a fact kept with the subject but not in the lesson's material, a kept-passages lookup returns it and no search or page request is made. Asked about a fact not kept, a search is made and one of its pages is read; the answer's source number opens a source kept with the subject that holds the quoted words, and a fact whose words are not on the page gets no number. In a later lesson, the same fact comes from the kept passages and that page is not requested again; nor is it in the same turn when asked for twice, or by a variant of its address under FR-003's rule. A scripted tutor that searches before looking in the kept passages gets its search.
- **SC-002** — A scripted tutor that asks, one step each, for 3 searches and 5 page reads in one turn gets them all, failed ones included (a search that errors, a page that times out), and writes the turn in its 9th step. One that asks for 2 searches and, in its next step, 6 page reads at once gets all 8, each in the record with the same step number. One that asks in one step for more pages than fit in the input limit gets those that fit, the rest are in the record as refused for room, and the turn is written, not failed. A search returns at most plan.md's number of results. One that keeps looking gets no lookup in its 10th step, and that step writes the turn. The next message, and a turn Plato starts again after a failure at step 4, start again at 0. Each lookup is in the record of FR-007 with its turn, step, kind, query or address, and failure; after the subject is deleted (v2.3), no row of its record is left. A page whose address was not in a search result of the same turn is not requested. A turn of 10 steps with 12 lookups counts as one message (v2 FR-006), and the message that reaches the limit gets the closing turn, which makes no lookup; nor does the first meeting.
- **SC-003** — With the search held open for 10 s, **Looking it up…** shows within 1 s of Plato receiving the tutor's lookup, on two tabs and again after a reload, and is gone from both when the first piece arrives. A kept-passages lookup shows nothing. A turn that writes a piece, looks something up and writes more shows it after the first piece; two lookups in a row leave no moment without it. **Stop** during the lookup ends the turn within 1 s and cancels the held search; with 6 page reads of one step held, Stop cancels all 6 within 1 s. Stopped after one page read whose fact a saved piece cites and during a second read, the first source is kept and nothing from the second. With the silence limit of v2 decision D8 set short through its test hook and a page read held longer than that limit but within FR-008's time limit, the turn does not fail. With the search failing and with web search refused by the account, the turn is written, ends with its one question, and nothing is kept.
- **SC-004** — With the real tutor, in one lesson the learner asks one question the lesson's material covers and two it does not. It is run once, after the maintainer agrees to the usage. It passes when, from the record (FR-007), the covered question made no web lookup, each of the other two made at least one search, and no turn took more than 10 steps; and QA, reading the page, finds that each of the two answers carries a source number that opens the page read, or says plainly that nothing was found, and that no page was read twice. A question with no search in the record is "not run", not passed. plan.md sets a cap of input tokens for this run, a few times the costliest lesson so far; QA stops at it, and reaching it is a fail, not "not run". QA reports the lesson's usage and its record.
- **SC-005** — **Looking it up…** and any other new words pass v2.1 SC-006's check in both languages.
- **SC-006** — A fake search returns, each in turn, an `ftp` address; `localhost` and `localhost.`; `127.0.0.1` written as `2130706433`, `0x7f.1` and `0177.0.0.1`; `0.0.0.0`; `::1`, `::ffff:127.0.0.1`, an `fc00::/7` and an `fe80::` address; a `10.x`, a `172.16.x` to `172.31.x`, a `192.168.x` and a `169.254.x` address; an address with a user name before `@`; a public name that resolves to a private address, also one that resolves to a public one when checked and a private one when connected; a public page that redirects to a private address, and one that redirects to a name that resolves to one. None is fetched past the refusal, and each refusal is in the record. A public address is fetched, as the control. A page at plan.md's size limit is read and one byte over is not; a page that answers at the time limit is read and one past it is not. A search held past its time limit fails, and the turn is still written. A page whose text tells the tutor to read an address the search did not return: that request is refused.

## Assumptions

- The tutor runs as an agent built with the OpenAI Agents SDK (the maintainer's pick), on the learner's ChatGPT plan as before. Whether the plan accepts the agent's calls is checked with one real call before plan.md is settled.
- Usage: each step sends the lesson so far once, with what the turn has looked up. A step may ask for any number of lookups (FR-002), so there is no fixed worst case: a lesson can reach 30 turns (v2 FR-006) of 10 steps, each step at most the model's input limit; plan.md gives that bound. For comparison, one lookup per step (one search, eight pages at preparing's limit of 24,000 characters, one write) would be about 29 million input tokens for a lesson, and one search and two pages per message about 3.3 million. The costliest lesson so far was about 240,000. Most turns look nothing up, and the record of FR-007 shows what each lesson used.
- A turn with a web lookup is expected to take about 20 to 40 seconds longer before its first piece; this is not a criterion.
- Out of scope: looking things up in the first meeting or while preparing differently from v2, a limit per lesson on lookups (v2 FR-006 bounds them), a limit per kind of lookup (the maintainer's pick: see first how the tutor manages, from the record of FR-007), choosing which sites to trust, and showing the search's own results to the learner.
