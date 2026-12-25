# Implementation Plan: Plato v3.1

**Branch** — `docs/v3.1-plan` | **Date** — 2026-12-24 | **Spec** — [Plato v3.1](spec.md)

**Input** — [Feature specification](spec.md) and the [v3.1 wireframes](wireframes/details.html)

**Baseline** — v3 as released. Its chat is not on `main` yet, so names of its files are from its open pull requests.

## Summary

The page records the microphone and sends the sound to Plato in small parts while the learner talks. At the first part, Plato starts a small program that holds the speech model. The program gets the parts, and when the last one is in, it answers with the text and ends. So the model is in memory only while somebody talks, and the end of the program is the end of the sound. The program runs in a macOS sandbox that lets it write no file and reach no network. The page puts the text into the box. The database does not change.

## Technical Context

As in v3. Changes:

- **Speech model** — Qwen3-ASR 0.6B (Apache-2.0, 1.8 GB), run by `mlx-qwen3-asr` 0.4.4 (Apache-2.0) on Python 3.12. The program and Python take about 0.4 GB more. Apple silicon only.
- **Settings** — `PLATO_SPEECH`, the full path of another speech program, for tests. It gets a start-up check and a row in the README's Environment table.
- **Storage** — No migration. The model is in `speech/` in the Plato folder, beside `data/`, so backups and `before-upgrade/` do not copy it.

**Why this model** — Measured with a computer's voice, not yet with the maintainer's. Given the chat's words, it spelled every term right in six recordings and made no other mistake. Whisper large-v3-turbo got Chinese characters wrong, wrote "Music" for the sound of a keyboard, and wrote "of course." for silence in its smaller form. If the maintainer's recordings show something else, the model changes here before the first task starts.

## Constitution Check

- Learner data: the sound stays on the learner's devices, in memory only. The text is unsent text until the learner sends it.
- Usage: none. No teacher is called.
- Outbound requests: one download from Hugging Face, GitHub and PyPI at the upgrade. None while Plato runs.

## Project Structure

```text
scripts/speech/
├── hear.py              # new: the speech program
├── requirements.txt     # new: every package with its hash
└── fetch.sh             # new: `npm run mac:speech`
scripts/mac/             # changed: install and upgrade call fetch.sh; a release holds hear.py
lib/speech/
├── recordings.ts        # new: one program for each recording; its limits and its end
├── program.ts           # new: finds the program and starts it in the sandbox
└── words.ts             # new: picks the words from a chat
app/api/chat/[id]/voice/route.ts   # new
components/plato/teacher/          # changed: the microphone, the line, the reasons
ios/                               # changed: the microphone's reason, its permission, the screen
```

## Implementation Details

### The speech program

Serves FR-003 and FR-005. `hear.py` hears one recording. It loads the model and hears two seconds of silence, so that the first real sound is not slower. It then takes sound on its standard input until that closes, writes one line with the text and ends. The sound is 16 kHz, one channel, 16 bits: 32 KB a second. Given in this form, the library needs neither `ffmpeg` nor a file. The words are the first line of its input, not an argument, since other programs can read arguments.

- **Sandbox** — Plato starts it through `/usr/bin/sandbox-exec` with a profile that refuses the network and every write to a file. Apple calls this command deprecated, but it works on the macOS of the maintainer's computer. If a later macOS drops it, the program does not start and the learner sees "Voice input isn't available."; Plato never runs it without the sandbox. The sandbox costs about 0.8 s for each recording, because macOS cannot keep its prepared graphics code on disk.
- **When it is loaded** — From the first part until the text is made. It is ready after about 1.5 s, while the learner still talks. It takes about 1.8 GB of memory for that time and nothing after. Two devices at once run two programs.
- **Nothing said** — An answer without a letter or a digit counts as nothing heard.

### Fetching it

Serves FR-008. `fetch.sh` puts Python, the packages and the model into `speech/<version>/`. The version, each address and each checksum are in the repository, so every fetch gives the same files. It says the size before it starts.

- A file named `complete` is written last. Without it Plato takes the model as missing, and the next fetch starts that folder anew. With it, a fetch does nothing.
- `service.sh install` and `mac:upgrade` run it before the release is put in place. If it fails, they say so, name `npm run mac:speech`, and go on. That command is also the guide's step. Plato looks for the model at each tap, so it needs no restart.
- On a Mac without Apple silicon it fetches nothing and says why.

### A recording

Serves FR-001, FR-003, FR-006 and FR-007. The page gives each recording an id and sends its parts to `POST /api/chat/[id]/voice`, one after another, about one a second. A part has the recording's id, its own number and a mark on the last one. `GET` on the same address says whether the model is there. Both ask for the passcode as every address of the chat does.

- The first part starts the program with the words of that chat. Each part goes straight into the program, and Plato keeps no copy.
- Each answer says that Plato goes on, or that the program failed, so the page knows within about a second. The answer to the last part holds the text.
- Plato ends the program, and with it the sound, when the text is made, when the page gives up, when the subject is deleted, when no part came for 10 s, when a part is missing or out of order, or when the sound is longer than 2 minutes and 5 s. The next part of an ended recording gets not-found.
- Deleting a subject ends its recordings in the same step as it stops its answers (`deleteSubject`), after the delete is saved. No new one can start for a chat that is gone.
- A program left by a killed Plato sees its input close and ends. Its answer goes nowhere.
- Nothing about a recording is logged but that it failed and the program's exit status: an error's text could quote the words.

