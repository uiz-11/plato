# Feature Specification: Plato v2.2

**Feature Branch:** Unassigned

**Created:** 2026-12-20

**Status:** Draft

**Baseline:** [Plato v2.1 specification](../v2.1/spec.md), on [v2](../v2/spec.md)

**Input** — The learner can talk to the tutor instead of typing, on the computer and in the phone app. A tap on the microphone starts listening, a second tap stops it, and what was said shows in the box to fix and send. A speech model on the learner's computer turns it into text. It hears Chinese mixed with English better than the phone's own dictation, and it is given the subject's own terms, so `provider` comes out right. No sound leaves the computer, and talking spends no ChatGPT usage. While the tutor writes, the learner can still type and talk; only sending waits.

## User Scenarios & Testing

### User Story 1 - Talk instead of type (Priority: P1)

As a learner, I want to say my answer out loud and see it written, so that I can answer as fast as I think, also with English terms in a Chinese sentence.

**Why this priority** — It is the whole release.

**Independent test** — On the computer and in the phone app, say a sentence that mixes Chinese with terms from the outline, fix one word, and send it.

**Acceptance Scenarios**

1. **Given** a lesson is open, **when** the learner taps the microphone, speaks and taps it again, **then** what they said shows in the box, and nothing is sent.
2. **Given** the box holds typed text, **when** the learner speaks, **then** the spoken text is added after it.
3. **Given** the outline names `provider`, **when** the learner says "provider" in a Chinese sentence, **then** the box shows `provider`.
4. **Given** spoken text is in the box, **when** the learner changes a word and sends, **then** the tutor gets the changed text.

### User Story 2 - When talking cannot work (Priority: P2)

As a learner, I want to know at once when Plato cannot hear me, so that I type instead and lose nothing.

**Why this priority** — Talking fails in ways typing does not: the microphone is refused, the computer is asleep, nothing was heard.

**Independent test** — Refuse the microphone, stop the computer's Plato before the second tap, then stay silent: each time Plato says why and the typed text stays.

**Acceptance Scenarios**

1. **Given** the learner refused the microphone, **when** they tap it, **then** Plato says where to allow it, and typing works.
2. **Given** the phone is listening, **when** the learner taps to stop and the computer cannot be reached, **then** the app shows its own "can't reach Plato" page, what was said is lost, and the typed text is back after **Try again**.

### Edge Cases

- The lesson reaches its end while listening (v2 FR-006): listening stops and the text still goes into the box, where it can be read and copied but not sent (v2 Edge Cases). The microphone then does nothing.
- The learner leaves the page, the page reloads, or the phone app goes to the background (locking the phone included) while listening: listening stops and what was said is dropped. Back in the lesson, the box's line says voice input stopped, and the typed text stays.
- A call, Siri or another app takes the microphone while the app stays open: this counts as the second tap, and what was said so far goes into the box.
- The phone's own question for the microphone, Plato's line in it included, is in the phone's language.
- Talking on the phone and on the computer at once: each device has its own box and gets its own text.

## Requirements

### Functional Requirements

- **FR-001** — Plato MUST offer a microphone with the lesson box, on the computer and in the phone app.
  - A tap starts listening and a second tap stops it. While listening, Plato shows for how long.
  - Listening stops by itself after 2 minutes, and that text goes into the box.
  - **Send** works only with text in the box, and never while listening or while the text is being made.
  - The microphone also does nothing while the text is being made.
- **FR-002** — What the learner said MUST go into the box as text and is never sent by itself.
  - It goes at the end of the box. One space goes before it, except when the box is empty, ends with a space or line break, or either side is a Chinese character or Chinese punctuation.
  - It is kept like typed text, also after a reload (v2 Edge Cases).
  - Plato adds the punctuation a sentence needs, in Chinese and in English.
- **FR-003** — Plato MUST turn speech into text on the learner's own computer, with a speech model kept there.
  - The phone app sends the sound to the computer over its usual connection and gets the text back.
  - The sound is kept only until its text is made. It goes to no file, log or release record, and never to ChatGPT, so talking spends no usage.
- **FR-004** — Plato MUST give the speech model the subject's title and as many outline points as the model takes, in order, so that their terms come out spelled as there. It gives the model nothing else about the learner.
- **FR-005** — Plato MUST hear Chinese, English, and both mixed in one sentence, with no setting to pick.
- **FR-006** — When talking cannot work, Plato MUST say why in the box's line, keep the box's text, and leave typing working:
  - the microphone is refused: where to allow it, in the browser or in the phone's Settings;
  - the speech model is missing or broken: that talking is not available;
  - the computer cannot be reached when the phone needs the text: the app's own "can't reach Plato" page shows (v1.6), and what was said is lost;
  - nothing was heard: that nothing was heard.
