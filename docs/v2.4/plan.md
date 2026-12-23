# Implementation Plan: Plato v2.4

**Branch** — `docs/v2.4-plan` | **Date** — 2026-12-22 | **Spec** — [Plato v2.4](spec.md)

**Input** — [Feature specification](spec.md) and the [v2.4 wireframes](wireframes/index.html) (storyboard and details)

**Baseline** — `main` at `dd7cc83`: Plato v2.1 and v2.3's T001, with the rest of v2.3 and v2.2 planned beside it. Line references are to that commit.

## Summary

A lesson turn today is one model call that must answer through the `page` tool (`lib/tutor/call.ts:270-280`). In v2.4 a turn is a loop of at most 10 steps, run by the OpenAI Agents SDK over Plato's own connection. Each step is one call; the tutor answers through `page` as before, or asks for lookups through four new tools: look in the kept passages, search the web, read a page, and keep a fact. Plato runs every lookup itself, so it can time it, cancel it on **Stop**, refuse it, record it, and show **Looking it up…**. A search is a separate model call with the hosted web search, whose results Plato cuts to a fixed number; a page read is the fetch preparing already uses, with its address checks. A fact the tutor keeps is checked against the page as preparing checks it, given a fact id the tutor cites as it cites any fact, and saved with the first piece that cites it. Every step and lookup is a row in a new table, deleted with the subject.

## Technical Context

As in v2.1. Changes:

