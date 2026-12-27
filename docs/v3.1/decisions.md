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

## T005 — The box when the keyboard closes

Cause, reproduced on v3 in the Simulator: the app's keyboard layout guide moves the web view's lower edge at once, so the page takes its full height while the keyboard is still going down, and the box is drawn behind it.

### D70 The way

The page animates the box; the app tells it when and for how long.

- The app, on `keyboardWillHide`: dispatches `plato-keyboard-hide` on the page's window, `detail` = the notification's duration in ms (383 in the Simulator).
- The app, on `keyboardDidHide`: dispatches `plato-keyboard-hidden`. On `keyboardWillShow`: dispatches `plato-keyboard-show`.
- The page: at `plato-keyboard-hide` it holds the chat page at the window's height, so that a grown window is not drawn with the box already at the bottom. Each time the window then gets taller at the same width, it sets that height to the window's and moves the box from that many points higher to its place, over `detail` ms, along the keyboard's curve as recorded, written as a `linear()` easing in shares of `detail` (the keyboard arrives at 43.5 % of it). The moves add up (`composite: "add"`): a drag that lets go gives a small step and then a large one.
- The page stops listening, and stops any move under way, at `plato-keyboard-hidden`, at `plato-keyboard-show`, or `detail` + 200 ms after the hide; it lets the height go then too.
- The event reaches the page before the window grows: the app sends it when the keyboard is about to hide, before the keyboard's animation lays the web view out again (3 to 25 ms earlier in the recordings). A window that grew first moves nothing, which is what v3 does.
- A `detail` that is 0, missing or not a number moves nothing.
- A page without the listener behaves as with v3. An app of v3 sends no event, so the page moves nothing.
- Reduce Motion needs no case of its own: the box only goes with the keyboard.

### D71 The bar and the drag

- The app's web view is a `WKWebView` subclass whose `inputAccessoryView` is nil.
- `keyboardDismissMode = .interactive` on the web view's scroll view and, at each `keyboardDidShow`, on every `UIScrollView` under the web view: the chat scrolls in one of its own, which the outer setting does not reach.
- Where that inner one is not found, a drag only scrolls and a tap still closes. WebKit's view tree is not an API.
- During the drag the page follows the keyboard by itself; nothing is animated.

### D72 How close the box stays

The limit: in every frame the box's lower edge is at most a third of the keyboard above the higher of the keyboard's top and where the box comes to rest (105 pt with a home bar, 82 pt without), and the keyboard never covers the box. **Not met yet.** Simulator recordings, measured by the place of the box's "+" button, one recording of each case:

- A tap that closes: at most 89 pt above with a home bar, 65 pt without, except **Send** (217 pt with a home bar, 81 pt without) and a picture in the box (147 pt, 61 pt). In some closes the box is covered for one or two frames at the start.
- A half drag that comes back: the keyboard covers the lower row of the box, about 20 pt, for up to 13 frames.

A drag that lets go and closes is not the keyboard's slide. UIKit starts its own move (0.14 s after a flick, 0.22 s after a stop half-way), takes it as done about 25 ms later and resigns the first responder, so the keyboard is gone within one frame and the box follows it late.

Why the move ends early is not known. Messages in the same Simulator slides the keyboard all the way. Tried, and the keyboard still went in one frame: the page's lower edge not tied to the keyboard; no script sent to the page when the keyboard starts to hide; the web view's main scroll view left without `keyboardDismissMode`; the page's animation off, on a test page; a page with no script at all, so no code of the page scrolls or moves anything during the drag, where the keyboard went from the same height in one frame. With the form bar shown the drag did not move the keyboard at all, so that could not be compared. Safari's pages do not close the keyboard by a drag. Nothing is added for this. Whether an iPhone does the same is not tested.

### D73 How it is checked

- Recordings, frame by frame, of: a tap, a drag, a half drag, one line, five lines, a picture, the teacher writing, **Send**; with a home bar and without.
- Page tests (`e2e/v31-keyboard.spec.ts`): `plato-keyboard-hide` with no `plato-keyboard-hidden`, then a taller window: the box never moves up, and ends at the bottom; a window that grew before the event moves nothing; so does a `detail` of 0, none or a string.
