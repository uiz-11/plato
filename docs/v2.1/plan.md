# Implementation Plan: Plato v2.1

**Branch** — `docs/v2.1-plan` | **Date** — 2026-12-18 | **Spec** — [Plato v2.1](spec.md)

**Input** — [Feature specification](spec.md), wireframes ([storyboard](wireframes/index.html), [details](wireframes/details.html))

**Baseline** — Plato v2 ([plan](../v2/plan.md)), from the merge of its T012.

## Summary

The language is one column of the `settings` row. Every word Plato shows moves into one word list in code, with an English and a Chinese column and each line's kind, and every page, message and name takes its words from it in the saved language. The server renders each page in that language, so nothing is switched by a script. The phone app learns the language from the pages it loads and keeps it for its own "can't reach Plato" page. Fonts, line breaks, dates and lengths get a few rules of their own. Nothing given to the tutor depends on the language. The tutor's lesson instructions change in one way: a whole point in one turn, with its one question at the end.

## Technical Context

As in v2. Changes:

- **Dependencies** — No new npm package, and no font file.
- **Storage** — One new column, `settings.language` ([Language](#language-fr-001)).
- **Testing** — Vitest and Playwright. The Playwright scan of every page and state runs in Chromium and, for the line-break sweeps, in Playwright's WebKit as well. The phone app's cases run on the Simulator. The cases are in [Cases to run](#cases-to-run).

## Constitution Check

- Learner data stays on the learner's computer. The language is stored with the other settings.
- No ChatGPT usage is spent: every case uses the scripted tutor.
- The test hooks added here answer not-found unless `PLATO_TEST_HOOKS=1`, as v2's do; [Hooks](#hooks) checks it.

## Project Structure

### Documentation (this feature)

```text
docs/v2.1/
├── spec.md          # Learner requirements
├── plan.md          # Design decisions and the cases to run
├── tasks.md         # Implementation and release checks
├── decisions.md     # Decisions made during tasks
└── wireframes/      # Storyboard, and the word list in details B
```

### Source Code (repository root)

```text
lib/words/                    The word list, the language, dates and lengths
components/plato/words.tsx    The language for client components; the helper that keeps a title's end together
app/layout.tsx                `lang` and the fonts for the saved language
app/actions/settings.ts       Saving the language
ios/Plato/                    The "can't reach Plato" page in both languages; SourcesSheet goes
tutor/lesson.md               One stop per point (FR-009)
```

`components/plato/tutor/words.ts` moves into `lib/words/` and goes.

## Implementation Details

### Language (FR-001)

- `settings.language` is `en` or `zh`, `NOT NULL DEFAULT 'en'` with a `CHECK`. The migration adds it, so a new install and an upgraded v2 are English, and so is a v2 backup restored into v2.1.
- One server function reads it for a request, cached per request. It needs no sign-in, since the unlock page uses it too, and a value it does not know reads as English.
- The root layout reads it, so the root layout is made dynamic (`export const dynamic = "force-dynamic"`). Otherwise `next build` prerenders `/_not-found` with the build machine's language baked in, and opens a database where the Docker and Mac builds have none.
- Preferences starts with the Language select (wireframes A). Picking sends one server action; when it answers, `router.refresh()` renders the page again in the new language, `lang` and `data-language` included. The refresh keeps client state, so the two boxes keep their text and **Save** its state. While a save is on its way, a new pick waits and only the latest one is sent after it, so two quick picks end on the last. If the save fails, the select goes back and the message comes in the language the page is in.
- Two test hooks: one makes the next saves fail, one holds the answer of a save until released.

### Words (FR-002, FR-005)

- `lib/words/` holds the list: for each line a key, its kind (Button, Title, State, Message, Sentence, as in the wireframes' B), the English and the Chinese. Words that take a number are functions beside it ([Dates and lengths](#dates-and-lengths-fr-008)). Server components and server actions read it in the saved language; client components get the language from a provider in the root layout, which the refresh updates.
- The list in code and the wireframes' B are kept equal by a test that reads `docs/v2.1/wireframes/details.html`. The wireframes stay the list the maintainer approves; the code is the copy the app uses.
- A word Plato shows that B does not have, such as one v2 added while it was built, is written by the rules of the wireframes' C and added to B in a docs PR the maintainer merges before the code that shows it.
- v2's T011 added a script that reads every string the app can show. It now also fails on a word in English shown from outside the list, so a new page cannot skip it.

### Pages and messages (FR-002)

- The root layout sets `lang="en"` or `lang="zh-Hans"`, and `data-language` with the stored value for the phone app. Each route's tab title comes from the list through its metadata.
- The lesson's header (`lessonTitle`, v2 D77) takes the page's language.
- Messages built on the server, such as an action's error, are taken from the list in the saved language.
- v2 saves the tutor's first question of a new subject as Plato's own words, in English (v2 D68). The entry stays as it is saved. The page shows that entry, a tutor entry of no call, in the page's language, and the tutor is still given the English, so what the tutor is given does not depend on the language.

### The tutor (FR-004)

Nothing under `lib/tutor/` reads the language. SC-004 holds this.

### The phone app (FR-003)

- The page script the app already injects tells the app the page's `data-language` once a page has loaded, and again when it changes. It reads `data-language` and not `lang`, so a page that is not Plato's, such as a proxy's error page, tells nothing.
- The app keeps the last value it was told in `UserDefaults`, and the "can't reach Plato" page, its pill and its **Try again** take their words from it. With no value, English.
- Those words are in one Swift file with both languages, and a test checks them against the list's B10 lines. The labels and the button carry `accessibilityLanguage`, and what is announced when Plato still cannot be reached is an attributed string in that language, so VoiceOver reads Chinese on a phone set to English. A UI test cannot see either, so the app also records both in its `Trace` (v1.6), which the tests read, as they already read what is announced.
- `SourcesSheet` and its tests go: v2 no longer opens it (spec, Assumptions).
- This needs a new phone app build.

### Fonts (FR-006)

- Text marked `zh-Hans` gets this font list: a face named for Chinese marks, then Geist, then `"PingFang SC"`, `"Microsoft YaHei"`, `sans-serif`. Other text keeps v2's.
- The face for Chinese marks is an `@font-face` with `src: local(...)` of PingFang SC and Microsoft YaHei and a `unicode-range` of "…", the curly quotes, CJK punctuation and full-width forms. That puts those marks in the Chinese font while letters, numbers and "·" stay in Geist. No font file is loaded.
- Plato's own words take `zh-Hans` from the page. What the tutor and the learner wrote, and subject titles, are marked block by block, in both languages of Plato: a paragraph, list item, heading, table cell or title that holds a Chinese character gets `lang="zh-Hans"`, and one without gets `lang="en"`. So a Chinese answer's quotes and "…" are drawn in PingFang, an English title or answer keeps Geist's apostrophe, quotes and "…", and a screen reader reads each block in its language. The tutor's Markdown gets this from one rule of its renderer; the learner's words and titles from one check of the whole text.
- Before the rest is built on it, T003 checks it in WebKit on the Simulator, bold titles included.

### Fitting (FR-007)

- **Numbers** — What the functions for 第 1 课, dates and lengths write is shown inside a `whitespace-nowrap` span, so the phrase never breaks inside. A no-break space alone is not enough: a line may still break between 分 and 钟.
- **The end of a title** — One helper keeps the last two Chinese characters of a text together with any marks after them, by wrapping them in a `whitespace-nowrap` span. It is used for every Title line of the list and for the titles the tutor writes (an outline point, a note's title, the list after 这次先不讲). A span is used and not `text-wrap: pretty`, which does not promise the same result in every browser.
- **Latin words** — Text that may hold a long word keeps v2's `overflow-wrap`, and nothing uses `word-break: break-all`, so a word is moved whole and only one wider than the line breaks.
- **Long titles** — In v2 the lesson's header is one `h1` that is cut as a whole, so a long subject name cuts 第 1 课 too. The subject's name is cut on its own and the lesson's number follows it whole.
- Buttons and the line under the box need no change; SC-005 checks them.

### Dates and lengths (FR-008)

- The list has three functions for both languages: a lesson's number (第 1 课), a day (今天, 昨天, 12 月 3 日, 2025 年 12 月 3 日), and a length (约 15 分钟). The day uses v2's learning day (`lib/engine/day.ts`). The English they write is v2's.
- The lengths checked are 1, 14, 15 and 59 minutes, and 60 and 90 if v2 shows an hour or more, which T003 finds out from v2's code.
- The 2,000-character count is v2's function, unchanged.

### One stop per point (FR-009)

Only `tutor/lesson.md` changes; no code under `lib/tutor/` does. The closing turn's request (`CLOSE_NOW` in `lib/tutor/limits.ts`), the first meeting's file (`tutor/meeting.md`) and the work after the lesson (`tutor/after.md`) stay as they are.

- **Stops** says: explain a whole point of the outline in one turn, ask nothing on the way, and end that turn with one question that names what was explained and asks whether the learner has questions about it, nothing else. It names the turns this is not for: answering the learner's own question, and a turn that only asks about points taught before (v2 User Story 2).
- **Each time it is your turn** loses the cap of about 90 words or 180 Chinese characters, so the turn can hold the whole point. It keeps "one or two short sentences" for the first piece: that is what makes the first piece show quickly (v2 SC-002), not a short turn. The cap on pieces per turn ("one to four") goes or grows; T006 settles which.
- **How to teach** loses "Let the learner guess before you explain", which asks a question on the way, and "Bring in at most one new name in a turn" becomes "Bring in one new name at a time, each after its plain words": a turn now holds a whole point, which may need two names (D73). The rest stays.
- **Points** keeps `taught` when the explanation of a point is complete; "A point can take several explanations" goes, since one turn holds it. Whether "and more than one lesson" stays is settled with the other sentences: a point cut off by the lesson's limit or by **Stop** is not marked taught, as in v2.
- The exact new sentences are settled in `decisions.md` before the file changes, and each one the tests look for is a whole sentence of the file, as in v2's SC-008 test.
- The v2 sentences that go, word for word as in v2's `tutor/lesson.md`:
  - V1: "Stop after each thing you explain, name what you just explained, and ask whether the learner has questions about it."
  - V2: "A turn is at most about 90 words, or 180 Chinese characters, plus a diagram."
  - V3: "Let the learner guess before you explain."

Nothing in Plato counts words in a turn. As in v2, Plato keeps nothing after the turn's question and asks again when a turn has none (`lib/tutor/call.ts`); that stays as it is, so a question in the middle of a turn still ends it there.

### Building it after v2

v2.1 starts once v2's T012 is merged, so every v2 page exists and v2's words are final. v2's release checks run beside it, and v2 may be released from a `main` that holds part of v2.1. So until T003 the Language select and its action work only with `PLATO_TEST_HOOKS=1`, and nobody else can pick Chinese; T003 opens them to everyone. v2.1 is released after v2.

## Cases to run

With the scripted tutor and the fake provider, on the computer and at 390 px and 320 px unless a line says otherwise. Each check that something does not happen is run beside one where it does.

### Hooks

Each new hook (saves fail, a save held) and the clock hook: with `PLATO_TEST_HOOKS` unset and with `0`, its address answers not-found and every table is as before; with `1`, the same call works.

### SC-001 — The language choice

- Picking 中文 saves it with no **Save** press; without a reload, the page's `lang` and `data-language` change, and a second browser context shows Chinese. A pick kept only in the browser fails this.
- Every route, the unlock page with no cookie and not-found included, comes from the server with `lang="zh-Hans"` and Chinese text before any script runs; with English saved, `lang="en"` and English. This runs on an app built with no database configured, so a page prerendered at build fails it.
- The boxes keep unsaved text and **Save** keeps its state across a pick.
- The fail hook on: the select goes back, with the message in the page's language, both ways. The hook off: the same pick is saved.
- Two quick picks, with the first held by the hook, end on the last pick after a reload, both ways.
- A new database, a v2 database and a v2 backup restored into v2.1 read English. A value Plato does not know, written by the test past the `CHECK`, reads English and breaks nothing. Picking English turns every page back.

### SC-002 — Every word

- Each page and state of the wireframes, including each line under the box, each connection state and each dialog: the visible text, `aria-label`, `title`, `placeholder`, `alt` and the tab title hold no Latin word outside the spec's exceptions. Replacing one Chinese line of the list with its English fails it.
- Each route's tab title equals its line of the wireframes' B13; a note's page takes the tutor's title, and not-found has its own.
- The names of buttons, links and inputs in the accessibility tree are B14's.
- In English, v2's tests pass unchanged.
- A draft in the lesson box stays after the language is changed in another context and the page reloads. An English subject title stays English in Chinese Plato.

### SC-003 — The phone app's page

On the Simulator, from a cold start and from the background, against the app's `FakePlato`, and the first two rows once more against a real Plato, so the page and the app agree on `data-language`. For those two, the app is pointed (`PLATO_TEST_ADDRESS`) at a `FakePlato` that forwards to a real Plato started with `PLATO_TEST_HOOKS=1`, where the language is picked in Settings in the web view, and then answers 502. They run once on a Mac, recorded in T004's PR, not in CI. The rows: never loaded, English; a Chinese page loaded, then unreachable, Chinese; the language changed on the computer with no page loaded since, still the old one; changed on the phone without a reload, the new one; the unlock page loaded in Chinese, Chinese; a failed first load counts as nothing; a page with `lang="zh-Hans"` and no `data-language`, such as a proxy's error page, leaves the stored language as it was, beside the same page with `data-language`, which changes it. For each: **Try again**, the trying state and the pill, and, from the `Trace`, the language of the labels and of what is announced.

### SC-004 — What the tutor is given

The same scripted lesson, starting a new subject so that v2 D68's first question is in it, run with Plato in Chinese and in English: each run records the scripted number of calls, and the two give byte-identical `instructions` and `input` for every call. A language field added to the request fails it. In Chinese, a learner's English message and the tutor's English answer show as written, with Plato's words around them in Chinese.

### SC-005 — Fit, dates and fonts

- Every row of buttons and every line under the box: one line, no overflow, the same height and padding as in English. A 30-character line put in by the test fails it.
- A 60-character subject title ends with "…" and 第 N 课 is whole, in the lesson's header and on Today.
- The sweeps run from 300 to 430 px, in Chromium and in WebKit, rendered in one page. CI installs a Chinese font for them, and each sweep records the font Chinese was drawn in and fails if it is not a Chinese one.
- 第 1 课, 12 月 3 日, 2025 年 12 月 3 日 and 约 15 分钟 never break inside. Each is placed so that it reaches the end of a line at 10 widths or more; without its span it fails.
- A 12-letter word moves whole; "Tailscale。" moves with its mark; a 40-character path breaks and the page does not scroll sideways.
- No Title line of the list, and not the wireframes' 这次先不讲 line, ends with one Chinese character alone, which includes one followed only by marks (你。). Every Title line of the list is swept. The 这次先不讲 line without the helper fails at some widths.
- With the clock hook: 今天, 昨天, 12 月 3 日 and 2025 年 12 月 3 日 across midnight of the learning day and the turn of the year; the lengths of [Dates and lengths](#dates-and-lengths-fr-008).
- `lang` is `zh-Hans`; the computed font list of the list's text and of a Chinese block of the tutor's starts as [Fonts](#fonts-fr-006) says, an English block of the tutor's has `lang="en"` and v2's list, and the `@font-face` rule's `unicode-range` covers "…", the curly quotes, CJK punctuation and full-width forms. The request log shows Geist's file and no other font file.
- In Chinese Plato, an English subject title with "’" and the tutor's English answer with "“…”" have the same widths as in English Plato, beside a line of the list and a Chinese paragraph of the tutor's whose “” and "…" use the face for Chinese marks.

### SC-006 — The word list

- A unit test over the list: each rule of FR-005 has a line in a bad list made by the test that it reports, and the real list passes.
- The list in code and the wireframes' B are equal both ways.

### SC-007 — One stop per point

- The scripted tutor records what it is given. In a lesson turn, the test first asserts that the request is a lesson request and holds each sentence of FR-009 that `decisions.md` lists; only then does it assert that the request holds none of V1, V2 and V3. The absence checks are on those whole sentences, never on a word: "short" stays in the file ("one or two short sentences"). A first-meeting turn's request holds none of FR-009's sentences, and the closing turn's request holds `CLOSE_NOW` exactly as in v2 (its instructions are the new file; `CLOSE_NOW` is what makes it the closing turn, and it asks for no question).
- The same test fails with v2's `tutor/lesson.md` copied into the tutor folder (`PLATO_TUTOR_DIR`), and fails with each of V1, V2 and V3 put back alone into the new file: four plants, each red on its own.
- A long scripted turn (eight text pieces, each held 1 s, then the question) shows its first piece before the second is ready, ends within 1 s of **Stop** with the finished pieces kept, and its time is counted by the lesson's limit: the existing tests of v2 SC-002 and FR-006 are run with this turn as their scripted answer.
- The maintainer's first real lesson after the release is read by QA at T005, by the rules in T005. No lesson is run for this check alone.

## Open points

1. **Words v2 added** — T002 starts by listing every word v2 shows that B does not have, and adds them all in one docs PR the maintainer merges before T002's code ([Words](#words-fr-002-fr-005)).

## Release check results (T005)

Released commit: `cc2b489` (also holds v2.3 T001, which adds no screen). **Result: no failure found. VoiceOver was not tested, and SC-007's real lesson is not read yet.**

**CI and tests**

- The push run of CI on `cc2b489` was cancelled by a later push, and the next green runs on `main` are of docs-only commits, which skip the tests. So QA ran everything on `cc2b489` on a Mac: `npm run lint`, `npm run typecheck`, `npm run build` clean; `npm test` 1691 passed, 2 failed (the two `/dev/shm` cases of `lib/env.test.ts`, macOS only); `npm run e2e` 341 passed, 1 skipped, 0 failed.
- The cases run on the Simulator are recorded in #283 (SC-003) and #300 (the sweep in the phone app). QA did not rerun them.

Which tests cover the cases (matched by file and test title; not every test body was reread):

| Cases | Tests |
| --- | --- |
| Hooks | `app/api/test/hooks.test.ts`, `e2e/v21-language.spec.ts` (unset and `0`) |
| SC-001 | `e2e/v21-language.spec.ts`, `e2e/v21-words.spec.ts`, `e2e/v21-notfound-nojs.spec.ts`, `lib/db/migrate-v2-1.test.ts`, `lib/words/saved.test.ts` (a value Plato does not know is tested at the reader, not on a page) |
| SC-002 | `e2e/v21-words.spec.ts`, `e2e/v21-notfound-title.spec.ts`, `lib/words-audit.test.ts`, `lib/words/list.test.ts` |
| SC-004 | `e2e/v21-words.spec.ts` |
| SC-005 | `e2e/v21-rows.spec.ts` (added by #303: the line about rows had no test before), `e2e/v21-fit.spec.ts`, `e2e/v21-fit-pages.spec.ts`, `e2e/v21-fit-sites.spec.ts`, `lib/words/{format,lang,fonts,rehype-lang}.test.ts`, `lib/tutor/when.test.ts` |
| SC-006 | `lib/words/list.test.ts`, `test/phone-words.test.ts` |
| SC-007 | `lib/tutor/{meeting,call,limit}.test.ts` |

**By hand, desktop** (2026-12-22, a test copy built from `27c2fc8`, Chromium at 390 px, Chinese): Today, a lesson, a subject's page, Preferences, Connections and not-found showed no English other than product names, subject titles, the tutor's text, the "English" option and the fake account's address.

**The update** (2026-12-22): the maintainer's Plato database was backed up, then updated from `cfa2e79` to `cc2b489`; it opened in English (`/unlock` 200, `lang="en"`). The `env` file names no `PLATO_TEST_HOOKS`; the running process's own environment could not be read, so this is indirect. Phone app 1.6 build 3, from `cc2b489`, was uploaded once.

**By hand, the maintainer's phone and Plato** (2026-12-22). Apart from the unlock page, these rest on what she saw; there are no screenshots. The installed build number was not read back; the app's Chinese page shows it is newer than build 2, which has no Chinese.

| Check | Result |
| --- | --- |
| Pick 中文 on the phone | Saved: the computer then got the unlock page, with no cookie, as `lang="zh-Hans"` with the title 解锁 · Plato |
| Phone cannot reach Plato | The app's page in Chinese: title, sentence, **重试**, 正在连接…, then the still-unreachable line |
| Today, a lesson, Preferences | Quotes, "…", the 12 px text and line breaks looked right to her; no change to the size asked. The font was not asked about or measured on her phone, so "drawn in PingFang" is indirect (it is measured on the Simulator in #300) |
| VoiceOver reads the "can't reach Plato" page in Chinese | Not tested |

**Edge Cases**: none was done by hand. A draft kept and an English subject title unchanged after a language change are covered by `e2e/v21-words.spec.ts`; a phone that never reached Plato by the Simulator cases of #283 (row 1).

**SC-007, the first real lesson after the release**: not read yet. No lesson is run for it.

**Not done**: User Story 1 scenario 3 (writing to the tutor in English) was not tried by hand, since it spends usage; SC-004's test covers what the tutor is given. The phone app was not gone through by QA on the Simulator.