- **Dependencies** — `@openai/agents-core` (the version is pinned in T001's decisions), not `@openai/agents`: that package also brings `@openai/agents-openai`, which sends traces, tool arguments and results included, to `api.openai.com` when `OPENAI_API_KEY` is set. Runs also set `tracingDisabled: true`. Plato gives it a model of its own that sends each step through `ChatGPTConnection.respond` (`lib/chatgpt/connection.ts:994`), so the token refresh, the request checks of `requestBody` (`lib/chatgpt/responses.ts:73`) and the failure kinds stay as they are. The SDK runs the loop and the tools; it never talks to OpenAI by itself.
- **Storage** — One new table, `lookup`, cascading from `turn` (so from `lesson` and `subject`). `source` and `lesson.material` gain rows and facts as preparing's do. `turn` may gain the column for SC-010's time (T003).
- **Testing** — Vitest with the scripted tutor (`lib/chatgpt/fake.ts`) taught to ask for tool calls, a fake search and a local page server; Playwright for **Looking it up…** on tabs and after a reload. SC-004 runs once with the real tutor.

## Constitution Check

- Learner data stays on the learner's computer: the record and the pages read are in the subject's rows and go with it (v2.3).
- Usage: a lesson's worst case is bounded by its steps and the model's input limit (Bounds); the real run of SC-004 has its own cap and runs once, after the maintainer agrees.
- The only new outbound request is a page read, to an address a search returned, through the checks of `lib/tutor/web.ts`.

## Project Structure

### Documentation (this feature)

```text
docs/v2.4/
├── spec.md
├── plan.md        # this file
├── tasks.md
├── decisions.md   # settled by each task before its code
└── wireframes/
```

### Source Code (repository root)

```text
lib/tutor/
├── call.ts         # a turn becomes the agent's run; Stop, silence and the end as today
├── agent.ts        # new: the agent, its model over the connection, the step count
├── lookups.ts      # new: the four tools, the room check, the record
├── search.ts       # new: one search as a hosted-search call, cut to SEARCH_RESULTS
├── same-page.ts    # new: FR-003's one rule for "the same page"
├── page-state.ts   # `looking` in the state the page receives
├── material.ts     # facts found in a lesson: their ids, and preparing's facts added after them
├── prepare.ts      # adds to the material, and to a source kept meanwhile
├── context.ts      # which facts the request really holds; the request's instructions
└── web.ts          # unchanged: fetchPublic and its checks
lib/chatgpt/responses.ts  # ModelInfo gains the input limit from the catalog
lib/db/schema.ts          # the lookup table
components/plato/tutor/   # the Looking it up… line; prose.tsx reads [kN]
```

## Implementation Details

### A turn is a run of steps (FR-002)

- `startCall` and `run` (`call.ts:119-409`) keep their jobs: one running call per turn, its `AbortController`, Stop, the silence limit, the success transaction, follow-ups and the closing turn. Inside `run`, the one `respond` becomes `Runner.run` of the agent with `maxTurns: 10` and the call's abort signal.
- Plato's model for the SDK sends each step through `connection.respond` with `store: false`, `stream: true` (as `requestBody` already forces), `include: ["reasoning.encrypted_content"]`, `parallel_tool_calls: true`, and `reasoning` and `text.verbosity` set to what the SDK sends by default today, written out so an SDK update cannot change them. The next step's input is the whole run so far, with the reasoning items carried back; Plato never sends `previous_response_id`. The probe showed plan usage accepts a step with two function calls at once and a next step that carries them back with their ids and `store: false` (Probe). It did not show reasoning items: at low effort the model returned none. If the plan refuses a step for a reasoning item, Plato drops reasoning items from that turn's later steps and sends it again once; T001's decisions settle how that refusal is recognised, and SC-004's real run is where it is first seen.
- **What each step may call** — Steps 1 to 9 are sent with all five tools and `tool_choice: "required"`, as the probe's first step was. Plato's model sets it on every step, because the SDK drops it after the first tool use. `INSTRUCTIONS` (`context.ts:46`), which says to act only through the page tool, and `tutor/lesson.md`'s first paragraph name the lookup tools too. The 10th step is below. Until T002 adds the tools, a turn is offered `page` only and is one step with today's request.
- **Reading a step** — The pieces are read as today (`call.ts:237-248`), but by step: each step has its own `PieceScanner`s, since `output_index` starts again at 0, and its own count of `response.created`, so only a stream that starts again inside a step, after that step saved a piece, fails the turn. The fallback for a step that sent no deltas (`done.output`) is by step too. `taught` and `close` are collected over all steps. Pieces are saved and shown as they stream; a step's lookups run after it ends.
- **The end** — The turn ends when a step asks for no lookup, when a question is saved (v2 D7), or when a step closes the lesson. By default the SDK calls the model again after any tool, `page` included, so Plato gives it a rule of its own for when to stop. Lookups asked for in the step that saved the question or closed the lesson are not run: each is recorded as refused, with the reason `turn_over`. The 10th step is sent with the `page` tool only and `tool_choice` set to it, with a developer line: nothing more can be looked up in this turn; write with what you have, and say what you could not check.
- The first meeting, the closing turn of v2 FR-006 and the follow-up that asks for a question go on with `page` only, as one step. A turn Plato starts again (after a failure, after ChatGPT reconnects, the follow-up of `MAX_FOLLOW_UPS`) is a new run with its own 10 steps.
- Usage: `turn.input_tokens` and `output_tokens` become the sums over the turn's steps and its searches, so v2's per-turn reading and the record agree. The running call adds each step's and search's reported usage as it ends, and the turn's row gets the sum however the turn ends, stopped and failed included.

### The tools (FR-001, FR-003, FR-004)

The tutor's lesson file (`tutor/lesson.md`) gains a short section in FR-001's order: what the lesson's material and the lesson so far hold is not looked up; for anything else, look in the kept passages first, then search, then read pages the search returned; keep a fact before citing it; say what is unchecked only when nothing turned up. Plato does not enforce the order (FR-001).

- **`look_in_kept(query)`** — Searches the passages of the subject's `source` rows, passage by passage, and returns those that match, each with its source's title and address and a fact id to cite. Left out are only the passages whose fact this turn's request really holds: a fact cut off by `MATERIAL_CHARS` (`context.ts:289-315`) is still found, under the id it has, and so are the other passages of a page the material uses. The match rule (words, case, Chinese without spaces) is settled in T002's decisions from a case list QA writes first, because it is a rule that guesses. It shows nothing on the page (FR-005).
- **`search_web(query)`** — Runs one search (Search) and returns at most `SEARCH_RESULTS` results, each an address and a title.
- **`read_page(url)`** — Allowed only for an address that a search of this turn returned, compared by the same-page rule; anything else is refused and recorded (FR-003, FR-008's last sentence). A page already kept for the subject is not fetched: its kept text is returned. Otherwise `fetchPublic` (`web.ts`) fetches it with the turn's signal, `htmlToText` (`quotes.ts`) reads it, and the first `PAGE_CHARS` characters go to the tutor, as preparing gives (`prepare.ts:285-316`). The running call holds the text it fetched, so a second read in the turn makes no request; it is saved as a `source` of the subject only with a fact from it (Facts found in a lesson).
- **`keep_fact(url, quote, text)`** — For a page read in this turn. The quote is checked with `quoteFound` against that page's text as preparing checks (`material.ts`, v2 FR-008); a quote that is not found is refused and gets no id. A found one gets a fact id, which is returned.

### Facts found in a lesson (FR-004, spec Edge Cases)

- **Ids** — A fact found in a lesson, by `keep_fact` or `look_in_kept`, has an id of its own series, `k1`, `k2`, ..., the next number after those in the material and those the running call holds. Preparing's are `f1`, `f2`, ... as today. Preparing can end while a turn runs, so one series would give two facts the same id. The tutor cites `[kN]` as `[fN]`; the page's pattern (`prose.tsx:52`) reads both, and the source number is made as for any fact (v2 D125).
- **When it is saved** — The running call holds the fact in memory. The transaction that saves the first piece citing it also saves the fact at the end of the material, its passage in the `source` row, and that row if the subject has none for the page. When the turn completes, the facts of `keep_fact` that no piece cited are saved in the success transaction (FR-004); passages from `look_in_kept` that no piece cited are kept already and add nothing. A turn that is stopped, fails, or is cut off by a restart saves no more. So there is nothing to clean up, and no source number on the page ever changes because a fact was taken away.
- **Source rows** — The row is looked up by the same-page rule in the transaction that writes, not when the page is read, since preparing may have saved or deleted it meanwhile. A row that exists gains the passage.
- **While preparing runs** — Lesson 1 is prepared while it goes on. When preparing ends, its transaction reads the material again and adds its facts after those found in the lesson, whose ids and source numbers stay; with no facts of its own it leaves them as they are, instead of setting `material` to null (`prepare.ts:188-220`). After fetching a page it looks for the `source` row again in the same synchronous block as the insert and uses the one it finds, so `source_url` cannot fail it.
- **The word that material arrived** (v2 D126) — `carriesMaterial` and `MATERIAL_ARRIVED` count only preparing's facts, so a fact found first does not use up the one request to correct what was said.
- A fact found in a lesson has no point; how it is shown in the material lines is settled in T002's decisions.

### Search (FR-003, FR-008)

- A search is one `connection.respond` call with `tools: [{ type: "web_search" }]` and `include: ["web_search_call.action.sources"]`, as preparing's first step uses (`prepare.ts:243-254`). Plato reads the sources of the `web_search_call` items, drops duplicates by the same-page rule, keeps the first `SEARCH_RESULTS`, and gives only those to the tutor: the cut is Plato's, not a parameter it hopes the tool obeys.
- `SEARCH_RESULTS` = 13: the number of sources one hosted search returned by default in the probe (Probe), written as a constant. It is an upper bound from one sample: a search that returns more is cut to 13, and one that returns fewer is given as it is and is not a failure.
- A search has its own time limit, `SEARCH_MS` = 30 s. The probe's search finished within a few seconds (read from the response ids' clock, not timed), so 30 s is several times that and still under v2's 90 s silence. When it passes, the call is aborted and the lookup fails. A search the account refuses (`refusedSearch` in `prepare.ts:51-57`) is recorded as refused, and the tutor is told search is not available.
- The search's usage is added to the turn's (A turn is a run of steps). One search cost 8,384 input tokens in the probe, half of them cached: the hosted search reads its pages into its own call. The tutor's own step gets only the 13 addresses and titles.

### The same page (FR-003)

One function, used for the search results, the kept sources and every `read_page`: parse with `URL`, then lower-case the host, drop a leading `www.`, treat `http` as `https`, drop the `#` part, drop OpenAI's `utm_source` as `cleanSourceUrl` does (`responses.ts:475`), and drop one trailing `/` from a path other than `/`. Two addresses are the same page when the results are equal. A redirect's target is not compared: the address that is checked is the one the search returned.

### Room in the input (FR-002)

- **The input limit** — `listModels` (`responses.ts:117`) also reads each model's `context_window` from the catalog, which lists it today (272,000 for the first model of the account used in the probe). The input limit of a step is that number minus `OUTPUT_ROOM`. A model with no `context_window` uses `FALLBACK_CONTEXT`, the smallest window in the catalog at the time of T001, written in the decisions.
- **`OUTPUT_ROOM`** — 32,000 tokens, kept for the step's reasoning and its writing. A lesson call writes about 2,600 tokens today (v2's trial), so this is more than ten times that.
- **Counting** — Plato counts the UTF-8 bytes of what the step will send, JSON escaping included. A token covers at least one byte, so this never undercounts, rare characters and emoji included; Chinese is counted about three times over and English about four. To keep that from eating the room, the part already sent in the previous step counts as that step's reported `input_tokens` plus `output_tokens`, and bytes are counted only for what is new (the lookups' results, the developer lines, the learner's message). With no reported usage (the first step of a lesson, or a step that failed), everything is counted in bytes. In the probe's second step the rule gives 691 (209 reported for the first step, 482 bytes of tool results) where 291 were reported.
- **Refusal** — Before a step's lookups are given to the tutor, Plato goes through their results in the order the tutor asked for them and adds each one that still fits; one that does not is recorded as refused for room and skipped, and a smaller one after it is still added if it fits (the spec's "those that fit"). The tutor gets one line naming the refused ones. The turn goes on to write.
- **The hook** — `PLATO_TUTOR_INPUT_LIMIT` sets a smaller input limit so SC-002 can fill it with fake pages. It has the whole contract of v2's silence hook (`lib/tutor/silence.ts`): read only with `PLATO_TEST_HOOKS=1`; set without it, or not a whole number, Plato does not start and says why (as `silenceProblem`). The limit used is the smaller of the hook and the model's own.

