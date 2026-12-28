# Implementation Plan: Plato v3.2

**Branch** — `docs/v3.2-plan` | **Date** — 2026-12-26 | **Spec** — [Plato v3.2](spec.md)

**Input** — [Feature specification](spec.md) and the [v3.2 wireframes](wireframes/details.html)

**Baseline** — `main` at the time of the first task: v3, and v3.1's tasks as far as they are merged.

## Summary

The teacher gives options with the tool that writes the question. Plato keeps them aside until the answer is complete and then saves them as an entry of their own, so a stopped or failed answer never has any. A press is a message that names that entry and the option. The database does not change.

Changing pages keeps the loading of today. At the press, a cover with the next page's frame is drawn over the page that is left. It goes when Next.js has put the real page there.

## Technical Context

As in v3. No new dependency, setting or migration. No new phone app.

## Constitution Check

- Learner data: options and presses are chat entries, so deleting and backups cover them.
- Usage: a press makes at most one answer, as **Send** does.
- Outbound requests: none new. An option that was pressed does not count as written by the learner, so `read_page` does not take an address from it.

## Project Structure

```text
lib/chat/options.ts                 # new: checks options; which are open, which was pressed
lib/teacher/teacher-tools.ts        # changed: `write_page` takes options
lib/teacher/actions.ts, chat.ts     # changed: saving at the end of a turn, a press, what the teacher is given
lib/teacher/subjects.ts             # changed: the list's last line passes over options
components/plato/teacher/           # changed: the options, the folded line, the space under the question
components/plato/page-change/       # new: the cover, its two frames, the loading line, the 5 s
app/layout.tsx                      # changed: holds the cover
```

## Implementation Details

### Giving options

Serves FR-001. `write_page` gets one field, `options`, for a question: 2 to 4 strings. `lib/chat/options.ts` trims them and refuses what FR-001 refuses, in words that say what to change. The width is `widthOf` of `lib/diagram/width.ts`, which also counts Japanese and Korean characters as 2, so it is stricter for them than FR-001 says. A question with options is the last piece of its answer: the tool refuses any piece after it, so nothing comes between a question and its options.

What the teacher reads about when and how to give options is in the field's description. How well a real teacher follows it is not known before real lessons.

### Keeping them until the answer is complete

Serves FR-002. The question is saved at once, without its options, as today. What the teacher says outside the tool is saved only when it wrote no piece, so nothing comes after the question that way either. The options wait in memory with the turn. When the turn ends as `done`, the same transaction saves an entry of kind `options`: `{ "question": <entry id>, "options": [...] }`. In the database its kind is `question`, since the table takes no other kind without being rebuilt; one function in `lib/chat/options.ts` knows it by its body, and every reader of the rows asks that function (decisions D6). A turn that is stopped or fails saves none, and after a restart of Plato the turn has failed anyway. So the page needs no rule of its own for "not yet" or "never", a reload and a second device get the same, and no entry is ever changed after it was sent.

The entry carries the list itself, so it can be drawn without its question, for example when the two fall into different parts of a long chat. The list of subjects takes its last line from the entry before.

### A press

Serves FR-002, FR-003 and SC-004. `say` also takes `{ id, option: { entry, index } }`, without text or pictures; `index` is `null` for **Not sure**. The server takes the text from the entry, or **Not sure** in Plato's saved language, and saves the learner's message with `option` in its body. In this order:

1. An id that was taken answers as a duplicate, as today.
2. A running turn refuses, as today.
3. The entry must be of this chat, and no learner message may follow it. Otherwise 409, and the page only takes the state: the stream brings the message that was first.

So of two presses, or a press and a typed message, the first counts, with no new rule for two devices. A press has its own id, kept until the message shows, so a repeat after a lost answer is not sent twice. It does not go through the box's remembered send: an option that equals the text in the box must not empty the box (FR-002). It also does not close or open the phone's keyboard.

### What the page shows

Serves FR-002, FR-003 and FR-005. All of it is worked out from the entries, by one function with unit tests:

- Options are **open** when no learner message follows them. Then they are buttons, and they can be pressed when **Send** could send something: Plato is reached, nothing is being sent or written, no picture is being added, and Plato is not listening or making the text.
- Otherwise they are **folded**. The pressed one is the `option` of the first learner message after them, if it names them.
- While a press is on its way, the pressed one is marked and all are grey.

### The question stays where it is

Serves FR-003. Folding makes the chat shorter. The page adds empty space under the last message, `max(0, P + window height - height without the space)`, where P is the scroll position at the fold, or where the learner or following has taken the page since. It is worked out again at each change of the page and of the window, and the answer uses it up; once the answer has ended and the text fills P plus the window with the keyboard closed, it stays away (decisions D40 to D42). When the window gets shorter, the space goes first. `followTarget` and `stopsFollowing` (`lib/chat/follow.ts`) must see the heights without the space, or they take it for text. SC-003's 1 px in every frame is measured before the layout is settled: a fold and the space have to be in one paint.

