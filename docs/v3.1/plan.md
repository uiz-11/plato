# Implementation Plan: Plato v3.1

**Branch** — `docs/v3.1-plan` | **Date** — 2026-12-26 | **Spec** — [Plato v3.1](spec.md)

**Input** — [Feature specification](spec.md) and the [v3.1 wireframes](wireframes/details.html)

**Baseline** — v3 as released, after its next update has removed the old code (v3 T010 and T011).

## Summary

The page records the microphone and sends the sound to Plato in small parts while the learner talks. At the first part, Plato starts a small program that holds the speech model. The program gets the parts, and when the last one is in, it answers with the text and ends. So the model is in memory only while somebody talks, and the end of the program is the end of the sound. The program runs in a macOS sandbox without the network. The page puts the text into the box. The database does not change.

A later phone app also mends one thing of v3: the box jumps when the keyboard closes.

## Technical Context

As in v3. Changes:

- **Speech model** — Whisper large-v3-turbo (MIT, 1.6 GB), run by whisper.cpp's own framework for Apple systems (MIT, 67 MB to download), release `b5907`. The maintainer's recordings chose it (spec, Assumptions). Apple silicon only.
- **Speech program** — One Swift file, built on the learner's Mac with Apple's Command Line Tools. No Python and nothing from Homebrew.
- **Settings** — `PLATO_SPEECH`, the full path of another speech program, for tests. Plato starts that one directly, without the sandbox, which Linux does not have. The Mac service (`PLATO_SERVICE=1`) does not start with it set. It gets a start-up check and a row in the README's Environment table.
- **Storage** — No migration. The model is in `speech/` in the Plato folder, beside `data/`, so backups and `before-upgrade/` do not copy it.

## Constitution Check

- Learner data: the sound stays on the learner's devices, in memory only. The text is unsent text until the learner sends it.
- Usage: none. No teacher is called.
- Outbound requests: two downloads at the upgrade, from Hugging Face and GitHub. None while Plato runs.

## Project Structure

```text
scripts/speech/
├── hear.swift           # new: the speech program
└── fetch.sh             # new: `npm run mac:speech`
scripts/mac/             # changed: install and upgrade call fetch.sh
lib/speech/
├── recordings.ts        # new: one program for each recording; its limits and its end
├── program.ts           # new: finds the program and starts it in the sandbox
└── words.ts             # new: picks the words from a chat
app/api/chat/[id]/voice/route.ts   # new
components/plato/teacher/          # changed: the microphone, the line, the reasons, the box and the keyboard
ios/                               # changed: the microphone's reason, its permission, the screen, the keyboard
```

## Implementation Details

### The speech program

Serves FR-002, FR-003, FR-005 and FR-006. `hear.swift` hears one recording. It loads the model, then takes its input until that closes, writes one line with the text and ends. The first line of the input is the words, not an argument, since other programs can read arguments. The rest is the sound: 16 kHz, one channel, 16 bits, 32 KB a second.

- **Whether anybody spoke** — Whisper writes words for silence and for a keyboard. So the program first asks macOS's own sound classifier (SoundAnalysis) whether there is speech. Below 0.3 the answer is "nothing heard" and the model is not asked. A sound shorter than the classifier's 3 s is made as long with silence.
- **The language** — Chinese or English, whichever the model finds likelier in each recording (decisions D10).
- **The words** — They go to the model as its prompt: a list, then the fixed line `好，我们继续。Okay, let's go on.` A list alone made the model leave out commas in 5 of 11 recordings, and FR-002 asks for punctuation. The line is in both languages, because a Chinese one alone, in a chat without words, turned 2 of 8 English sentences into Chinese (FR-005). A chat without words gives the line alone. The prompt is kept for the whole recording, not only its first 30 s. The model takes 224 tokens and drops the first ones when there are more, so the program itself leaves out words from the end of the list until all fit.
- **Simplified characters** — The model sometimes writes a traditional one. macOS's own conversion turns them into simplified ones. It spoils some words that are simplified already, such as 显著 and 瞭望, so characters of GB2312 stay as they are (decisions D9).
- **Sandbox** — Plato starts it through `/usr/bin/sandbox-exec` with a profile that refuses the network, and every write but to macOS's folder of prepared graphics code (`com.apple.metal` in the user's cache folder). Without that folder each start takes 6 to 9 s, with it about 0.5 s. No sound goes there: its size does not change with recordings. Apple calls the command deprecated. If a later macOS drops it, the program does not start and the learner sees "Voice input isn't available."; Plato never runs `hear` without the sandbox.
- **When it is loaded** — From the first part until the text is made. It takes about 2 GB of memory for that time and nothing after. Two devices at once run two programs.