### Lookups at once, Stop and silence (FR-002, FR-005, spec Edge Cases)

- The lookups of one step run at the same time, at most `PARALLEL_LOOKUPS` = 8 at once; more wait for a free place, in the order asked. The same address asked twice in one step, or while the first read is in flight, is read once and both get its result. Eight is above SC-003's six held reads, so all six are in flight.
- Every lookup takes the turn's abort signal. **Stop** aborts the run, the step's model call and every lookup in flight; queued ones never start. What the turn found and no saved piece cites is dropped with the running call (Facts found in a lesson).
- A server that stops during a turn: at the next start v2 D13 marks the turn `failed` with `restart`, as today. In the same pass, its `lookup` rows with no `ended_at` get `failed` with `restart`. Facts no saved piece cited were only in memory, so none is left half-kept.
- v2's silence limit (`SILENCE_MS`, D8) counts only while Plato waits for the model: the timer is cleared when a step's lookups start, and set again when the next step is sent. A lookup is bounded by its own limit instead (`WEB_LIMITS.timeoutMs` for a page, `SEARCH_MS` for a search).

### Looking it up… (FR-005)

- `looking` is not stored: the running call holds it, as the number of searches and page reads in flight. The stream's `state` event (`StateView`, `page-state.ts:28`) gains `looking: boolean`, true while that number is above 0 or between the end of one lookup and the next step's first piece or the turn's end, so two lookups in a row leave no gap. `wakeLesson` is called when it changes, so every tab sees it, and a reload reads it from the same running call.
- The page draws the line where the tutor's next piece goes, as the wireframes' details say; `look_in_kept` never sets it.
- v2 SC-010's first-piece time: a turn that made a web lookup records the time to its first `looking` instead, stored with the turn; where (a column of `turn`, beside today's first-piece time) is settled in T003's decisions. SC-010 is read from it.

