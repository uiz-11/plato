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
- **D7** (T001) Until T002 and T003 draw and tell them, the readers that show or retell a chat pass over the options: the page, the list of subjects, `look_back`, the last answer's pieces and the words picked for voice input.
