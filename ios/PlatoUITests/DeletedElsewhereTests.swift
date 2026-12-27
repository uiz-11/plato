import XCTest

/// v2.3 D51: a subject deleted while the phone app had one of its lessons, against a real Plato, once on a Mac, through
/// the fake, which forwards every request it has no rule for (not the event streams). Skipped unless
/// `PLATO_TEST_REAL_PLATO` holds that Plato's address: this branch's build started with `PLATO_TEST_HOOKS=1`, a
/// temporary data folder and a port of its own, whose passcode is `PLATO_TEST_REAL_PASSCODE`.
///
/// The storage of the page is read by a page of the fake's own, on the same address as Plato (so the same storage):
/// it answers for Settings, which Today links to, and lists the drafts it finds.
final class DeletedElsewhereTests: PlatoTestCase {
  private var real: URL!
  private var passcode = ""
  private let message = "This subject was deleted on another device or tab."

  private let a = UUID().uuidString.lowercased()
  private let c = UUID().uuidString.lowercased()

  override func setUpWithError() throws {
    let address = ProcessInfo.processInfo.environment["PLATO_TEST_REAL_PLATO"]
    try XCTSkipIf(address == nil, "no real Plato")
    try super.setUpWithError()
    real = try XCTUnwrap(URL(string: address!))
    passcode = ProcessInfo.processInfo.environment["PLATO_TEST_REAL_PASSCODE"] ?? ""
    // The address, never the passcode; a Plato without test hooks (the maintainer's) refuses the seed below.
    print("REAL PLATO \(real.host ?? "?"):\(real.port ?? 0)")
    plato.forgetRules()  // the pages of PlatoTestCase are fakes
    plato.forward = real
    plato.first { request in
      guard request.path.hasPrefix("/settings") else { return nil }
      return .page(
        "Drafts",
        """
        <p>Drafts probe</p><div id=keys></div>
        <script>
        for (const k of Object.keys(localStorage).sort())
          if (k.startsWith('plato.v2.draft.')) keys.insertAdjacentHTML('beforeend', '<p>KEY ' + k + '</p>')
        </script>
        """)
    }
    for (subject, chat) in [(a, "a"), (c, "c")] {
      chats[chat] = try newChat(subject)
    }
    unlock()
  }

  private var chats: [String: String] = [:]

  /// A new subject's chat, made as the page makes one (v3).
  private func newChat(_ subject: String) throws -> String {
    var request = URLRequest(url: URL(string: "/api/chat", relativeTo: real)!.absoluteURL)
    request.httpMethod = "POST"
    request.setValue("Bearer \(passcode)", forHTTPHeaderField: "authorization")
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = Data("{\"id\":\"\(subject)\"}".utf8)
    let done = DispatchSemaphore(value: 0)
    var id = ""
    URLSession.shared.dataTask(with: request) { data, _, _ in
      if let data, let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        id = body["lessonId"] as? String ?? ""
      }
      done.signal()
    }.resume()
    XCTAssertEqual(done.wait(timeout: .now() + 15), .success)
    XCTAssertFalse(id.isEmpty, "no chat was made")
    return id
  }

  /// A request straight to the real Plato, with the passcode, as the e2e specs make.
  private func post(_ path: String, _ body: String = "{}") throws -> Int {
    var request = URLRequest(url: URL(string: path, relativeTo: real)!.absoluteURL)
    request.httpMethod = "POST"
    request.setValue("Bearer \(passcode)", forHTTPHeaderField: "authorization")
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    request.httpBody = Data(body.utf8)
    let done = DispatchSemaphore(value: 0)
    var status = 0
    URLSession.shared.dataTask(with: request) { _, response, _ in
      status = (response as? HTTPURLResponse)?.statusCode ?? 0
      done.signal()
    }.resume()
    XCTAssertEqual(done.wait(timeout: .now() + 15), .success)
    return status
  }

  /// Launches the app with [path] as its address (Plato's own, through the fake).
  private func launch(at path: String) {
    app.terminate()
    app.launchEnvironment["PLATO_TEST_ADDRESS"] = plato.url + path.dropFirst()
    app.launch()
    app.launchEnvironment["PLATO_TEST_FORGET_LANGUAGE"] = nil
  }

  /// Opens Today once, as a learner does before anything else: unlocks Plato if it asks, and answers the offer to
  /// connect ChatGPT that a new Plato opens over Today, which hides the page behind it from the test. Plato keeps both.
  private func unlock() {
    launch(at: "/")
    let field = app.webViews.secureTextFields.firstMatch
    if field.waitForExistence(timeout: first) {
      field.tap()
      field.typeText(passcode)
      app.webViews.buttons["Unlock"].tap()
    }
    let notNow = app.webViews.buttons["Not now"]
    if notNow.waitForExistence(timeout: 15) {
      notNow.tap()
      // The answer reaches Plato before the app is ended.
      sleep(2)
    }
    expect(app.webViews.staticTexts["Subjects"].firstMatch, within: first)
  }

  private func type(_ text: String) {
    let box = app.webViews.textViews.firstMatch
    expect(box, within: first)
    box.tap()
    box.typeText(text)
    // Each key is kept at once (draft-store.ts); WebKit writes its storage to disk a little later.
    sleep(3)
  }

  private func keep(_ name: String) {
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  /// Recorded, not asserted (the plan's known limit): the web content ends after the delete, the app loads the page
  /// again, and it shows either Today with the message (the tab's sessionStorage kept) or v2.1's not-found page.
  func testWebContentEndedAfterTheDelete() throws {
    launch(at: "/chat/\(chats["a"]!)")
    type("text not sent")
    XCTAssertEqual(try post("/api/subjects/\(a)/delete"), 200)
    try endWebContent()
    let today = app.webViews.staticTexts[message]
    let notFound = app.webViews.staticTexts["Page not found"]
    let deadline = Date().addingTimeInterval(30)
    while Date() < deadline, !today.exists, !notFound.exists { usleep(200_000) }
    keep("web content ended")
    print("WEB CONTENT ENDED: \(today.exists ? "Today with the message" : notFound.exists ? "not-found page" : "neither")")
  }

  /// The app ended by the phone with text typed in two subjects' lessons; one subject deleted; the app launched. It
  /// opens Today, and within 5 s the deleted subject's draft is gone and the other's is there.
  func testColdStartDropsTheDeletedSubjectsDraft() throws {
    launch(at: "/chat/\(chats["a"]!)")
    type("the deleted subject's text")
    launch(at: "/chat/\(chats["c"]!)")
    type("another subject's text")
    app.terminate()
    XCTAssertEqual(try post("/api/subjects/\(a)/delete"), 200)

    app.launchEnvironment["PLATO_TEST_ADDRESS"] = plato.url
    app.launch()
    expect(app.webViews.staticTexts["Subjects"].firstMatch, within: first)
    let shown = Date()
    keep("cold start: Today")
    app.webViews.links["Settings"].firstMatch.tap()
    expect(app.webViews.staticTexts["Drafts probe"], within: 15)
    let took = Date().timeIntervalSince(shown)
    keep("cold start: drafts")
    print("COLD START: drafts read \(String(format: "%.1f", took)) s after Today showed")
    XCTAssertTrue(app.webViews.staticTexts["KEY plato.v2.draft.\(chats["c"]!)"].exists, "the other subject's draft is kept")
    XCTAssertFalse(app.webViews.staticTexts["KEY plato.v2.draft.\(chats["a"]!)"].exists, "the deleted subject's draft is gone")
    XCTAssertLessThanOrEqual(took, 5)
  }
}