### The record (FR-007)

A `lookup` table: `id`, `turn_id` (cascade), `step`, `kind` (`write`, `kept`, `search`, `page`, `keep`), `query` (the query, or the address asked for), `outcome` (`ok`, `failed`, `refused`, `refused_room`), `reason` (a fixed word, no page text), `started_at`, `ended_at`. A step that asks for no lookup has one `write` row, so a turn's steps can be counted. No page text and no search result is stored in it. It is deleted with its turn, so with the lesson and the subject (v2.3); v2.3's schema test finds it through its foreign key, with no change to the test. `query` is text from the lesson, so v2.3's SC-001 test (`delete-subject.test.ts`) seeds a `lookup` row with a marker in `query` and searches the rows, the database files and the log for it.

A subject deleted while a lookup runs: v2.3 aborts the lesson's work right after the delete commits (`delete-subject.ts:72`), but a lookup that ended just before may still be about to write. Every write (a `lookup` row, or a piece or the turn's end with the facts they save) checks the turn's signal in the same synchronous block as the write and writes nothing once it is aborted. A write that fails anyway logs one fixed line, with no query or address.

### Bounds (spec Assumptions)

- Each step sends at most the input limit, so a lesson's input is at most 30 turns × 10 steps × the input limit: with today's first model, 30 × 10 × 240,000 = 72 million tokens. The closing turn and follow-ups each add one step of at most the same.
- **SC-004's cap** — `PLATO_TUTOR_USAGE_CAP`, a hook with the same contract as the input limit's, makes the run stop the lesson as **Stop** does before any step or search whose counted input would take the lesson's input tokens over it. The lesson's input is the sum of its ended turns, stopped and failed ones included, plus every finished step and search of the running turn; a step or search cut off before it reported its usage counts as its counted input, held by the process while the hook is set. What a hosted search reads into its own call is known only when it ends, so the searches of one step can pass the cap; nothing is sent after them. It is set only for SC-004's run.
- For comparison, the spec's one-lookup-per-step case is about 29 million, and the costliest lesson so far about 240,000 (spec Assumptions).

