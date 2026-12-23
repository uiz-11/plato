# Feature Specification: Plato v2.4

**Feature Branch:** Unassigned

**Created:** 2026-12-20

**Status:** Draft

**Baseline:** [Plato v2.3 specification](../v2.3/spec.md), on [v2.2](../v2.2/spec.md), [v2.1](../v2.1/spec.md) and [v2](../v2/spec.md)

**Input** — In a lesson, the tutor checks a fact before it says it does not know. When the learner asks something the subject's kept material does not cover, the tutor looks in that material first, then searches the web and reads what it found, and answers with a source number. It says a fact is unchecked only when nothing turned up. Plato sets no count per kind of lookup; each tutor turn has at most 10 steps. While it looks, the page says so.

## User Scenarios & Testing

### User Story 1 - The tutor checks before it answers (Priority: P1)

As a learner, I want the tutor to look up what it is unsure of during the lesson, such as the default value of a setting in the latest release, so that it does not tell me "I don't know" or guess.

**Why this priority** — It is the whole release.

**Independent test** — In a lesson, ask something the kept material does not cover; the tutor looks it up, the page shows that it is looking, and the answer carries a source number that opens the page it read.

**Acceptance Scenarios**

1. **Given** a lesson, **when** the learner asks something the subject's kept material covers, **then** the tutor answers from that material, searches nothing on the web and reads no page.
2. **Given** a lesson, **when** the learner asks something the kept material does not cover, **then** the page shows **Looking it up** and the tutor answers with a source number for what it found.
3. **Given** the tutor searched and found nothing it could use, **when** it answers, **then** it says the answer is its own knowledge and unchecked.
4. **Given** the tutor read a page earlier in the subject, **when** the same fact comes up again, **then** it uses what was kept and does not read that page again.

### Edge Cases

- The learner presses **Stop** while the tutor is looking: the lookup stops at once, the turn ends as in v2 FR-004, and nothing found in that lookup is kept.
- The search fails, the account does not offer web search, or a page cannot be read (not public, too large, too slow): the tutor goes on without it and says what it could not check. The step of a failed lookup still counts towards FR-002.
- The tutor is still looking at its 10th step (FR-002): it looks nothing more up and writes the turn with what it has, saying what it could not check. The learner can ask again in the next message.
- Usage runs out or ChatGPT disconnects during a lookup: as v2 Edge Cases say for a lesson; the turn is not counted twice once it works again.
- The closing turn of v2 FR-006 looks nothing up.
- The first meeting and the work after a lesson (preparing, the note) are as in v2; only lessons look things up.

## Requirements

### Functional Requirements