### Fetching it

Serves FR-008. `fetch.sh` says the size, gets the model and the framework, and builds the program into `speech/`. The addresses and checksums are in the repository.

- Each of the two results, the model and the program with its framework, has the checksum of what it is made from in its name. It is made under a temporary name and renamed when complete. So one that is there is whole, a second fetch gets only what is missing, and an older release still finds its own.
- At its end it hears one second of silence, in the sandbox. That proves the program works and prepares the graphics code, so the learner's first recording is not slow.
- `service.sh install` and `mac:upgrade` run it before the release is put in place. If it fails, they say so, name `npm run mac:speech`, and go on. That command is also the guide's step. Plato looks for the model at each tap, so it needs no restart.
- Without the Command Line Tools it stops, says how to install them, and fetches nothing. On a Mac without Apple silicon it fetches nothing and says why.

### A recording

Serves FR-001, FR-003, FR-006 and FR-007. The page gives each recording an id and sends its parts to `POST /api/chat/[id]/voice`, one after another, about one a second. A part has the recording's id, its own number and a mark on the last one. `GET` on the same address says whether the model is there. Both ask for the passcode as every address of the chat does.

- The first part starts the program with the words of that chat. Each part goes straight into the program, and Plato keeps no copy.
- Each answer says that Plato goes on, or that the program failed, so the page knows within about a second. The answer to the last part holds the text, or that nothing was heard.
- Plato ends the program, and with it the sound, when the text is made, when the page gives up, when the subject is deleted, when no part came for 10 s before the last one, when 35 s have passed since the last one, when a part is missing or out of order, or when the sound is longer than 2 minutes and 5 s. The next part of an ended recording gets not-found.
- Deleting a subject ends its recordings in the same step as it stops its answers, after the delete is saved. No new one can start for a chat that is gone.
- A program left by a killed Plato sees its input close and ends. Its answer goes nowhere.
- Nothing about a recording is logged but that it failed and the program's exit status: an error's text could quote the words.

### Nobody is heard yet

Serves the line that shows when nobody is heard in the first 5 s. How loud a sound is does not tell: a quiet voice and a noisy room can be equally loud, and a microphone that sends only noise would pass. So Plato asks what it asks at the end, whether anybody speaks.

- A second small program, `scripts/speech/spoken.swift`, runs macOS's sound classifier on the sound while it comes in. It says so once, the first time speech is at 0.3 or more, the limit that `hear` has, and ends. It loads no model. `hear.swift` does not change, so the maintainer's measurement still holds.
- Plato starts it with each recording, in the same sandbox, gives it the same parts, and ends it with the recording. The answer to each part says whether anybody was heard so far.
- The page shows the line after 5 s of listening in which nobody was heard. The time on the page counts the sound that came in, and so does this. When no sound comes in at all, listening never starts, and after 5 s the page says that voice input isn't available, as T003 made it. The page removes the line at the first answer that says so. The recording goes on either way.
- The line is only a help. When the program is missing, does not start or fails, the line never shows, and the recording and its text are as without it.
- `fetch.sh` builds it next to `hear`.

Tried with made sounds: two sentences and `对` (0.4 s), at full and at a twentieth of their loudness, were each heard in the first window. Silence, two kinds of hiss and a 60 Hz hum were not in 10 s. With a window of 1.5 s, speech that began at 7 s was heard by 7.5 s at the latest. 10 s of sound took about 0.1 s of work. A real microphone was not tried.

### The words

Serves FR-004. Plato gives the program at most 50 words, picked when the recording starts:

1. names from code, the latest first: in blocks of code, in code inside a sentence, and words of the learner's messages that look like a name (an underscore, `::`, a dot or a capital inside, or a digit), which is how a name in a pasted error is found. Of a block of code only identifiers count: no keyword of a language, none shorter than 3 letters, nothing from a comment or a string. The same word in a sentence, or in code inside one, does count (`await`, `go`, `ls`);
2. then other English words of the chat, the latest first. Up to 3 English words in a row inside Chinese are one word, so `borrow checker` stays whole. A longer row is a sentence, and only what looks like a name is taken from it.

Words that only blocks of code hold fill at most 10 places, also when places are left free (decisions D26). Otherwise names nobody says push out a term that the teacher only talks about.

A word counts once, with the latest spelling. The words come from the `entry` rows of this chat alone. 50 usual words took 138 tokens. Long names from code take about 9 each, so then fewer fit, and the latest are the ones that stay.

### The page

Serves FR-001, FR-002, FR-006, FR-007 and FR-009. The wireframes' details hold the places, sizes, states and words.

