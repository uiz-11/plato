import XCTest

/// v3.1 T004, the lines on the chat: the real page in the app, against a real Plato with the scripted speech program
/// (D25), once on a Mac, through the fake, which forwards every request. Skipped unless `PLATO_TEST_REAL_PLATO` holds
/// that Plato's address: this branch's build started with `PLATO_TEST_HOOKS=1`, a temporary data folder, a port of its
/// own and `PLATO_SPEECH`; `PLATO_TEST_SPEECH` is the folder the scripted program reads and writes, and
/// `PLATO_TEST_REAL_PASSCODE` the passcode.
final class MicrophoneChatTests: PlatoTestCase {
  private var real: URL!
  private var passcode = ""
  private var speech: URL!
  private var chat = ""

  override func setUpWithError() throws {
    let environment = ProcessInfo.processInfo.environment
    try XCTSkipIf(environment["PLATO_TEST_REAL_PLATO"] == nil, "no real Plato")
    try super.setUpWithError()
    real = try XCTUnwrap(URL(string: environment["PLATO_TEST_REAL_PLATO"]!))
    passcode = environment["PLATO_TEST_REAL_PASSCODE"] ?? ""
    speech = URL(fileURLWithPath: try XCTUnwrap(environment["PLATO_TEST_SPEECH"]), isDirectory: true)
    print("REAL PLATO \(real.host ?? "?"):\(real.port ?? 0)")
    plato.forgetRules()
    plato.forward = real
    chat = try newChat()
    app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    unlock()
    app.terminate()
    app.launchEnvironment["PLATO_TEST_ADDRESS"] = plato.url + "chat/\(chat)"
    app.launch()
    expect(box, within: first)
  }

  private var box: XCUIElement { app.webViews.textViews.firstMatch }
  private var send: XCUIElement { app.webViews.buttons["Send"] }
  private var voice: XCUIElement { app.webViews.buttons["Voice input"] }
  private var stop: XCUIElement { app.webViews.buttons["Stop voice input"] }
  private func text(_ words: String) -> XCUIElement { app.webViews.staticTexts[words].firstMatch }
  private var screen: [String] { trace.filter { $0["event"] == "awake" }.compactMap { $0["on"] } }