- **FR-001** — In a lesson, Plato MUST let the tutor look things up while it writes a turn, in this order: the material kept for the subject (v2 FR-008), then a web search, then reading pages the search returned. Plato MUST ask the tutor to look up a fact the kept material does not cover before it says it does not know, and to look nothing up for what the kept material or the lesson so far already holds.
- **FR-002** — Each tutor turn MUST take at most 10 steps (the maintainer's pick). A step is one call to the model; in it the tutor may look things up or write. Plato MUST set no other count: not per search, per page or per look in the kept material. The 10th step looks nothing up: it writes the turn with what the tutor has. The lesson's own limits (v2 FR-006) still hold: a lookup is not a message, and the time it takes counts as the tutor's writing does.
- **FR-003** — The tutor MUST read only pages whose address came from a search in the same turn. A page already kept for the subject is not read again; its kept passages are used. Plato gives the tutor at most the same amount of a page's text as preparing does (v2 plan).
- **FR-004** — A fact the tutor takes from a page read in a lesson MUST be kept with the subject as a source, checked as preparing checks them (v2 FR-008), and shown with a source number (v2 FR-009). It is kept material from then on, for this and later lessons. A fact that fails the check gets no number.
- **FR-005** — While the tutor looks something up, the page MUST show **Looking it up** in place of the tutor's next piece, on every device and tab where the lesson is open, and remove it when the tutor writes again or the turn ends. **Stop** works during a lookup as during writing (v2 FR-004).
- **FR-006** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.
- **FR-007** — Plato MUST record every lookup of a lesson: its turn, its kind, what was looked for, the page's address, and whether it failed. The record stays on the learner's computer with the subject and is deleted with it (v2.3). It lets the team and the maintainer read how the tutor looked things up and decide whether to add limits later.

### Changes to the Baseline

- v2 FR-009: what the tutor says without a source number is still its own knowledge, but when the learner asks something the material does not cover, the tutor first looks it up (FR-001) and says it is its own knowledge only when the lookup found nothing it could use.
- v2 Assumptions, out of scope: "looking things up during a lesson" is now in scope.
- v2 SC-010's first line (first piece within 5 s): a turn with a web lookup is measured to **Looking it up** instead of to its first piece.

### Key Entities

- **Lookup** — One look made by the tutor in a lesson turn: in the kept material, a web search, or one page read. Each one is recorded (FR-007).
- **Step** — One call to the model within a tutor turn (the Agents SDK calls it a turn). It may look things up or write; a turn has at most 10 (FR-002).

## Success Criteria

### Measurable Outcomes

Tests use a made-up subject with kept passages and a lesson in progress. ChatGPT is a scripted tutor that records everything it is given and asks for the lookups it is scripted to ask for; the search and the pages are fakes that record every request.

- **SC-001** — Asked about a fact in the kept passages, the scripted tutor that tries the kept material first gets the passage, and no search or page request is made. Asked about a fact not kept, a search is made and one of its pages is read; the answer's source number opens a source kept with the subject that holds the quoted words, and a fact whose words are not on the page gets no number. In a later lesson, the same fact is given from the kept source, and that page is not requested again.
- **SC-002** — A scripted tutor that asks, one step each, for 3 searches and 5 page reads in one turn gets them all, failed ones included (a search that errors, a page that times out), and writes the turn in its 9th step. A scripted tutor that keeps looking gets no lookup in its 10th step, and that step writes the turn. The next message starts again at 0. Each lookup of both is in the record of FR-007 with its turn, kind, query or address, and failure; after the subject is deleted (v2.3), no row of its record is left. A page whose address was not in a search result of the same turn is not requested. The closing turn and the first meeting make no lookup.
- **SC-003** — With the search held open for 10 s, **Looking it up** shows within 1 s of the tutor asking for it, stays until the first piece, and is gone after; **Stop** during the lookup ends the turn within 1 s, the held search is cancelled, and nothing from it is kept. With the search failing and with web search refused by the account, the turn is written and nothing is kept.
- **SC-004** — With the real tutor, in one lesson the learner asks two questions the kept material does not cover. It is run once, after the maintainer agrees to the usage. It passes when QA, reading the page, finds that each answer carries a source number that opens the page read, or says plainly that nothing was found; and that no page was read twice. QA then reports the lesson's usage and its record of lookups (FR-007) to the maintainer.
- **SC-005** — **Looking it up** and any other new words pass v2.1 SC-006's check in both languages.

## Assumptions

- The tutor runs as an agent built with the OpenAI Agents SDK (the maintainer's pick), on the learner's ChatGPT plan as before. Whether the plan accepts the agent's calls is checked with one real call before plan.md is settled.
- Usage: each step sends the lesson so far once. The worst case is every turn of a lesson using all 10 steps; plan.md gives that number, checked by the one who works it out, before SC-004 is run. The costliest lesson so far was about 240,000 input tokens. Most turns look nothing up.
- A turn with a web lookup takes about 20 to 40 seconds longer before its first piece.
- Out of scope: looking things up in the first meeting or while preparing differently from v2, a limit per lesson on lookups (v2 FR-006 bounds them), a limit per kind of lookup (the maintainer's pick: see first how the tutor manages, from the record of FR-007), choosing which sites to trust, and showing the search's own results to the learner.
