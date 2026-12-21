# Feature Specification: Plato v2.2

**Feature Branch:** Unassigned

**Created:** 2026-12-20

**Status:** Draft

**Baseline:** [Plato v2.1 specification](../v2.1/spec.md), on [v2](../v2/spec.md)

**Input** — The learner can talk to the tutor instead of typing, on the computer and in the phone app. A tap on the microphone starts listening and a second tap stops it. What the learner said then shows as text in the box, to fix and send. The words are worked out on the learner's own computer by a speech model that Plato keeps there. It hears Chinese mixed with English terms better than the phone's own dictation, and it is given the subject's own words, so that terms such as `provider` come out right. No sound leaves the computer, and talking spends no ChatGPT usage. The learner can also type and talk while the tutor is still writing; only sending waits until it stops.

## User Scenarios & Testing

### User Story 1 - Talk instead of type (Priority: P1)

As a learner, I want to say my answer out loud and see it written, so that I can answer as fast as I think, also with English terms in a Chinese sentence.

**Why this priority** — It is the whole release.

**Independent test** — In a lesson on the computer and in the phone app, say a sentence that mixes Chinese with terms from the subject's outline, fix one word in the box, and send it.

**Acceptance Scenarios**

1. **Given** a lesson is open, **when** the learner taps the microphone, speaks and taps it again, **then** what they said shows in the box as text, and nothing is sent.
2. **Given** the box already holds typed text, **when** the learner speaks, **then** the spoken text is added after it.
3. **Given** the subject's outline names `provider`, **when** the learner says "provider" in a Chinese sentence, **then** the box shows `provider`, spelled as in the outline.
4. **Given** the spoken text is in the box, **when** the learner changes a word and sends, **then** the tutor gets the changed text, the same as typed text.

### User Story 2 - When talking cannot work (Priority: P2)

As a learner, I want to know at once when Plato cannot hear me, so that I type instead and lose nothing.

**Why this priority** — Talking fails in ways typing does not: the microphone is refused, the computer is asleep, nothing was heard.

**Independent test** — Refuse the microphone, then stop the computer's Plato before tapping to stop, then stay silent: each time Plato says why and the typed text stays.

**Acceptance Scenarios**

1. **Given** the learner refused the microphone, **when** they tap it, **then** Plato says where to allow it, and typing works.
2. **Given** the phone is listening, **when** the learner taps to stop and the computer cannot be reached, **then** the app shows its own "can't reach Plato" page, what was said is lost, and the typed text is still in the box after **Try again**.

### Edge Cases

- The lesson reaches its end while the learner is talking (v2 FR-006): listening stops, and the text still goes into the box. There it can be read and copied but not sent (v2 Edge Cases). The microphone then does nothing.
- The learner leaves the page, the page reloads, or the phone app goes to the background, the phone locking included, while listening: listening stops and what was said is dropped. When the learner is back in the lesson, the box's line says that voice input stopped, and the typed text stays.
- Something else takes the microphone while the app stays open (a call, Siri, another app): it counts as the second tap, and what was said so far goes into the box.
- The phone's own question for the microphone, Plato's line in it included, is in the phone's language, not in Plato's language.
- The learner talks on the phone and on the computer at the same time: each device has its own box, and each gets its own text.
- The phone keyboard's own dictation still works as in v2.

## Requirements

### Functional Requirements

- **FR-001** — Wherever the learner writes to the tutor, on the computer and in the phone app, Plato MUST offer a microphone with the box; where it sits is the wireframes'.
  - A tap starts listening; a second tap stops it. While it listens, Plato shows that it is listening and for how long.
  - Listening stops by itself after 2 minutes. The text of those 2 minutes goes into the box.
  - **Send** can be pressed only when the box holds text, and never while listening or while the text is being made. To send what was said, the learner taps the microphone to stop, and sends once the text is in the box.
  - While the text is being made, the microphone does nothing either.
- **FR-002** — What the learner said MUST show in the box as text, and is never sent by itself.
  - It is added at the end of what the box holds. No space goes between the two when either side is a Chinese character or Chinese punctuation, or when the box is empty or already ends with a space or a line break; otherwise one space does.
  - It is kept on the device with typed text, also after a reload (v2 Edge Cases).
  - Plato adds the punctuation a sentence needs, in Chinese and in English.
- **FR-003** — Plato MUST turn speech into text on the learner's own computer, with a speech model kept there.
  - The phone app sends the sound to the computer over the same connection it uses for pages, and gets the text back.
  - The sound is kept only until its text is made. It is written to no file, log or release record, and is never given to ChatGPT.
  - Turning speech into text spends no ChatGPT usage.
