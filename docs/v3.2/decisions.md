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

## T003 — Options on the page, and the field for the teacher

### The space under the question

Tried with a throwaway build on the real chat page: 200 messages, 320 × 640, four options of 40 wide, Chromium and WebKit, a press and a typed answer. The content without the space got 201 px shorter. With the space the question did not move in any frame read (0 px); without it, it moved 201 px.

- **D40** (T003) The space is made in the commit that folds the options. A class component around the messages reads the scroll position and the window's height in `getSnapshotBeforeUpdate`, before React changes the page (a layout effect reads them too late: the shorter page has already pulled the position up). In `componentDidUpdate`, before the paint, it sets the height of an empty element under the last message and puts the position back. The height is worked out with the window as it is after the fold, since the box may get shorter in the same commit.
- **D41** (T003) The space holds the question's place. The position P at the fold is remembered. Only the learner's own scroll replaces it, and so does following: when a long answer makes the page go down, or earlier messages are added above, P goes with it. For earlier messages the space is left as it is until the page has gone down by their height, and P gets the same amount added. P is never past an end of the page, where an iPhone's bounce can take `scrollTop`. At each change of the page or of the window, the space is `max(0, P + window height now - height without the space)`. So it can get larger again: when the phone's keyboard closes, when a box of five lines gets back to one, and when the dots go that say the teacher writes. While the window is lower than the highest it has been at this width, which is how an open keyboard shows, a chat followed at its end goes down once the space is used up, never past the learner's last message. P goes down only as far as the highest window would need to show the newest line, so when the keyboard closes the page is at the lower of the old P and that. A chat the learner scrolled up does not move. The hold ends once the answer has ended and the text reaches P plus that highest window height, or at the next fold. A window that gets taller goes through no commit, so a `ResizeObserver` works the same sum out: the browser has pulled `scrollTop` up by then. Such a pull is told from the learner's scroll by the window's height, which is then not the one last seen; the scroll event checks the same, since a height that came and went within a frame reaches no observer. A pull also only goes up and leaves the page at its end, so a scroll down, to the end too, is the learner's and replaces P.
- **D42** (T003) `followTarget`, `stopsFollowing` and the down arrow are given the heights without the space, so a window that gets shorter uses the space first; while a place is held, `keepOnShrink` is not used. A message this page sent or pressed, or one that comes while the chat is at its end (the down arrow not showing), is brought into view: it is followed again, and after a fold the chat scrolls just until all of it shows, also upwards, which `followTarget` never does. A message from another device moves nothing in a chat that was scrolled up.

### The field

- **D43** (T003) `options` is named to the teacher, with this description:
  > For a question only: 2 to 4 short answers that the learner can pick with one press. Plato adds "Not sure" after them itself, so do not write it. Each is one line of plain text, at most 40 wide (a Chinese character, a full-width mark or an emoji counts as 2, any other character 1). It is shown as written, so no Markdown and no formulas. Most questions need no options. Give them only when you know the right answer before you ask, or when the learner truly has a choice of what to do next. Leave them out when you want the learner's own words, something recalled from memory, a calculation or code, or when several answers could be defended. Exactly one is right, unless the learner is choosing what to do next. Make each wrong one a mistake a learner could really make, so that picking it tells you what to explain; never add a filler, two options are enough. Ask about a new case, so the answer is not already in what you just wrote. Keep them about the same length, and do not always put the right one in the same place. Do not mark which is right, and do not repeat the options in the question's text. A question with options ends your answer.
- **D44** (T003) The test of the question's place reads each frame in a `ResizeObserver` made after the page's, set off by a probe that changes size every frame, not in a task a `requestAnimationFrame` queues. Such a task also read states between two steps of the page that were never painted, and failed by 20 px on a page that held still. The observer runs after the page's, on what is painted.
- **D45** (#393) The dots going at an answer's end may leave the page shorter than where it stands. It then holds that place over the same blank space as for folded options (D41), until the next message fills it. Also, **Send** notes the place as the finger comes down: an iPhone takes the focus from the box before the click, and the box then stands 8 lower.

## T004 — The cover

- **D60** (T004) What the pages and the frames share. The chat's header becomes one component, used by the page and by the frame; the frame gives it the arrow and the name, and a ⋯ that looks the same and is disabled until the page is there. The frame's box is `ChatBox` itself, with the draft and the pictures from their stores, `waits` set, and its textarea read-only. The frame of Subjects uses the shell's own `AppSidebar`, `PhoneHeader` and `PhoneTabs`. `NewSubjectProvider` moves to the root layout, so that **+** pressed in a frame is not dropped with the frame.
- **D61** (T004) A change under way is one target, the last one asked for: a press on a link to a chat or on the arrow, the push of a new subject's chat, or `popstate`. A later one replaces it. The cover draws the target's frame while `usePathname` is not the target, and drops the target in the render in which they are equal. So an earlier page that arrives late is never taken for the one asked for. The arrow of a chat's frame asks for Subjects like any arrow, which is what keeps the chat from opening later.
- **D62** (T004) "The frame shows" is timed from the press's `pointerup`, or from `popstate`, to the first `requestAnimationFrame` after the frame's title is in the document and has a box. "The loading state shows" is timed the same way.
- **D63** (T004) The name for a forward's frame is kept in `sessionStorage` as `plato.v3.name.<chat>`, written by the chat's page at each name it shows and removed by `forgetLesson`.
- **D64** (T004) After 5 s the cover asks for the address with `window.fetch`, gives one asking 10 s, and asks again 2 s after one that failed. A 502, 503 or 504 is no answer either: a proxy says it while Plato is stopped or restarting, and opening it would leave the learner on its error page.
- **D65** (T004) A link pressed in a frame is left to Next. Measured on Next.js 16.4.6: while the answer for Subjects is held, a push to Settings can wait for that answer, as both pages are in the shell; other times it opens at once. When none has come 5 s after the press, the cover opens Settings as a whole page (D64). Chromium then shows Settings. WebKit fails the request for Subjects as the browser leaves, and Next then sends the browser to Subjects: it ends on Subjects, loaded whole, and Settings opens at the next press once requests for Subjects are answered again (10 of 10 runs). While they are still held, that press waits too. Also measured and not used: a whole-page load at the press itself, which in WebKit ended on Subjects in the same way, and `window.stop()` before the load, which did not help.