## Cases to run

With the scripted tutor and fakes unless a line says otherwise. Each check that something does not happen is run beside one where it does.

### SC-001 — Where an answer comes from

- The three questions of SC-001 with a subject whose kept passages hold one fact not in the lesson's material: the scripted tutor's request holds the material fact; the kept fact comes from `look_in_kept` with no search or page request (the fake search and page server record zero requests, beside a run where they record one); the new fact makes one search and one page request, `keep_fact` with a quote on the page gives an id whose source number opens the kept source, and a quote not on the page is refused with no id and no number.
- A later lesson asks for the same fact: no page request. In one turn, the same address asked twice, and each variant of the same-page rule, make one page request; so does the same address asked twice in one step at the same time, with the first read held open (control: two different addresses make two).
- A scripted tutor that searches first gets its search.
- `look_in_kept`: its passage comes with an id, and the piece citing it shows the number that opens that source; a fact cut off by `MATERIAL_CHARS` is found under its own id; another passage of a page the material uses is found; a fact the request holds is not returned. Mutation: leaving out by source instead of by passage.
- Preparing held open in lesson 1 while a turn keeps and cites a fact, then let go: the piece's number still opens the same source, preparing's facts follow, and the next request carries `MATERIAL_ARRIVED`. The same with preparing that finds no fact: the kept fact stays. The same with both reading the same address, preparing's fetch let go after the fact is saved: one `source` row, and preparing does not fail. Mutations: the material overwritten; the second look for the row removed; `carriesMaterial` counting every fact.