- **FR-004** — Plato MUST give the speech model the subject's title and, in order, as many points of its outline as the model takes, so that their terms come out spelled as there. It gives the model nothing else about the learner.
- **FR-005** — Plato MUST hear Chinese, English, and both mixed in one sentence, with no setting to pick.
- **FR-006** — When talking cannot work, Plato MUST say why in the box's line, keep what the box holds, and leave typing as it was:
  - the microphone is refused: where to allow it, in the browser or in the phone's Settings;
  - the speech model is missing or broken: that talking is not available;
  - the computer cannot be reached when the phone needs the text: the app's own "can't reach Plato" page shows (v1.6), what was said is lost, and the typed text stays;
  - nothing was heard: that nothing was heard.
- **FR-007** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.
- **FR-008** — While the tutor is writing, the learner MUST be able to type in the box and to talk. Only sending waits.
  - Spoken text goes into the box as soon as it is ready, as at any other time.
  - **Stop** stays where **Send** is. **Send** comes back when the tutor stops writing: it finished, the learner pressed **Stop**, or it failed. It can then be pressed under the rules of FR-001.
  - **Stop** stops the tutor only. Listening goes on, also when the tutor finishes.

### Changes to the Baseline

- v2 Assumptions: "Dictation is the phone's own" becomes "the phone's own dictation, and Plato's own microphone (FR-001)".
- v2 Assumptions, out of scope: talking to the tutor moves into this release; the tutor reading aloud stays out.
- v2 lessons as built: the box took no text while the tutor was writing. It now takes typing and spoken text then; only sending waits (FR-008).

### Key Entities

- **Speech model** — The program on the learner's computer that turns speech into text (FR-003). Not ChatGPT.

## Success Criteria

### Measurable Outcomes

The plan names the recorded clips used below: at least 10, each 5 to 30 s with one of them 15 s, in Chinese mixed with English terms from a real subject's outline, plus one silent clip. Clips in the maintainer's voice stay on her computer only: they never go into the repository, a test run elsewhere, or a release record, and SC-002 and SC-003 are measured there only. Automated tests use clips made for testing. Tests play clips in through a test hook, which is off in the real app; one check on each device uses the real microphone.

- **SC-001** — On the computer and in the phone app, each clip played in shows its text in the box, and nothing is sent. After "Two ideas." spoken text follows after one space; after Chinese text or a Chinese full stop, and after a box ending with a line break, with none. While the text is being made, taps on the microphone and **Send** do nothing. The text stays after a reload. A real-microphone check on each device does the same.
- **SC-002** — With the outline given, the terms of the outline in the clips are spelled as in the outline in at least 9 of 10 clips; with the outline left out, the plan reports the same count, so the gain is shown. The share of wrong characters over all clips is at most <to be set from the measurement on the maintainer's computer>.
- **SC-003** — On the maintainer's computer, the text of a 15 s clip shows within <to be set from the measurement> of the second tap, 20 times out of 20, on the computer and in the phone app.
- **SC-004** — While 20 clips are played (the list played twice): a ChatGPT fake that records every call sees no call from talking; a search of Plato's data folder, logs, temporary folder and release records for the sound finds none, and finds a copy planted there beforehand; a capture of the computer's network shows no connection outside the phone and the computer.
- **SC-005** — Each failure of FR-006 shows its own line, and the box's text is unchanged: the microphone refused on the computer and on the phone, the model removed, the computer's Plato stopped before the phone's second tap (the app's own page shows, and the typed text is back after **Try again**), and the silent clip. The phone app sent to the background, the page reloaded, and a call taking the microphone are each checked: the first two drop what was said and show that voice input stopped; the call puts what was said so far into the box.
- **SC-006** — Listening stops by itself at 2 minutes (not before 1:59), and the text of those 2 minutes shows. While listening, **Send** cannot be pressed, with the box empty and with typed text in it; after the second tap, once the text shows, it can. With the box empty and nobody listening, **Send** cannot be pressed, and one typed letter makes it pressable. The lesson reaching its end while listening leaves the text readable and not sendable.
- **SC-007** — The new words pass v2.1 SC-006's check over the whole list, in both languages.
- **SC-008** — While the tutor is writing, on the computer and in the phone app: typed letters show in the box; a tap on the microphone starts listening, the second tap stops it, and the text shows in the box before the tutor stops; **Send** is not offered. With listening started before the tutor starts writing, **Stop** stops the tutor and listening goes on, and the tutor finishing leaves listening on. **Send** comes back once the tutor stops, checked once each for the tutor finishing, **Stop**, and a failed reply; with listening stopped and text in the box, pressing it sends the typed and spoken text as it stands. As a control, the same steps with the tutor not writing give the same box.

## Assumptions

- The speech model is an open one, such as Whisper. Before the plan, the lead picks it and measures it on the maintainer's computer: how much it gets right on the clips, how long a 15 s clip takes, and its size. SC-002 and SC-003 take their numbers from that measurement, and the maintainer sees them before the design is set.
- The model is 1 to 2 GB and is fetched once, when Plato is installed or upgraded to v2.2. The upgrade says how long that takes.
- The computer must be on and awake for the phone to talk. Lessons need this already.
- Out of scope: the tutor reading aloud, a spoken back-and-forth with the tutor, a wake word, telling voices apart, and keeping recordings to play back.
