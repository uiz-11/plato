# Decisions: Plato v3.1

Choices a task leaves open, settled before its code (see `docs/contributing.md`). The numbers of each task are in [tasks.md](tasks.md#format).

## T001 — The speech program and its fetch

What is said of the model and of the sandbox was seen on this computer with a throwaway build of the program and a computer's voice.

### What T002 calls

- **D1** (T001) The program is started as `hear <model file>`, with no other argument. `fetch.sh` alone adds `--warm`, which asks the model even when nobody speaks: without that, its one second of silence would stop at the speech check and prepare none of the model's graphics code. It takes `HOME` and `PATH` as given and needs no other variable; Plato starts it with `HOME=/var/empty` and `PATH=/usr/bin:/bin`.
- **D2** (T001) Its input is one line of UTF-8, the words joined with `, ` (the line is empty when the chat has none), then the sound until the input closes: 16 kHz, one channel, signed 16-bit little-endian, with no header. A last odd byte is dropped. It loads the model before it reads, so the model loads while the learner talks. The program adds the fixed line and leaves words out itself (D6); the caller passes its words as they are.
- **D3** (T001) When the input closes it writes one line to its output, `{"text":"…"}`, and exits with 0. An empty text means nothing was heard. Any failure is another exit status and nothing on the output; input without the first line's end is a failure. What it writes to its error output is not for logging, since it can quote the words.
- **D4** (T001) The addresses, sizes and checksums are in `scripts/speech/pins`, one `NAME=value` a line, read by `fetch.sh` and by T002. In the Plato folder the model is `speech/model-<m>.bin` and the program `speech/hear-<p>/`, which holds `hear` and `whisper.framework`. `<m>` is the first 16 hex digits of the model's checksum; `<p>` the first 16 of the SHA-256 of `hear.swift` followed by the framework archive's checksum. A release holds `scripts/speech/`, so each release names its own.

### The sandbox

- **D5** (T001) `/usr/bin/sandbox-exec -D METAL=<dir> -p <profile> <hear> <model>`, where `<dir>` is `com.apple.metal` in the real path of `getconf DARWIN_USER_CACHE_DIR`, and the profile is exactly the line in `scripts/speech/profile.sb`:

  ```
  (version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (literal "/dev/null") (subpath (param "METAL")))
  ```

  `fetch.sh` runs the program with the same line. Seen: a write outside the folder and a connection are refused; a write inside works.

### Hearing

- **D6** (T001) The prompt is the words, then `。`, then the fixed line; without words, the line alone. While it has more than 223 tokens by the model's own count, the last word of the list is left out. One under the model's room of 224, so that nothing is dropped from the front.
- **D7** (T001) A sound shorter than 1 s goes to the model as it is, with no silence added: with half a second on each side, `对` came back as `Tuổi`. Only the speech check gets silence, up to its 3 s window.
- **D8** (T001) A text that could be the model's own is checked by hearing the sound a second time without the fixed line (the words alone, or no prompt). This is done when the whole text, without punctuation and case, is a run of words of the fixed line, or is `you` or `thank you`, which the model writes for noise. When the two texts differ, nothing was heard; when they agree, the first is the answer. It applies at any length. A text with no word in it, punctuation alone, is nothing heard. Why: a hum of `嗯` came back as `Okay, let's go on.`, `On.`, `Thank you.` or `you` under every prompt tried, and silence around it did not help, nor did the model's own confidence tell it from a real word; the second time it gave something else (`En`, `Un`, `end`, `and`), while `好`, `OK`, `Okay` and `继续`, really said, gave the same both times. The second run takes about 1 s more, for these texts only. Known gaps, seen with three computer voices: a hum that is heard as the same part of the line without any prompt too (one of 0.38 s came back as `On.` both times) passes, and a hum often becomes a word outside the rule, such as `Amen.`, `Bye.` or `Oh, look.`, with every prompt. No list of words is kept against these: the text only goes into the box and is not sent by itself. A hum was never written as one of the chat's words.
- **D9** (T001) Conversion to simplified characters goes character by character. A character of GB2312 stays as it is, and any other goes to macOS's `Hant-Hans`. `於`, `後`, `徵`, `夥`, `摺` and `麽` are in GB2312 and are converted too. The words `瞭解` and `藉口` are replaced by `了解` and `借口`, and `瞭望` stays: `瞭` is not in GB2312. `乾` is in GB2312 for `乾隆` and `乾坤`, which stay; anywhere else it becomes `干`, or `乾净` would reach the box. Why: the conversion of a whole text also spoils words that are simplified already, `显著`, `编著` and `乾隆` among them. Afterwards a half-width `, ? ! : ;` with a Chinese character right before or after it becomes a full-width one, and the spaces around it go; between two words that are not Chinese, as in `a, b` and `3:15`, it stays. Of GB2312's 6763 characters it changes 18, so no list of words to spare could be trusted. Known gap: `著` is in GB2312, so a traditional `看著` or `听著` stays. The prompt leans the model to simplified characters and such a word reads well enough; `著` does not count against "no traditional character". It is looked at again if SC-002's recordings show one.
- **D10** (T001) The other settings are those of the plan's measurements: beam search, no timestamps, 4 threads, `temperature_inc` 0.2, the prompt carried through the recording, flash attention on, and a speech check that needs 0.3. The language is Chinese or English, whichever of the two the model finds likelier, not its guess among all: a lone `对`, in a chat with 50 words, came out as Dutch (`Doei.`), and now as `对.`; the errors in 12 Chinese and 3 English recordings stayed the same, and so did the time. Known gap: a very short, sharp `对` is still misheard.

## T002 — Recordings and words on the server

### What the page calls

All on `/api/chat/[id]/voice`. Every answer is JSON with `Cache-Control: no-store`, as the chat's other addresses.

- **D20** (T002) A part is `POST ?recording=<r>&part=<n>`, with `&last=1` on the last one. The body is the sound alone, as `application/octet-stream`: 16 kHz, one channel, signed 16-bit little-endian. `<r>` is made by the page for each recording (`crypto.randomUUID()`; 8 to 64 letters, digits and `-`). `<n>` counts from 0. The page sends the next part only after the answer to the one before. A part is at most 256 KiB (8 s), so a page that fell behind sends what it has in several. The last part may be empty. Why the address: the body stays raw sound, and no header of our own is needed.
- **D21** (T002) The answers, the first that applies:

  | Case                                                                                | Status | Body                                       |
  | ----------------------------------------------------------------------------------- | ------ | ------------------------------------------ |
  | The passcode is missing or old                                                      | 401    | `{"error":"Unlock Plato first"}`           |
  | The subject is gone, also while the text was made                                   | 404    | `{"error":"No such chat"}`                 |
  | A part that cannot be read: no `recording`, a bad `part`, over 256 KiB              | 400    | `{"error":"Bad part"}`                     |
  | The recording has ended, was given up, or this part is out of order (which ends it) | 404    | `{"error":"No such recording"}`            |
  | The speech program is missing, did not start or failed                              | 200    | `{"state":"failed"}`                       |
  | Go on                                                                               | 200    | `{"state":"listening"}`                    |
  | The last part: nothing heard                                                        | 200    | `{"state":"nothing"}`                      |
  | The last part: the text                                                             | 200    | `{"state":"text","text":"…"}`, never empty |

  A program that fails between two parts is told to the next one. Why `failed` is not an error status: the page must tell it from "Plato cannot be reached", which is a request that fails, has no answer, or gets a status 500 or above.

- **D22** (T002) `GET` answers 200 `{"ready":true}` or `{"ready":false}` (also 401 and 404 as above). Ready means that the model and the program that `scripts/speech/pins` name are both in `speech/`; with `PLATO_SPEECH`, that this file is there. It says nothing about whether they work: that shows as `failed` at the first part. It counts as the learner being there, as the plan says of the tap.
- **D23** (T002) A page that gives up sends `DELETE ?recording=<r>`, with `keepalive` so that it also goes from a page that is closing. The answer is 200 `{"state":"ended"}`, also for a recording that is over or was never there, and a part of that recording that arrives later gets "No such recording". The page may abort its pending request too, but that alone is not relied on: between two parts there is no request to drop. A page that just goes away is covered by the plan's 10 s and 35 s.

### The speech program in tests

- **D24** (T002) With `PLATO_SPEECH`, Plato starts that file as `<file> <chat id> <recording id>`, with the input and output of D2 and D3. The real program's arguments are as in D1.
- **D25** (T002) A test's server is started with `speechEnv()` from `e2e/speech.ts`: `PLATO_SPEECH` is then a small script, written beside the run's database, that runs `e2e/fake-hear.mjs`, which reads and writes beside it. The same file has:
  - `speechDoes(chatId, what)` before the tap, `what` being one of `{ text: "…" }`, `{ text: "" }` (nothing heard), `{ fail: "start" }` (ends at once), `{ fail: "hearing" }` (ends with a failure after the last byte), `{ hang: true }` (never answers), or `{ text: "…", afterMs: 12000 }`. Without it the text is `heard`.
  - `speechGot(chatId)` gives, for each recording of the chat in the order they started: `{ recording, words, bytes, sha256, pid, closed }`. `bytes` counts the sound, without the line of words, and grows while it arrives; `sha256` is of the sound and is set when the input closes (`closed`).

  A missing model cannot be made this way without touching the other tests: a page test answers the `GET` itself (`page.route`), and T002's unit tests cover the server's side.

### The words

- **D26** (T002) Words that only blocks of code hold take at most 10 of the 50 places, and free places are not filled with more of them. The rest of the plan's rules and the order given to the model are unchanged. Why: with a made-up lesson that held the 17 terms of SC-002, the earlier rule (25, and more when places were free) filled the list with names such as `url`, `server` and `proxy_pass`, which pushed out `Traefik` and `Pydantic`.

  Measured with a computer's voice (Tingting), the program of T001 and the words Plato's rules pick from a lesson written and fixed before the first run. Set 1 is the plan's 10 recordings. Set 2 is 10 more on Kubernetes and Go with a lesson of their own, written so that the choice was not fitted to set 1. Terms right of 10, and characters wrong:

  | Words given                                  | Set 1               | Set 2               |
  | -------------------------------------------- | ------------------- | ------------------- |
  | Blocks up to 25, free places filled (before) | 5, 3.3 %            | 5, 6.1 %            |
  | Blocks up to 10, not filled (chosen)         | 9, 1.8 % (41 words) | 5, 4.8 % (30 words) |
  | Blocks up to 5, not filled                   | 9, 1.8 % (36 words) | 5, 4.8 % (25 words) |
  | Control: the terms alone                     | 9, 1.1 %            | 5, 4.8 %            |
  | Control: the terms alone, reversed           | 10, 0.7 %           | 7, 3.2 %            |
  | Control: no words                            | 2, 6.9 %            | 3, 8.0 %            |

  The criterion was first 9 of 10 on both sets. It was changed after set 2 was seen: with its 14 terms alone, set 2 also reaches only 5, so no rule for picking could pass it. What is asked instead: SC-002, which means the plan's 10 recordings, is met (9 of 10, 1.8 %), and on both sets the chosen rule gets as many terms as the terms alone and fewer characters wrong than before. 10 and 5 tie, and 10 was preferred beforehand.

  **Open:** set 2 is not passed. With another installed Chinese voice (Meijia, Taiwan) the chosen rule got 8 of 10 with 1.9 % wrong, and the terms alone 6. So the voice's English is part of it; how much is the model is not known. A person's voice is measured in T006. `kubectl` was not in the list, and no rule was added for it.

## T003 — The microphone in the chat

- **D40** (T003) A test plays a recording by putting its own `getUserMedia` into the browser before the page loads (`e2e/microphone.ts`): it gives the page a sound stream of the test's own instead of the microphone's. It works the same in Chromium and in WebKit, and no test opens a real microphone. Plato's code has no hook for it, so there is none to be left on in the real app. The Simulator's way is T004's.
- **D41** (T003) The page is in the phone app when it finds what D61 names. With an app from before this release, a tap shows "Voice input isn't available." and asks for nothing.
- **D42** (T003) The sound is taken by an `AudioContext` of 16 kHz, made after the microphone is allowed, so the browser does the conversion. The browser's own treatment of a voice (echo, noise, loudness) stays as it is by default.
- **D43** (T003) The page goes by the sound that came in and not by a clock: "Listening" and its time start with the first of it, a second is 16,000 samples, and listening stops at 120 s of it. A page in the background slows its clocks, but not its sound. If no sound comes within 5 s of **Allow**, the microphone does not work, and the page shows "Voice input isn't available."
- **D44** (T003) What the page does with an answer that is none of the three states of D21:

  | Answer                  | The page                                                                                     |
  | ----------------------- | -------------------------------------------------------------------------------------------- |
  | No such chat            | leaves the chat, as v3 does                                                                  |
  | No such recording       | shows "Voice input was interrupted.": Plato was started anew, or the computer slept          |
  | 401                     | goes to the passcode, as v3 does. Back in the chat, it says that voice input was interrupted |
  | 500 or above, no answer | "Can't reach Plato…"                                                                         |
  | Anything else           | shows "Voice input isn't available."                                                         |

- **D45** (T003) A box holds at most 10,000 characters, as v3 says. Spoken text that goes past that is cut there, as pasted text is.
- **D46** (T003) While the text is made or Plato can't be reached, the microphone is `aria-disabled` and not `disabled`: it does nothing, but somebody who uses the keyboard keeps their place on it.
- **D47** (T003) On a phone's browser, going to another app ends a recording as it does in the phone app. A phone is a device without a pointer that can hover, as everywhere in the chat.
- **D48** (T003) In one row, an empty box starts the line 6 to the right of the cursor's place, and a box with text keeps at least 12 free between the text and the line, on a computer. Why: the cursor stood on the red dot, and a text that just fitted touched it.
- **D49** (T003) On a computer, when the spoken text goes into the box and nothing on the page has the focus, the box takes it, the cursor at the end, without scrolling. Why: a press of the microphone with the mouse leaves the focus nowhere, and Enter did not send. Anything else that has the focus keeps it. A phone, the phone app included, is left alone, so no keyboard opens.
- **D100** (T008) `spoken` classifies windows of 1.5 s that overlap by 0.75, so it answers every 0.4 s, and prints a line for each: `no <seconds>`, or `yes` the first time speech is at 0.3, then it ends. Why: the `no` lines say how far it has listened.
- **D101** (T008) The answer to a part that is not the last holds `anybody`: true once somebody was heard; false when nobody was and the listener is at most 2 s of sound behind; absent otherwise, also when the listener is missing or gone. The page shows the line when `anybody` is false and it has sent 5 s of sound or more, and on no other answer. Why: a listener that hangs or fails must never bring the line.
- **D102** (T008) With a scripted speech program (`PLATO_SPEECH`), only a scripted listener is started, from `PLATO_SPOKEN`. A build of `spoken` that fails leaves voice input ready. Why: no test starts a real program by chance, and the line is only a help.

## T004 — The phone app's microphone

### Between the page and the app

- **D60** (T004) The page uses the message handler the app already has, `plato`, with `{ voice: true }` and `{ voice: false }`. It sends `true` at the tap that starts voice input, before it asks for the model or the microphone, and `false` once that is over: the text is in the box, a reason shows, or voice input is given up (the learner leaves the chat inside the page, or the subject is deleted). A repeat of either is harmless. The app takes it, as the other messages, only from the main frame of a page of Plato's address. Why one flag: the app only needs to know how long to keep the screen on.
- **D61** (T004) The app sets `window.platoApp = { voice: true }` at the start of each page. The page is in the phone app when it has this or the handler, `window.webkit?.messageHandlers?.plato`. With the handler and no `platoApp.voice`, the app is one from before this release: the page shows "Voice input isn't available." and does not ask for the microphone, since iOS would close that app. A global and not an attribute of `<html>`: React removes what it does not know there when it draws the whole page anew.
- **D62** (T004) The screen stays on (`isIdleTimerDisabled`) from a `true` until the first of: a `false`, a new page begins to draw, iOS closes the page's content, "Can't reach Plato" shows, and the app goes to the background. A move inside Plato's page loads no new page, so there the page's `false` ends it (D60).

### The permission

- **D63** (T004) The app answers WebKit's question for the microphone itself (`requestMediaCapturePermissionFor`). It grants it only for the microphone alone, to the main frame, when the origin's scheme, host and port are those of Plato's address. Everything else is refused, the camera by `getUserMedia` too; taking a picture for a message does not go through this question. iOS's own question for the app still shows once. The rule is a function of its own that needs Foundation only, so that a small program can also run it on the Mac.
- **D64** (T004) `NSMicrophoneUsageDescription` is in both `Info` files and, in both languages, in `InfoPlist.xcstrings`, with the sentence of wireframes F.

### How it is checked

- **D65** (T004) The tests run in the Simulator against the fake Plato, and never open the Mac's microphone: a Debug build started by a test (with `PLATO_TEST_ADDRESS`) turns on WebKit's mock capture devices (`mockCaptureDevicesEnabled`, a private setting), and `check-release.sh` looks that this is not in Release. Two guards come before any capture: `ios/test.sh` revokes the microphone for the app on the Simulator it uses (the mock still gives sound then), and the app grants nothing in a test unless the mock setting reads back as on. Each test that records also checks that the track is a mock device. A test of a refused microphone starts the app with `PLATO_TEST_REFUSE_MICROPHONE`, and the app then refuses it. Leaving the mock off does not do that: in the Simulator the setting reads as on without being set. Tried on the iPhone 17 Simulator, iOS 27.2, with the microphone revoked for the app: a page got "Mock audio device 1", 16 kHz, with a signal; WebKit asked the app's `requestMediaCapturePermissionFor`, and no alert of iOS showed. So with the mock iOS's own first question is not seen by a test.
- **D66** (T004) Each line of T004's Verify:

| Line                                                                                                         | Check                                                                                                                                                                                                                                         | When       |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| The reason in both builds and both languages                                                                 | `check-release.sh`, as for the camera                                                                                                                                                                                                         | now        |
| The mock setting is not in Release                                                                           | `check-release.sh`; seen red once with it let into Release                                                                                                                                                                                    | now        |
| Plato's page gets the microphone without a second question                                                   | a fake page calls `getUserMedia` and writes what it got; again after a reload. Red without the app's answer                                                                                                                                   | now        |
| D63, each condition by itself                                                                                | on the Mac, the function with only the type, the frame, the scheme, the host and the port wrong, one at a time, and with all right                                                                                                            | now        |
| A page of another address does not get it                                                                    | a frame from a second fake Plato on another port, allowed to ask by the outer page                                                                                                                                                            | now        |
| A frame of Plato's own address does not get it                                                               | a frame on the same address                                                                                                                                                                                                                   | now        |
| The camera is refused                                                                                        | `getUserMedia` for video, and for audio with video                                                                                                                                                                                            | now        |
| Each refusal above is the app's                                                                              | the frame or the page is seen to run, and the error is `NotAllowedError`, not a missing device or a call that never ends                                                                                                                      | now        |
| The screen stays on                                                                                          | a fake page sends D60's messages, and the trace records what `isIdleTimerDisabled` reads. Each end of D62 starts from on and is seen to turn it off: `false`, a new page (a reload too), lost content, "Can't reach Plato" and the background | now        |
| A frame's message is not taken                                                                               | a frame of the same address sends `{ voice: true }`, and the screen setting stays off                                                                                                                                                         | now        |
| `window.platoApp` is there                                                                                   | a fake page reads it on a first load and after a reload                                                                                                                                                                                       | now        |
| An app from before shows that voice input isn't available, and does not ask                                  | the page's side                                                                                                                                                                                                                               | T003       |
| The screen in the real chat, and after each reason                                                           | the same trace, with T003's page                                                                                                                                                                                                              | after T003 |
| The program gets the app's sound: 16 kHz, one channel, 16 bits, its length within 0.2 s of the time listened | T003's page against a real Plato with the scripted speech program. Whether it is the right sound is not tested                                                                                                                                | after T003 |
| SC-001 and SC-005 in the app; each way of leaving says once that it was interrupted                          | UI tests with T003's page                                                                                                                                                                                                                     | after T003 |
| Every test of v3 passes, and the screenshots equal the present app's                                         | `ios/test.sh`, and screenshots of both apps at both widths compared pixel for pixel                                                                                                                                                           | at the end |

- Whether the tab's `sessionStorage` outlives a page whose content iOS closed (the plan's "Not known yet") is tried with a fake page before T003 builds on it, and written here.

## T007 — The swipe back

### The way

- **D90** (T007) The app has a gesture of its own, and the page only changes when the finger lets go. Both ways were tried in the Simulator. iOS's gesture goes by the pages that were open before, not by the arrow: on a chat the app opened on, it does nothing. The page does not follow the finger; a recording of this was seen before the code.
- **D91** (T007) The gesture is a `UIPanGestureRecognizer` on the web view. It takes a finger that went down at most 16 pt from the web view's left edge, judged by where it went down and not by where the gesture began. It fails at once when the finger starts off more up or down than to the right, and when the finger has not moved 10 pt in 0.3 s, so that a long press at the edge is as before. For such a touch, and no other, every gesture of the page waits for it to fail, or WebKit's long press takes a slow start for its own. The app cannot keep the touch from the page, which hears all of it, but a swipe ends in no click.
- **D92** (T007) The finger lets go more than a quarter of the width to the right of where it went down: a swipe. Otherwise, and when iOS cancels the touch, nothing happens. Only where the finger lets go counts: one that went further and came back does nothing.

### Between the app and the page

- **D93** (T007) On a swipe the app dispatches `plato-swipe-back` on the page's window, with no detail. It decides nothing else. What the arrow is and what covers it are the page's, so that a later page can change them without a new phone app.
- **D94** (T007) The arrows back carry `data-slot="back-arrow"`: the chat's, and the one on the page that is not found. The wordmark on Subjects and Settings leads to `/` too and is not an arrow.
- **D95** (T007) An arrow is free when there is one, no menu or dialog is open, and the point at its middle belongs to it. With more than one, the topmost counts.
- **D96** (T007) On `plato-swipe-back` the page presses the arrow when one is free. Otherwise it does nothing.
- **D97** (T007) The page of the Plato before this one does not listen, so there a swipe does nothing. The swipe works once Plato holds this page.
- **D98** (T007) The menu closes by itself when a finger moves outside it, and would be gone before the swipe ends. So while the arrow is not free when a finger goes down within 16 pt of the left edge, the page keeps that finger's moves from everything on it. It keeps back nothing else: a tap at the edge does what it did, which closes the menu and a large picture. The page does this only in the phone app, and only for touch. It stops the events and does not prevent what the browser does with them, so what covers the arrow still scrolls. The finger is let go when it lifts or iOS cancels it, and the next one is judged again.

### How it is checked

All in a Simulator of the task's own, against the fake Plato, or a real Plato with a temporary `HOME` and data folder on a port of its own. Nothing touches the maintainer's computer's services or data.

| Line of T007's Verify                                                                       | Check                                                                                                          |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| SC-010: each page with an arrow, 5 times, from Subjects and opened on it                    | a UI test on a chat, a new subject and the page that is not found, comparing where the swipe and the arrow end |
| SC-010: Subjects after coming back, and Settings                                            | 5 swipes each, the address unchanged                                                                           |
| SC-010: a picture shown large, the ⋯ menu, the question before deleting, a delete under way | 5 swipes each, what was open is still open                                                                     |
| SC-010: from 10 pt and from 40 pt                                                           | a drag from each                                                                                               |
| D91: the edge of 16 pt                                                                      | a swipe from 14 pt goes back, one from 20 pt does not                                                          |
| SC-010: a wide table and a wide code block, at their right and left ends                    | the block's scroll place and the page                                                                          |
| SC-010: a short drag held and let go                                                        | one drag to under a quarter                                                                                    |
| D92: the quarter                                                                            | a drag of 0.3 of the width goes back, one of 0.2 does not                                                      |
| SC-010: text in the box, the keyboard open, Plato not answering                             | one swipe in each; the chat opened again holds the text                                                        |
| D91: a tap at the left edge                                                                 | on Subjects, and with the menu or a large picture open: it does what it did before                             |
| D91: a long press and a vertical drag at the edge                                           | a long press at 10 pt selects as before; a vertical drag from the edge scrolls                                 |
| D91: the 10 pt and 0.3 s                                                                    | a finger held 0.5 s and then dragged does not go back; a slow drag that starts at once does                    |
| D98: what covers the arrow still scrolls                                                    | nothing on the page covers the arrow and scrolls today: a unit test shows that no event is prevented           |
| D98: the finger is let go                                                                   | after a cancelled touch, a drag from beyond 16 pt closes the menu by itself as before                          |
| SC-005: leaving while Plato listens                                                         | a swipe while listening says what the arrow says, once                                                         |
| A finger that goes out and comes back                                                       | one of XCTest's private calls, in the test target alone; 10 runs, and recorded as not tested if they differ    |
| Passcode, then a chat left by the swipe; a deleted chat before another; Subjects after each | a UI test with a real Plato                                                                                    |
| The new app with the page before                                                            | a swipe on that page: the address unchanged                                                                    |
| The other tests of the app                                                                  | CI                                                                                                             |

The page's side also has tests in Chromium and WebKit: each way of D95 by itself, with events in the app's place.

Tried in the Simulator before the page's code: `delaysTouchesBegan` changes nothing in what this web view's page hears. With the gesture and a real Plato, the ⋯ menu closed at the first of 5 swipes. With D98's rule it stayed open through all 5, as a large picture and the question did, and a tap at the edge did what it does without the rule.

## The phone app's keyboard

- **D120** In the chat the app keeps the page its full height while the keyboard comes and goes, and the page moves the chat and the message box in step with it (`lib/phone-keyboard.ts`): the top bar does not move, and no blank part opens. At each height the move lays out, the script tells the chat page (`plato:laid-out`), which places the chat itself: at its end, or holding a question over its blank space (v3.2 D41). The page says that it does this; every other page, and a Plato that says nothing, is laid out above the keyboard by the web view's height as before. The bar with arrows and a check mark above the keyboard is gone. `T005` stays open: closing the keyboard by dragging from the chat down into it comes in the next pull request, and until then a tap on the page closes it. Going up, the move starts when the keyboard is seen to move, since it is at times drawn late, so for up to a tenth of a second the keyboard is over the box; going down it starts when the app is told. Why: with the web view shrunk, the page was laid out again at each step and jumped.