### The words

Serves FR-004. Plato gives the program at most 50 words, picked when the recording starts:

1. names from code, the latest first: in blocks of code, in code inside a sentence, and words of the learner's messages that look like a name (an underscore, `::`, a dot or a capital inside, or a digit), which is how a name in a pasted error is found;
2. then other English words of the chat, the latest first.

A word counts once, with the latest spelling. The words come from the `entry` rows of this chat alone.

In a trial with made-up words around the right ones, 50 to 400 words gave the same terms, but `istiod` became "Istio" with each of them, and did not with 11 words. More words also take longer: 0.2 s at 400. The number is checked again with the maintainer's recordings.

### The page

Serves FR-001, FR-002, FR-006, FR-007 and FR-009. The wireframes' details hold the places, sizes, states and words.

- **A tap** asks Plato whether the model is there, then asks the browser for the microphone, then listens. The time starts when sound comes in. A learner who has left the chat meanwhile is not listened to.
- **The sound** is taken with an `AudioWorklet` at 16 kHz. Sending while the learner talks leaves little to send at the end: 2 minutes are 3.8 MB.
- **The end** is the second tap, 2 minutes, or the browser saying that the microphone was taken away (the track is muted or ended).
- **One clock** — The page decides that 30 s have passed since listening stopped. The clock covers the last part, the text, and the wait for a word in an input method. When it runs out, the page drops the request, which ends the program, and shows the reason. A text that comes later is not used.
- **Plato cannot be reached** when a part fails or has no answer after 5 s, as for **Send** in v3. The last part has the 30 s instead, since its answer is the text; a connection that breaks is still noticed at once, and one that goes silent within 25 s by the chat's stream.
- **Into the box** — The text is added by the same function as typing, so it is kept, cleared and restored as v3 does.
- **Interrupted** — While it listens or makes the text, the page keeps a mark for this chat in the tab's `sessionStorage`. A chat that opens or is shown again and finds a mark with no recording of its own removes it and shows "Voice input was interrupted." In the phone app, a page that is hidden ends its recording; on a computer it does not. The mark holds no words.
- The two reasons a browser gives are told apart by the name of its error: `NotAllowedError` and `NotFoundError`. Any other error shows "Voice input isn't available."

### The phone app

Serves FR-001, FR-003 and FR-006. Three changes, so a new build:

- `NSMicrophoneUsageDescription` in both `Info` files, with its Chinese in `InfoPlist.xcstrings`.
- WebKit asks a second time for each page that wants the microphone. The app answers for Plato's own pages (`requestMediaCapturePermissionFor`) and refuses all others.
- The page tells the app when it starts to listen and when that is over, through the message handler it has. The app keeps the screen on in between (`isIdleTimerDisabled`), and ends that itself when a page is loaded, when its content is lost, when "Can't reach Plato" shows, and in the background.

The app before this one has no reason for the microphone, and iOS is expected to close such an app when a page asks for it. So the new app is installed before Plato is upgraded.

### Upgrade and going back

Nothing in the data changes, so going back to v3 needs only the README's present steps; `speech/` can stay or be deleted. A staged upgrade waits as in v3: the tap that starts listening counts as being there for 5 minutes, and listening ends after 2.

No part of v3.1 is merged before v3 is released, the phone app's included: Plato and the phone app are both built from `main`. So v3.1 has a build of the phone app of its own.

## Verification

- **Without a model** — CI runs on Linux, so there a scripted speech program stands in. It writes down the words and a count of the sound it was given, and answers, fails or hangs as told.
- **With the model (SC-001, SC-004, SC-005)** — On the Mac before a release, with recordings made by a computer's voice.
- **The maintainer's recordings (SC-002, SC-003)** — By the lead, on her computer. Only counts are written down. The recordings and the texts are deleted after.
- **The sandbox** — A program started the same way tries to write a file and to open a connection, and both are refused; without the sandbox both work.

**Tried so far** — On the maintainer's computer (M6, 24 GB) with a computer's voice.

| Question                                         | Result                                                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| A 15 s recording, a new program each time        | without the sandbox 0.5 s (20 runs); in it at most 1.3 s (10 runs), ready 1.5 s after its start |
| A 120 s recording in the sandbox                 | 4.7 s, 5 runs                                                                                |
| Silence and a keyboard, 11 of the chat's words   | nothing written, 20 of 20 each, without the sandbox                                          |
| The same with 0 to 400 words, in the sandbox     | nothing written, 5 of 5 each for every number of words                                       |
| Sound at 16 kHz from an `AudioWorklet`           | works in WebKit with a made tone                                                             |

**Not known yet**

- Both N of SC-002 and SC-003, and the number of words: they wait for the maintainer's recordings.
- The first recording after the computer starts.
- Whether the program can use the graphics chip when a LaunchAgent starts it (T001).
- How Chromium's fake microphone is used in a test: a first try gave no sound (T003).
- Whether the tab's `sessionStorage` is still there after iOS has closed the page's content (T004).
- Not tested before the release: a real phone's microphone, and a real call.

The order of work is in [tasks.md](tasks.md).
