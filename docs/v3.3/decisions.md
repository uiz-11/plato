# Decisions: Plato v3.3

Choices that the plan leaves open, by task. T001 D1–D19, T002 D20–D39, T003 D40–D59, T004 D60–D79, T005 from D80.

## T001 — The chat Reviews and what is due

### The migration

One migration makes all that v3.3 stores, so its columns are settled here, for T002 and T004 too.

- **D1** (T001) The `subject` row is `reviews`, with no name: what the pages show is a word of the list. The `lesson` row is `reviews`, of that subject, number 1, with the session id `00000000-0000-4000-8000-000000000000`, which no program is ever given: **Start** writes a new one first. Both times are the time of the migration.
- **D2** (T001) `review`: `id` (text), `lesson_id` (of `lesson`, cascade), `first_entry_id`, `began_at`, `last_entry_id` (the last message; null until there is one), `ended_at` (null while it runs). A unique index on `lesson_id` where `ended_at` is null, so the database holds one review that runs, whatever the code does.
- **D3** (T001) `lesson_note`: `id` (text), `subject_id` (of `subject`, cascade), `review` (0 or 1), `subject_name` (null for a review or a subject without a name), `first_at`, `last_at`, `unanswered` (0 or 1), `written_at` (null until the file is there). A review's note has the subject `reviews`.
- **D4** (T001) `lesson` gets `noted_entry_id`, the last entry that is dealt with, 0 by default. The migration sets it to the last entry of each chat that is there.

### Reviews among the subjects

- **D5** (T001) One constant, `REVIEWS = "reviews"`, is the id of both rows. The list of subjects leaves it out. A deletion of it answers 409 `{ "error": "Reviews cannot be deleted" }` and stops nothing.

### What is due

- **D6** (T001) `reviewsDue(db, classroom, day)` gives the ids of the subjects that have a review due. `reviewsWord(db, classroom, day, zone)` gives `done` when a review's `began_at` is on that learning day, else `due` or `none`. `classroom` is null without `PLATO_TEACHER`; a folder that is not there counts the same.
- **D7** (T001) `memory-files.ts` gets `readIfThere`, which is null for a file that is not there and throws for all else that cannot be read, a link and a folder of that name included.
- **D8** (T001) Lines end at `\n` or `\r\n`. A line of only spaces is an empty line. The first line that is not empty is the heading when its six cells are the six of FR-001, spaces aside; if it is not, it is a row. A date is four digits, two and two, and a day of the calendar. A row of fewer than six cells is due, whatever its fifth says.

### Until the pages

- **D9** (T001) The chat of Reviews is there from the migration on, so until T003 its page and every address and action of it answer not-found (one place, `chatOf`) without `PLATO_TEST_HOOKS=1`, as the plan says of T002's actions.
- **D10** (T001) The script that copies a test copy's subjects into the learner's database (v2) takes neither database's Reviews for data, and the test copy's takes the place of the learner's empty one.

## T002 — A review on the server

### Tried first

- **D20** (T002) A new session in a chat that has one works. With the real program (2.1.352) against the scripted model, in one folder: `--session-id A`, `--resume A`, `--session-id B`, `--resume B` all answered, and nothing said under A was sent to the model under B.

### The actions

Both are actions of `POST /api/chat/reviews/<action>`, and of no other chat.

- **D21** (T002) `start` takes `{ id }`, an id the page made, as `say` does. It answers 200 in each of these, so that no device shows an error:

  | When              | Body                             |
  | ----------------- | -------------------------------- |
  | the review begins | `{ id: <entry id>, state }`      |
  | the id was taken  | `{ id, duplicate: true, state }` |
  | a review runs     | `{ state }`                      |
  | nothing is due    | `{ nothingDue: true, state }`    |

  A review runs while its state is not `over`. The message is `Start`, or `开始` when Plato is in Chinese.

- **D22** (T002) `opened` takes `{}` and answers `{ due, state }`: `due` says whether a review is due in any subject now. It sends nothing to the teacher and is no sign that the learner is there.

### The state

- **D23** (T002) The state of Reviews has one more field, `review: { id, phase }`. `id` is the latest review's, null when there never was one; `phase` is `open`, `last`, `finishing` or `over`, as the plan's table, and `over` before the first. At 30 minutes the timer wakes the page also when the teacher is writing, as `open` or `last` turns into `finishing` without the review ending. The other chats have no `review`. The page learns from `id` that a review began even when it did not see it run.
- **D24** (T002) A message or an option in another phase than `open` answers 409 with the state: `The teacher is writing` while an answer is being written, else `The review is over`, else (the last message's answer failed) `The review takes no more messages`. A taken id is still a duplicate, looked up first. **Try again** in `finishing` or `over` answers 409 with the state. **Stop** with nothing to stop answers the state, as today.

### The teacher

- **D25** (T002) The minutes left and `time_is_up` are worked out from the time at which the program is called, not from the message's. So a **Try again** after minute 15 says that the time is up, also for a message sent before it.
- **D26** (T002) `end_review`, its description, its result and the sentence of `time_is_up` are these:
  - Description: `Ends this review. The review is over when the answer in which you call this is complete. Call it in the answer that closes the review: when \`review\` has \`time_is_up\`, when nothing is left to ask, or when the learner wants to stop. In that answer, respond to what they said and say goodbye, and ask nothing: they could not reply. Do not call it because they ask about something else or answer "Not sure". Before \`time_is_up\`, an answer that fails or is stopped ends nothing.`
  - Result: `The review ends when this answer is complete. Ask no question.`
  - `time_is_up`: `15 minutes are over. This answer ends the review: ask no new question.`
- **D27** (T002) A turn belongs to a review when it answers the review's first entry, **Start** itself, or comes after it, so **Try again** of a failed **Start** is not a first turn: it takes up the session as after a chat's failed first message. `look_back`, `see_picture` and the words `read_page` takes addresses from start at that entry.
- **D28** (T002) The function that ends a review's row writes no note yet. T004 adds the note inside its transaction.
