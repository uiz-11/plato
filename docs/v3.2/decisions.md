# Decisions: Plato v3.2

Choices a task leaves open, settled before its code (see `docs/contributing.md`). The numbers of each task are in [tasks.md](tasks.md#format).

## T001 — Checking and saving options

### What is taken

- **D1** (T001) An option is trimmed as JavaScript trims, then measured with `widthOf` of `lib/diagram/width.ts`. It is empty when nothing of it would be seen: only spaces, control characters and invisible format characters. Any of the line breaks of JavaScript and Unicode inside it refuses it.
- **D2** (T001) "Not sure" and "不确定" are refused in both of Plato's languages, in any case of letters, whichever language is saved: the language can change between the question and the press.
- **D3** (T001) Two options are the same when they are equal after trimming. Case counts, since in code and in formulas `a` and `A` are two answers.

### The tool

- **D4** (T001) `write_page` takes `options` but does not name it until T003: the field is marked `unlisted` in the schema, left out of the tool list and of the fields a refusal names. So a real teacher is not offered what the page cannot show.
- **D5** (T001) The options wait in memory, keyed by the turn's id. After a question with options the tool refuses every further piece. The closing transaction of a `done` turn saves them after the closing words; every other end drops them.

### Where they are kept

- **D6** (T001) The database takes no new kind of entry without rebuilding the table of chat entries, which the pictures point to. So the options are saved as an entry of kind `question` with the body `{ "question": <entry id>, "options": [...] }`. `entryKind` in `lib/chat/options.ts` calls such a row `options`, and every reader of a chat's rows asks it, never the column. The page and the teacher are told `options`.
- **D7** (T001) Until T002 and T003 draw and tell them, the readers that show or retell a chat pass over the options: the page, the list of subjects, `look_back`, the last answer's pieces and the words picked for voice input. From T002, `look_back` tells them (D24).

## T002 — A press, and what the teacher gets

### A press

- **D20** (T002) `say` takes `{ "id": "<page id>", "option": { "entry": <id>, "index": <n> | null } }` as JSON. `entry` is the id of the `options` entry, not of its question. `index` counts from 0 in its list; `null` is **Not sure**. A press with `text` or pictures is refused. A press that is taken ends as a sent message does: the subject's `lastWorkedAt` and the signal that the learner is there are renewed, so an upgrade does not start right after it.
- **D21** (T002) The answers, in the plan's order. In this order, the first that applies: an id that was taken, 200 `{ id, duplicate: true, state }`, whatever else was sent; a wrong shape, 400 `{ error }`; a running turn, 409; an entry that is not an `options` entry of this chat, or one that a learner's message follows, 409; an index that is not in the list, 400. Every 409 to a press is `{ error, state }`: the page takes the state and does nothing else. A press taken: 200 `{ id, state }`, `id` being the learner's entry.
- **D22** (T002) The learner's entry is of kind `text`, with the body `{ "text": <the option, or Not sure in the saved language>, "option": { "entry": <id>, "index": <n> | null } }`. The question and the options are not copied. The page gets `option` with the entry.

### What the teacher gets

- **D23** (T002) The fields of a call have `option`, and so has each entry of `unanswered` that was a press: `{ "question": <the question's text>, "options": [<all, in order>], "pressed": <the option's text> | "not sure (a button Plato adds: the learner does not know)" }`. The words say what the press means (FR-004), and they are wider than an option may be, so they are never taken for one.
- **D24** (T002) `look_back` gives an `options` entry as a message of the teacher's, its text being `Options:` and a line `- <option>` for each, then `Pressed: <option>` or `Pressed: not sure (a button Plato adds: the learner does not know)` when the learner pressed one of them. After a typed answer there is no such line. The press is found from the whole chat, also when its message is past `before`.
- **D25** (T002) `learnerWords` leaves out a message with `option`.
