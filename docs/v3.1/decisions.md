# Decisions: Plato v3.1

Choices a task leaves open, settled before its code (see `docs/contributing.md`). The numbers of each task are in [tasks.md](tasks.md#format).

## T004 — The phone app's microphone

### Between the page and the app

- **D60** (T004) The page uses the message handler the app already has, `plato`, with `{ voice: true }` and `{ voice: false }`. It sends `true` at the tap that starts voice input, before it asks for the model or the microphone, and `false` once that is over: the text is in the box, a reason shows, or voice input is given up (the learner leaves the chat inside the page, or the subject is deleted). A repeat of either is harmless. The app takes it, as the other messages, only from the main frame of a page of Plato's address. Why one flag: the app only needs to know how long to keep the screen on.
- **D61** (T004) The app sets `window.platoApp = { voice: true }` at the start of each page. The page is in the phone app when it has this or the handler, `window.webkit?.messageHandlers?.plato`. With the handler and no `platoApp.voice`, the app is one from before this release: the page shows "Voice input isn't available." and does not ask for the microphone, since iOS would close that app. A global and not an attribute of `<html>`: React removes what it does not know there when it draws the whole page anew.
- **D62** (T004) The screen stays on (`isIdleTimerDisabled`) from a `true` until the first of: a `false`, a new page begins to draw, iOS closes the page's content, "Can't reach Plato" shows, and the app goes to the background. A move inside Plato's page loads no new page, so there the page's `false` ends it (D60).

### The permission

- **D63** (T004) The app answers WebKit's question for the microphone itself (`requestMediaCapturePermissionFor`). It grants it only for the microphone alone, to the main frame, when the origin's scheme, host and port are those of Plato's address. Everything else is refused, the camera by `getUserMedia` too; taking a picture for a message does not go through this question. iOS's own question for the app still shows once.
- **D64** (T004) `NSMicrophoneUsageDescription` is in both `Info` files and, in both languages, in `InfoPlist.xcstrings`, with the sentence of wireframes F.

### How it is checked

- **D65** (T004) The tests run in the Simulator against the fake Plato, and never open the Mac's microphone: a Debug build started by a test (with `PLATO_TEST_ADDRESS`) turns on WebKit's mock capture devices (`mockCaptureDevicesEnabled`, a private setting), and `check-release.sh` looks that this is not in Release. Each test that records first checks that the track is a mock device. Tried on the iPhone 17 Simulator, iOS 27.2, with the microphone revoked for the app: a page got "Mock audio device 1", 16 kHz, with a signal; WebKit asked the app's `requestMediaCapturePermissionFor`, and no alert of iOS showed. So with the mock iOS's own first question is not seen by a test.
- **D66** (T004) Each line of T004's Verify:

| Line | Check | When |
| --- | --- | --- |
| The reason in both builds and both languages | `check-release.sh`, as for the camera | now |
| Plato's page gets the microphone without a second question | a fake page calls `getUserMedia` and writes what it got; again after a reload | now |
| A page of another address does not get it | a frame from a second fake Plato on another port, allowed to ask by the outer page, is refused | now |
| The screen stays on, also after a reload, lost content and "Can't reach Plato" | a fake page sends D60's messages; the trace records what `isIdleTimerDisabled` reads | now |
| The screen in the real chat, and after each reason | the same trace, with T003's page | after T003 |
| The program gets the app's sound: 16 kHz, one channel, 16 bits, its length | T003's page against a real Plato with the scripted speech program. Whether it is the right sound is not tested | after T003 |
| SC-001 and SC-005 in the app; each way of leaving says once that it was interrupted | UI tests with T003's page | after T003 |
| Every test of v3 passes, and the screenshots equal the present app's | `ios/test.sh`, and screenshots of both apps at both widths compared pixel for pixel | at the end |

- Whether the tab's `sessionStorage` outlives a page whose content iOS closed (the plan's "Not known yet") is tried with a fake page before T003 builds on it, and written here.