- **A tap** asks Plato whether the model is there, then asks the browser for the microphone, then listens. The time starts when sound comes in. A learner who has left the chat meanwhile is not listened to.
- **The sound** is taken with an `AudioWorklet` at 16 kHz. Sending while the learner talks leaves little to send at the end: 2 minutes are 3.8 MB.
- **The end** is the second tap, 2 minutes, or the browser saying that the microphone was taken away (the track is muted or ended).
- **One clock** — The page decides that 30 s have passed since listening stopped. The clock covers the last part, the text, and the wait for a word in an input method. When it runs out, the page drops the request, which ends the program, and shows the reason. A text that comes later is not used.
- **Plato cannot be reached** when a part fails or has no answer after 5 s, as for **Send** in v3. The last part has the 30 s instead, since its answer is the text; a connection that breaks is still noticed at once, and one that goes silent within 25 s by the chat's stream.
- **Into the box** — The text is added by the same function as typing, so it is kept, cleared and restored as v3 does.
- **Interrupted** — While it listens or makes the text, the page keeps a mark for this chat in the tab's `sessionStorage`. A chat that opens or is shown again and finds a mark with no recording of its own removes it and shows "Voice input was interrupted." A page that stayed open while Plato could not be reached does the same when the chat's stream is back, in place of "Can't reach Plato…". In the phone app, a page that is hidden ends its recording; on a computer it does not. The mark holds no words.
- The two reasons a browser gives are told apart by the name of its error: `NotAllowedError` and `NotFoundError`. Any other error shows "Voice input isn't available."

### The phone app

Serves FR-001, FR-003 and FR-006. Three changes for talking, so a new build:

- `NSMicrophoneUsageDescription` in both `Info` files, with its Chinese in `InfoPlist.xcstrings`.
- WebKit asks a second time for each page that wants the microphone. The app answers for Plato's own pages (`requestMediaCapturePermissionFor`) and refuses all others.
- The page tells the app when it starts to listen and when that is over, through the message handler it has. The app keeps the screen on in between (`isIdleTimerDisabled`), and ends that itself when a page is loaded, when its content is lost, when "Can't reach Plato" shows, and in the background.

The app before this one has no reason for the microphone, and iOS is expected to close such an app when a page asks for it. So the page never asks for it in that app: it says that voice input isn't available (decisions D61). Plato can therefore be upgraded before the new app is installed. This is checked with that app in the Simulator before the upgrade; if it fails, the new app is installed first.

### The swipe back

Serves FR-010. iOS has a gesture of its own for this, in which the page follows the finger. It goes by the pages that were open before, not by the arrow, and neither its start nor its end can be set. So it is likely to miss parts of FR-010: a chat on which the app opened has no page before it. The other way is a gesture of the app's own that presses the page's arrow. It always keeps the rule, but the page changes only at the end of the swipe. Both are tried first (T007). The app's own gesture is taken when iOS's misses any line of SC-010.

### The box when the keyboard closes

Mends v3 in the phone app. Seen on the maintainer's phone each time the keyboard closes: the box goes from two rows to one while the keyboard is still up; then it is at the bottom of the screen at once, behind the keyboard; and the bar iOS puts above the keyboard stays there for about 0.3 s more. So the box seems to jump twice. It should go down with the keyboard in one movement and never be behind it.

The new app also leaves out the bar that iOS puts above the keyboard, with its arrows and check mark. A tap on the chat closes the keyboard, as it does now, and so does a drag that starts in the chat and goes down into the keyboard, as in other chat apps.

The page's lower edge is tied to the keyboard in `PlatoViewController`, and the page looks at the focus for its rows and the space below the box. That these two cause it is read from the code, not yet reproduced. The way to mend it is settled in `decisions.md` once it is.

### Upgrade and going back

Nothing in the data changes, so going back to v3 needs only the README's present steps; `speech/` can stay or be deleted. A staged upgrade waits as in v3: the tap that starts listening counts as being there for 5 minutes, and listening ends after 2.

No part of v3.1 is merged before v3's next update is out, the phone app's included, since Plato and the phone app are both built from `main`.

## Verification

