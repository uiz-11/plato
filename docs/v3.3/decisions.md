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