- **FR-007** — Plato's new words MUST exist in English and Chinese and follow v2.1 FR-005. The wireframes hold the list.
- **FR-008** — While the tutor is writing, the learner MUST be able to type and talk, and spoken text goes into the box at once. Only sending waits.
  - **Stop** sits where **Send** is and stops the tutor only, not listening. The tutor finishing does not stop listening either.
  - **Send** comes back when the tutor stops writing: it finished, the learner pressed **Stop**, or it failed.

### Changes to the Baseline

- v2 Assumptions: "Dictation is the phone's own" becomes "the phone's own dictation, which still works, and Plato's own microphone (FR-001)".
- v2 Assumptions, out of scope: talking to the tutor moves into this release; the tutor reading aloud stays out.
- v2 lessons as built: the box took no text while the tutor was writing. Now it does; only sending waits (FR-008).

### Key Entities

- **Speech model** — The program on the learner's computer that turns speech into text (FR-003). Not ChatGPT.

## Success Criteria

### Measurable Outcomes

The plan names the clips used below: at least 10 of 5 to 30 s, one of them 15 s, in Chinese mixed with English terms from a real outline, plus one silent clip. Clips in the maintainer's voice stay on her computer, out of the repository, other test runs and release records; SC-002 and SC-003 are measured there. Automated tests use clips made for testing, played in through a test hook that is off in the real app. One check on each device uses the real microphone.

- **SC-001** — On both devices, each clip shows its text in the box and nothing is sent. After "Two ideas." the text follows one space; after Chinese text, a Chinese full stop or a line break, no space. While the text is being made, taps on the microphone and **Send** do nothing. The text stays after a reload. A real-microphone check on each device does the same.
- **SC-002** — With the outline given, its terms are spelled as in the outline in at least 9 of 10 clips; the plan also reports the count without the outline, to show the gain. Wrong characters over all clips are at most <to be set from the measurement on the maintainer's computer>.
- **SC-003** — On the maintainer's computer, the text of a 15 s clip shows within <to be set from the measurement> of the second tap, 20 times out of 20, on both devices.
- **SC-004** — While 20 clips are played (the list twice): a ChatGPT fake that records every call sees none from talking; a search of Plato's data folder, logs, temporary folder and release records finds no sound, but finds a copy planted there first; a network capture shows no connection beyond the phone and the computer.
- **SC-005** — Each failure of FR-006 shows its own line, leaves the box's text as it was, and a letter typed after it shows in the box: the microphone refused on each device, the model removed, the computer's Plato stopped before the phone's second tap (the app's own page shows, and the typed text is back after **Try again**), and the silent clip. Sending the app to the background and reloading the page each drop what was said and show that voice input stopped; a call puts what was said so far into the box.
- **SC-006** — Listening stops by itself at 2 minutes (not before 1:59), and that text shows. While listening, **Send** cannot be pressed, with the box empty or not; after the second tap, once the text shows, it can. With the box empty and nobody listening, **Send** cannot be pressed, and one typed letter makes it pressable. The lesson ending while listening leaves the text readable and not sendable.
- **SC-007** — The new words pass v2.1 SC-006's check over the whole list, in both languages.
- **SC-008** — While the tutor is writing, on both devices: typing works; the microphone starts and stops, and the text shows at once; **Send** is not offered. With listening on before the tutor starts, **Stop** and the tutor finishing both leave listening on. **Send** comes back when the tutor stops, checked once each for finishing, **Stop** and a failed reply; with listening stopped, it sends the typed and spoken text as it stands. Control: the same steps with the tutor not writing give the same box.

## Assumptions

- The speech model is an open one, such as Whisper. Before the plan, the lead picks it and measures it on the maintainer's computer: how much it gets right on the clips, how long a 15 s clip takes, and its size. SC-002 and SC-003 take their numbers from that, and the maintainer sees them before the design is set.
- The model is 1 to 2 GB and is fetched once, when Plato is installed or upgraded to v2.2. The upgrade says how long that takes.
- The computer must be on and awake for the phone to talk, as lessons already need.
- Out of scope: the tutor reading aloud, a spoken back-and-forth, a wake word, telling voices apart, and keeping recordings.