  private func newChat() throws -> String {
    var request = URLRequest(url: URL(string: "/api/chat", relativeTo: real)!.absoluteURL)
    request.httpMethod = "POST"
    request.setValue("Bearer \(passcode)", forHTTPHeaderField: "authorization")
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = Data("{\"id\":\"\(UUID().uuidString.lowercased())\"}".utf8)
    let done = DispatchSemaphore(value: 0)
    var id = ""
    URLSession.shared.dataTask(with: request) { data, _, _ in
      if let data, let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        id = body["lessonId"] as? String ?? ""
      }
      done.signal()
    }.resume()
    XCTAssertEqual(done.wait(timeout: .now() + 15), .success)
    return try XCTUnwrap(id.isEmpty ? nil : id, "no chat was made")
  }

  private func unlock() {
    app.launchEnvironment["PLATO_TEST_ADDRESS"] = plato.url
    app.launch()
    let field = app.webViews.secureTextFields.firstMatch
    if field.waitForExistence(timeout: first) {
      field.tap()
      field.typeText(passcode)
      app.webViews.buttons["Unlock"].tap()
    }
    let notNow = app.webViews.buttons["Not now"]
    if notNow.waitForExistence(timeout: 15) {
      notNow.tap()
      sleep(2)
    }
    expect(text("Subjects"), within: first)
  }

  /// What the scripted program does with this chat's next recordings.
  private func speechDoes(_ json: String) throws {
    try Data(json.utf8).write(to: speech.appendingPathComponent("\(chat).json"))
  }

  /// What the program got, one for each recording of this chat.
  private func speechGot() throws -> [[String: Any]] {
    try FileManager.default.contentsOfDirectory(at: speech, includingPropertiesForKeys: nil)
      .filter { $0.lastPathComponent.hasPrefix("\(chat).") && $0.pathExtension == "got" }
      .map { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: $0)) as? [String: Any]) }
  }

  private func listen() {
    voice.tap()
    expect(stop, within: 15)
  }

  private func expectScreen(_ states: [String], _ note: String, file: StaticString = #filePath, line: UInt = #line) {
    let end = Date(timeIntervalSinceNow: 20)
    while screen != states && Date() < end { usleep(200_000) }
    XCTAssertEqual(screen, states, note, file: file, line: line)
  }

  private func expectBox(_ value: String, file: StaticString = #filePath, line: UInt = #line) {
    let end = Date(timeIntervalSinceNow: 20)
    while box.value as? String != value && Date() < end { usleep(200_000) }
    XCTAssertEqual(box.value as? String, value, file: file, line: line)
  }

  /// SC-001 and T004: the text is in the box and nothing is sent; the program got the app's sound, 2 bytes a sample at
  /// 16 kHz, as long as the app listened. The time runs from the app's answer for the microphone to the last part's
  /// arrival at the fake, both written down there and not by the test's taps.
  func testTheSoundReachesTheProgramAndTheTextTheBox() throws {
    try speechDoes("{\"text\":\"Two ideas.\"}")
    listen()
    XCTAssertFalse(send.isEnabled, "Send while listening")
    expectScreen(["true"], "on while listening")
    sleep(8)
    stop.tap()
    expectBox("Two ideas.")
    expectScreen(["true", "false"], "off once the text shows")
    XCTAssertEqual(plato.requests(to: "/api/chat").filter { $0.method == "POST" }.count, 0, "a chat was made")
    XCTAssertFalse(plato.requests.contains { $0.method == "POST" && $0.path.hasSuffix("/messages") }, "sent")

    let got = try speechGot()
    XCTAssertEqual(got.count, 1)
    let bytes = try XCTUnwrap(got.first?["bytes"] as? Int)
    let allowed = try time(of: "media")
    let last = try XCTUnwrap(plato.requests.last { $0.path.contains("last=1") }, "no last part").at.timeIntervalSince1970
    let heard = Double(bytes) / 32000
    print("SOUND \(String(format: "%.3f", heard)) s, listened \(String(format: "%.3f", last - allowed)) s")
    XCTAssertEqual(heard, last - allowed, accuracy: 0.2)
  }

  /// Types one letter wherever the tap put the cursor, and returns the box's text with it.
  private func typeLetter(after before: String, file: StaticString = #filePath, line: UInt = #line) -> String {
    box.tap()
    box.typeText("x")
    let end = Date(timeIntervalSinceNow: 20)
    while (box.value as? String)?.count != before.count + 1 && Date() < end { usleep(200_000) }
    let after = box.value as? String ?? ""
    XCTAssertEqual(after.sorted(), (before + "x").sorted(), "the box took no letter", file: file, line: line)
    return after
  }

  /// SC-005 and SC-006: after each reason the screen may sleep, the text in the box is as before and takes a letter.
  func testEachReasonLeavesTheBoxAndLetsTheScreenSleep() throws {
    box.tap()
    box.typeText("kept")
    var expected = "kept"
    var states: [String] = []
    for (does, reason) in [
      ("{\"text\":\"\"}", "Nothing was heard."),
      ("{\"fail\":\"hearing\"}", "Voice input isn’t available."),
      ("{\"fail\":\"start\"}", "Voice input isn’t available."),
    ] {
      try speechDoes(does)
      voice.tap()
      // A program that does not start gives its reason without a second tap.
      if !does.contains("start") {
        expect(stop, within: 15)
        sleep(1)
        stop.tap()
      }
      expect(text(reason), within: 20)
      states += ["true", "false"]
      expectScreen(states, reason)
      expectBox(expected)
      expected = typeLetter(after: expected)
    }

    // The model is missing: said at the first tap, and nothing is listened to.
    plato.on("/api/chat/\(chat)/voice", FakePlato.Answer(type: "application/json", body: "{\"ready\":false}"))
    voice.tap()
    expect(text("Voice input isn’t available."), within: 20)
    states += ["true", "false"]
    expectScreen(states, "the model is missing")
    expectBox(expected)
    expected = typeLetter(after: expected)
    plato.forgetRules()

    // Plato can't be reached: no answer to anything of the voice, and then answers again.
    plato.first { [chat] in $0.path.hasPrefix("/api/chat/\(chat)/voice") ? FakePlato.Answer(never: true) : nil }
    voice.tap()
    let away = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Can’t reach Plato'")).firstMatch
    XCTAssertTrue(away.waitForExistence(timeout: 30), "no line that Plato can't be reached")
    states += ["true", "false"]
    expectScreen(states, "Plato can't be reached")
    expectBox(expected)
    // The page takes Plato as back when its stream of events opens. The fake otherwise holds that stream unanswered, so
    // it answers it here; the page's next one comes at most 28 s later.
    plato.first {
      $0.path.contains("/events")
        ? FakePlato.Answer(type: "text/event-stream", body: "event: ping\ndata: {}\n\n") : nil
    }
    XCTAssertTrue(text("Voice input was interrupted.").waitForExistence(timeout: 45), "nothing said once Plato was back")
    plato.first(nil)
    expectBox(expected)
    _ = typeLetter(after: expected)
  }

  /// SC-005 and T004: each way of leaving while the app listens says once, back in the chat, that it was interrupted.
  func testEachWayOfLeavingSaysOnceThatItWasInterrupted() throws {
    let interrupted = text("Voice input was interrupted.")
    let ways: [(String, () throws -> Void)] = [
      ("another app", { self.switchAway() }),
      ("lost content", { try self.endWebContent() }),
      (
        "another page",
        {
          self.app.webViews.links["Back to Subjects"].firstMatch.tap()
          self.expect(self.text("Subjects"), within: self.first)
          self.app.webViews.links.matching(NSPredicate(format: "label CONTAINS 'New subject'")).firstMatch.tap()
        }
      ),
    ]
    for (name, leave) in ways {
      listen()
      try leave()
      expect(box, within: first)
      XCTAssertTrue(interrupted.waitForExistence(timeout: 20), "\(name): no reason")
      XCTAssertEqual(app.webViews.staticTexts.matching(identifier: "Voice input was interrupted.").count, 1, name)
      XCTAssertEqual(screen.last, "false", "\(name): the screen stays on")
      // The next change to the box takes the line away, and it does not come back.
      box.tap()
      box.typeText("x")
      XCTAssertTrue(interrupted.waitForNonExistence(timeout: 10), "\(name): the line stayed")
    }
  }
}