When options show, a following chat scrolls with the rule that it has for text.

### What the teacher gets

Serves FR-004.

- The fields of a call get `option`: the question, all options, and the one pressed, or the words for **Not sure** (decisions D23). The same is in each entry of `unanswered` that was a press.
- `look_back` gives an `options` entry as the teacher's, with the options and, when one was pressed, which. A typed answer marks none.
- `learnerWords` leaves out messages with `option`: their words are the teacher's.

A chat's session began with the old tool. Claude Code asks the tool server for its tools at every start, so a resumed session gets the new field and old chats need no new session. Tried with the real program (2.1.352) against the scripted model: a session started with a tool without the field, then resumed after the field was added, sends the new field to the model, with the earlier turn still in it.

### Changing pages

Serves FR-006.

**Not `loading.tsx`.** Measured with fake data, a page with a `loading.tsx` shows its content after about 320 ms where it takes about 65 ms today, in Chromium and in WebKit. The likely cause is that React keeps a fallback for at least 300 ms.

**A cover.** One component in the root layout, which stays through every change of page. It learns of a change in three ways: the press on a link to a chat or on the arrow back (`Link`'s `onNavigate`), the moment before a new subject's chat is opened, and `popstate` for the browser's back and forward. It draws the frame at once and removes it in the same paint in which the new page is there (`usePathname`). It counts only from Subjects or Settings to a chat, and from a chat to Subjects.

Tried on Next.js 16.4.6 with fake data, in Chromium and WebKit at 390 px:

| What                                                           | Result                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| A press on a link (a cover in the link itself)                 | the frame after 3 to 9 ms, the content as soon as today                     |
| Back to a page left in this tab, also after 40 s               | the page itself after 4 to 18 ms, from Next.js's own cache, with no request |
| Forward to a chat, or back after a reload, the answer held 3 s | the frame after 1 to 16 ms, the content right after the hold                |
| The request lost                                               | the frame stays, so the cover needs its own way out (below)                 |

An iPhone was not measured.

- **What the frames are made of** — The parts of the real pages: the chat's header and box, and the shell with its title. They are taken out of the pages and used in both places, so the two cannot differ. While the frame shows, the page under it takes no keys, no focus and no screen reader.
- **The name** comes from the link. For a chat reached by the browser's forward it is the name this tab showed last, also after a reload: the page keeps it in `sessionStorage`, beside the tab's mark of an open chat, and it goes with the chat (`forgetLesson` in `lib/chat/gone.ts`).
- **Unsent text and pictures** come from where the box keeps them. The box takes no typing, and v3.1's microphone does nothing, until the messages are there.

- **What works in the frame of Subjects** — Everything around the list, as on the page: Settings, **+**, the light and dark button. A press that goes to another page takes the place of the change that was under way, so Subjects does not open later. Settings, pressed while the answer for Subjects is on its way, opens when that answer comes (both pages are in the shell, and Next.js waits for it). After 5 s without one the cover asks for it as a whole page, which WebKit may answer with Subjects (decisions D65). The frame stays until the page last asked for is there, so the chat that was left never shows again in between.

**Waiting.** From the press: nothing for 0.5 s, then the loading line, then after 5 s "Can't reach Plato".

- Plato comes back and the request is answered: the page shows by itself.
- The request was lost while Plato works: pushing the same address again did nothing in the prototype. After 5 s the cover asks Plato with `window.fetch`, and when Plato answers, it opens the address with `location.assign`. It must be `window.fetch`, because the phone app watches that to decide on its own "Can't reach" page.
- The request is refused: Next.js loads the whole page, as today.
- The learner presses the arrow meanwhile: the cover goes, and the chat must not open later. The arrow is also what the phone app's swipe presses (v3.1 T007). The browser's own back has no page of the chat to leave yet; it goes to the page before, as today.

### Upgrade and going back

No migration: a copy of v3 data needs nothing (SC-008). Going back is as for any release, to `before-upgrade/`, which has no options. An older Plato started on the newer data would read a row of options as a question without text, so it is not supported.

## To try first

The fold and the space in one paint: 1 px, a long chat, at 320 px. It decides how the space under the question works, and T003 starts with it.

## Verification

With the scripted teacher, in Chromium and WebKit, on the computer and at 390 and 320 px: SC-001 to SC-007 and SC-009. The scripted teacher learns to give options, and to hold an answer after its question. SC-003's lines on the keyboard are run in the Simulator. SC-007's times are measured on a computer that runs nothing else, so they are not part of CI.

On the maintainer's computer, while it is not busy: the time to the new page and to its content, before and after (spec, Assumptions).

## Order of work

[Tasks](tasks.md). Options (T001 to T003) and changing pages (T004) can run side by side. The teacher is offered the new field only in T003, so `main` never has a teacher that gives options which nobody can see.
