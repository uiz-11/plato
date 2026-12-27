# Decisions: Plato v3.1

Choices a task leaves open, settled before its code (see `docs/contributing.md`). The numbers of each task are in [tasks.md](tasks.md#format).

## T004 — The phone app's microphone

### Between the page and the app

- **D60** (T004) The page uses the message handler the app already has, `plato`, with `{ voice: true }` and `{ voice: false }`. It sends `true` at the tap that starts voice input, before it asks for the model or the microphone, and `false` once that is over: the text is in the box, a reason shows, or voice input is given up (the learner leaves the chat inside the page, or the subject is deleted). A repeat of either is harmless. The app takes it, as the other messages, only from the main frame of a page of Plato's address. Why one flag: the app only needs to know how long to keep the screen on.
- **D61** (T004) The app sets `window.platoApp = { voice: true }` at the start of each page. The page is in the phone app when it has this or the handler, `window.webkit?.messageHandlers?.plato`. With the handler and no `platoApp.voice`, the app is one from before this release: the page shows "Voice input isn't available." and does not ask for the microphone, since iOS would close that app. A global and not an attribute of `<html>`: React removes what it does not know there when it draws the whole page anew.
- **D62** (T004) The screen stays on (`isIdleTimerDisabled`) from a `true` until the first of: a `false`, a new page begins to draw, iOS closes the page's content, "Can't reach Plato" shows, and the app goes to the background. A move inside Plato's page loads no new page, so there the page's `false` ends it (D60).

### The permission

- **D63** (T004) The app answers WebKit's question for the microphone itself (`requestMediaCapturePermissionFor`). It grants it only for the microphone alone, to the main frame, when the origin's scheme, host and port are those of Plato's address. Everything else is refused, the camera by `getUserMedia` too; taking a picture for a message does not go through this question. iOS's own question for the app still shows once. The rule is a function of its own that needs Foundation only, so that a small program can also run it on the Mac.
- **D64** (T004) `NSMicrophoneUsageDescription` is in both `Info` files and, in both languages, in `InfoPlist.xcstrings`, with the sentence of wireframes F.

### How it is checked

- **D65** (T004) The tests run in the Simulator against the fake Plato, and never open the Mac's microphone: a Debug build started by a test (with `PLATO_TEST_ADDRESS`) turns on WebKit's mock capture devices (`mockCaptureDevicesEnabled`, a private setting), and `check-release.sh` looks that this is not in Release. Two guards come before any capture: `ios/test.sh` revokes the microphone for the app on the Simulator it uses (the mock still gives sound then), and the app grants nothing in a test unless the mock setting reads back as on. Each test that records also checks that the track is a mock device. Tried on the iPhone 17 Simulator, iOS 27.2, with the microphone revoked for the app: a page got "Mock audio device 1", 16 kHz, with a signal; WebKit asked the app's `requestMediaCapturePermissionFor`, and no alert of iOS showed. So with the mock iOS's own first question is not seen by a test.
- **D66** (T004) Each line of T004's Verify:

| Line | Check | When |
| --- | --- | --- |
| The reason in both builds and both languages | `check-release.sh`, as for the camera | now |
| The mock setting is not in Release | `check-release.sh`; seen red once with it let into Release | now |
| Plato's page gets the microphone without a second question | a fake page calls `getUserMedia` and writes what it got; again after a reload. Red without the app's answer | now |
| D63, each condition by itself | on the Mac, the function with only the type, the frame, the scheme, the host and the port wrong, one at a time, and with all right | now |
| A page of another address does not get it | a frame from a second fake Plato on another port, allowed to ask by the outer page | now |
| A frame of Plato's own address does not get it | a frame on the same address | now |
| The camera is refused | `getUserMedia` for video, and for audio with video | now |
| Each refusal above is the app's | the frame or the page is seen to run, and the error is `NotAllowedError`, not a missing device or a call that never ends | now |
| The screen stays on | a fake page sends D60's messages, and the trace records what `isIdleTimerDisabled` reads. Each end of D62 starts from on and is seen to turn it off: `false`, a new page (a reload too), lost content, "Can't reach Plato" and the background | now |
| A frame's message is not taken | a frame of the same address sends `{ voice: true }`, and the screen setting stays off | now |
| `window.platoApp` is there | a fake page reads it on a first load and after a reload | now |
| An app from before shows that voice input isn't available, and does not ask | the page's side | T003 |
| The screen in the real chat, and after each reason | the same trace, with T003's page | after T003 |
| The program gets the app's sound: 16 kHz, one channel, 16 bits, its length within 0.2 s of the time listened | T003's page against a real Plato with the scripted speech program. Whether it is the right sound is not tested | after T003 |
| SC-001 and SC-005 in the app; each way of leaving says once that it was interrupted | UI tests with T003's page | after T003 |
| Every test of v3 passes, and the screenshots equal the present app's | `ios/test.sh`, and screenshots of both apps at both widths compared pixel for pixel | at the end |

- Whether the tab's `sessionStorage` outlives a page whose content iOS closed (the plan's "Not known yet") is tried with a fake page before T003 builds on it, and written here.