- **Without a model** — CI runs on Linux, so there a scripted speech program stands in. It writes down the words and a count of the sound it was given, and answers, fails or hangs as told.
- **With the model (SC-001 to SC-005)** — On the Mac before a release, with the recordings below. They are made there with macOS's `say`; their scripts are in the repository, the sound is not. Measured on 2026-12-26 for SC-002, one run at 4fde4640 and one at 1e9e74e8: played in the page, the terms were right in 7 of 10 in both, and 2.5 % of the characters were wrong. Given to the program as files, they were right in 10 of 10. With 8 lengths of silence from 20 ms to 3 s put before the same files, they were right in 7 to 9. Without the chat's words, they were right in 2 and 3.
- **The maintainer's voice** — The prompt and the check for speech are not those of the first measurement, so she records again (spec, Assumptions). It is done once, after the model, the version and every setting are final, and nothing of them changes after. The lead runs it on her computer, with the words Plato picks itself from a chat that holds the scripts' terms. Only counts are written down. Measured on 2026-12-26 at c7642307: the terms were right in 8 of 10, and 1.4 % of the characters were wrong (7 of 488). The terms missed were `move` and `Envoy`. Both were among the words given to the model, so picking the words was not the cause. Why the model misheard them is not known. A first round of four takes is not in the counts: in three of them nothing was heard, and she then started again from the first script. Why is not known: how loud the sound was had not been written down. The page went on showing that it listened. The sound most likely came through a phone's microphone, which macOS offers to the computer. Recordings and texts are deleted right after. This is the only measure of how well the model hears a person.
- **The sandbox** — A program started by Plato's own code tries to write a file and to open a connection, and both are refused; without the sandbox both work.

**The recordings of SC-002**, spoken by the voice Tingting. The first is the one of 15 s for SC-003. The terms are in code.

1. 我在 `nginx` 前面又放了一层 `Traefik`，第一次打开页面很慢，后面就快了。它是不是把前面的结果存下来了？那我改了代码以后，它怎么知道要重新去取一次？
2. 为什么把 `Vec` 传给函数以后，原来的变量就不能用了？是不是因为 `ownership` 被移走了？
3. 我想问一下 `borrow checker` 报的这个错，它说不能同时有两个可变引用，可是我只写了一个。
4. 我把 `useState` 换成了 `useReducer`，页面反而多渲染了一次，这是正常的吗？
5. 那个 `asyncio` 的例子我跑通了，但是加了第二个任务以后，它就卡住不动了。
6. 我用 `Pydantic` 校验的时候，少写一个字段它也没有报错，是不是要改 `BaseModel` 的设置？
7. `tokio` 里面的 `spawn` 和直接 `await` 有什么不一样？我看两种写法结果都一样。
8. 我在 `nginx` 前面又放了一层 `Traefik`，结果证书就不对了，应该在哪一层处理？
9. 数据库是 `PostgreSQL`，我在 `psql` 里面加了索引，可是它还是把整张表都读了一遍。
10. 我先 `git stash`，再切到另外一个分支，最后又 `git rebase` 了一下。现在提交记录变成一条直线了，如果中间有冲突，应该先解决哪一个？

**Tried so far** — On the maintainer's computer (M6, 24 GB), with a computer's voice unless it says otherwise. These numbers chose the way of building; they do not say that a criterion is met.

| Question                                                        | Result                                                                                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A 15 s recording in the sandbox, a new program each time        | 20 runs: middle 1.65 s, slowest 2.01 s. Ready 0.4 to 0.6 s after its start                                                                                                 |
| A 120 s recording                                               | 6.3 s                                                                                                                                                                    |
| The first start with no prepared graphics code                  | about 6.5 s                                                                                                                                                              |
| 11 recordings: these 10 and one more, 50 words of the chat      | without words the terms were right in 3; with a list in 11, 5 of them without a comma; with a list and the fixed line in 11, all with commas, 0.8 % of the characters wrong |
| 8 English sentences with the fixed line, with words and without | all in English; 0 and 1 characters wrong                                                                                                                                 |
| Text before the list, or the list inside other text              | terms right in 6 and 7 of 11, so the list comes first                                                                                                                    |
| 76 s with 17 terms, a list of words                             | 7 missed when the words count for the first 30 s only, 3 when kept to the end                                                                                            |
| Silence, a keyboard, four kinds of noise                        | the check says 0.00 to 0.04, and nothing was written. Without it the model wrote something for each, such as "Thank you."                                                |
| 12 short words, such as 好, 对, OK and no, 0.4 to 3 s           | the check says 0.56 or more. A fixed Chinese sentence never came back, nor did the line now chosen, on 8 of these words. A hum of 0.4 s became a word nobody said, such as "you"                          |
| The conversion to simplified, on 4.6 million characters of ours | nothing changed; English and code stay as they are. Of 14 words tried by hand it spoiled two rare ones, 瞭望 and 慰藉                                                       |

**Not known yet**

- The first recording after the computer starts, and after macOS is updated.
- Whether the program can use the graphics chip when a LaunchAgent starts it (T001).
- Whether the tab's `sessionStorage` is still there after iOS has closed the page's content (T004).
- Not tested before the release: a real phone's microphone, a real call, and free speech.

The order of work is in [tasks.md](tasks.md).