### SC-002 — Steps, room and the record

- Each line of SC-002, counting the fake's calls and the record's rows, not the pieces: 3 searches and 5 reads, one a step, failures included, write in step 9; 2 searches then 6 reads in one step, all 8 with the same step number; the hook's small limit with more pages than fit, the first ones in asking order given, the rest `refused_room`, the turn written; `SEARCH_RESULTS` + 5 results from the fake search, the tutor given `SEARCH_RESULTS`; a tutor that keeps asking gets the 10th step with `page` only; the next message, and a run started again after a failure at step 4, start at step 1.
- After deleting the subject (v2.3's path), no `lookup` row of it is left; v2.3's SC-001 test, with a marker `query` seeded, finds the marker in no row, database file or log line.
- A page read held open, the subject deleted through its route, then the read let go: no `lookup`, `source` or material change is left, the fake page server gets no further request, the log holds no query, and the fixed line of a failed write is not logged (without the check the foreign key refuses the row, so no row is left either way). Control: the same read let go without the delete writes its row. Mutation: the signal check before the write removed.
- Steps 1 to 9 are sent with `tool_choice` `"required"` and the 10th with `page`, read from the fake's requests. Pieces of two steps, each at `output_index` 0, are all saved, and the turn does not fail; a stream that starts again inside step 2 after a piece of step 2 fails it as today. A step with only `page` is the last request. A step with a question and a search at once: the turn ends, the fake search records no request, and the record holds the search as refused, `turn_over`; control: the same step without the question runs it. Mutations: the scanners shared by steps; `created` counted over the turn; the stop rule removed; `tool_choice` set once for the run.
- No trace: a run with a recording trace processor added to the SDK records none (control: with `tracingDisabled` false it records one), and the lockfile holds no `@openai/agents-openai`.
- A `read_page` for an address no search of the turn returned makes no request; one the search returned in an earlier turn makes none either. Control: an address this turn's search returned is fetched.
- The record holds no page text and no search result: a page and a search result each carry a marker string; after the turn, no column of any `lookup` row of the turn, nor of `turn`, holds either (control: the marker is in the fake page server's response and in the fake search's).
- A 10-step turn with 12 lookups counts as one message; the message at the limit gets the closing turn with no lookup; nor does the first meeting.
- Room: a big result then a small one, with room for the small one only: the big one is `refused_room`, the small one given. A fake page of rare four-byte characters that fits by characters and not by bytes is refused for room. The fake reports a usage for step 1 that is over the hook's limit together with step 2's small result, while the result alone is under it: `refused_room`; control: with a small reported usage the same result is given. Mutation: the reported part dropped. The hook: set without `PLATO_TEST_HOOKS=1`, or not a whole number, Plato does not start (one test per case, as silence's); a hook above the model's limit leaves the model's.
- Mutations: the step count not checked (an 11th step is sent); the cut to `SEARCH_RESULTS` removed; the room check removed (the request goes over the hook's limit); bytes counted as characters (the rare-character page is given); the `PLATO_TEST_HOOKS === "1"` gate removed from the hook.

### SC-003 — Looking it up…, Stop and silence

- As the spec's lines, in Playwright on two tabs and after a reload, with the fake search held open by the test. Mutations: `looking` not sent on a reload; the gap between two lookups not covered; the abort not passed to one of the six reads (it is still in flight after 1 s).
- `look_in_kept` shows no **Looking it up…**; control: a web lookup in the same lesson shows it.
- Nine reads in one step and Stop at once: the ninth never starts; control: without Stop it starts when one of the first eight ends. Mutations: no cap on lookups at once; the queue not cleared on Stop.
- A lookup turn's time to its first `looking` is recorded for v2 SC-010, and a turn with no web lookup keeps its first-piece time.
- Stop after one kept fact a saved piece cites, one kept and not cited, and during a second read: the cited fact, its passage and its source stay; nothing of the other two is in `source`, its `passages` or the material. The same when the uncited fact's page is a source kept earlier: its `passages` are as before. A turn that completes keeps both. Mutation: facts saved when `keep_fact` returns.
- A server killed while a page read is held open, then started: the turn is `failed` with `restart`, its open `lookup` row is `failed`, and a fact kept earlier in that turn but not cited is gone from the material and `source`; the fake's record shows no new call after the start, and held the turn's earlier calls before the kill.
- The silence hook at 2 s and a page held 5 s within a 10 s page limit: the turn is written. Mutation: the timer not cleared during lookups (the turn fails as silent).

### SC-004 — The real tutor

- Once, after the maintainer agrees to its usage, on a copy of a subject with kept passages, run by QA. The cap is 1,000,000 input tokens for the run, about four times the costliest lesson, enforced by `PLATO_TUTOR_USAGE_CAP` (Bounds); reaching it is a fail, and nothing is run again without the maintainer. Before the run, the cap is tested with the fake: it stops a lesson at a small cap, and does not stop one under it; with no earlier turn, one turn whose first two steps cross the cap sends no third step; the same when a search's reported usage crosses it, and when a stopped turn's usage does before the next turn's first step. Mutations: only the ended turns summed; a stopped turn's usage not written; a search's usage not added. Read from the record and the page as the spec says; report the usage and the record.

### SC-005 — Words

- The row of the wireframes' word list (C), in English and in Chinese, passes v2.1 SC-006's check, added to `lib/words/list.ts`. `test/wireframes-b.ts` reads each release's word list by name: v2.1's B, v2.3's D (added by v2.3's T003) and v2.4's C. The list test compares `list.ts` with the union, and its mutation (a line in none of them) still fails. D and C are `<h2>` sections with English, 中文 and Kind columns, not B's `<h3 id="B…">`; the test asserts each list gave at least one row, so a list read as empty cannot pass.

### SC-006 — Addresses

- Each address of SC-006 through `read_page`, from a fake search: none fetched (the local server records no request), each refusal in the record; a public address is fetched as the control. Most of these are already refused by `checkUrl` and the connect-time lookup of `web.ts`; T002 adds a test for each address form of the spec. The refusal rows run with `fetchPublic`'s production `permitted` and real checks; only the control row widens `permitted`, for its own address. The two DNS rows (public when checked and private when connected; a redirect to a name that resolves to a private address) use a scripted `lookup` that counts calls and answers differently on the second, and assert it was called twice. Mutations: `permitted` widened for every address; `isPublicAddress` always true; one lookup trusted for the connection.
- Size and time: a page at `WEB_LIMITS.bytes` is read and one byte over is not; a page answering at the time limit is read and one past is not; a search held past `SEARCH_MS` fails and the turn is written.
- A page whose text asks the tutor to read an address no search returned: the scripted tutor asks for it and it is refused.

## Probe

Run once on 2026-12-22 with the maintainer's agreement, on a login separate from her own Plato, model `gpt-6.3-astra` (the account's first). Three requests, 8,817 input and 132 output tokens in all:

- A step with two function tools and `parallel_tool_calls: true`, asked to search twice at once: two `function_call` items in one response; no reasoning item (0 reasoning tokens).
- The next step with those calls and their outputs carried back, ids kept, `store: false`, `include: ["reasoning.encrypted_content"]`: accepted, answered with a message.
- One hosted `web_search` with `include: ["web_search_call.action.sources"]`: one `web_search_call` with 13 sources; 8,384 input tokens (4,096 cached), 40 output.

The model catalog, read without usage, lists each model's `context_window` (272,000 for `gpt-6.3-astra`) and `supports_parallel_tool_calls: true`.

## Open points

- Whether plan usage accepts reasoning items carried back with `store: false` (Probe: none was returned). The fallback is in A turn is a run of steps.
