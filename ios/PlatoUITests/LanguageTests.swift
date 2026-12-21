import XCTest

/// v2.1 SC-003 against the fake Plato (D56): the app's own "can't reach Plato" page, its Try again, Trying…, the pill
/// and what is announced are in the language of the last Plato page the phone showed, English before one. Each row
/// comes from the background, and from a cold start where it has one. The words are `Words.swift`'s, not retyped.
final class LanguageTests: PlatoTestCase {
  typealias Language = Words.Language

  private enum Way { case background, coldStart }

  // MARK: The rows

  /// Row 1 (and 6): never loaded. Another row's language is kept first, so the test also shows that each test starts
  /// from a phone that never showed a page (D54).
  private func neverLoaded() {
    plato.on("/", .page("Today", language: "zh"))
    app.launch()
    expect(page("Today"), within: first)
    expectTold(["language:zh"])
    app.terminate()
    goAway(.s502)
    app.launch()
    expect(app.staticTexts[Words.cantReach.en], within: first)
    expectTold([])
  }

  func testRow1NeverLoadedFromTheBackground() throws {
    neverLoaded()
    try lose(.background, expect: .en, pill: false)
  }
  func testRow1NeverLoadedFromAColdStart() throws {
    neverLoaded()
    try lose(.coldStart, expect: .en)
  }

  /// Row 2: a Chinese page, then Plato is gone.
  private func chinesePage() throws {
    plato.on("/", .page("Today", language: "zh"))
    app.launch()
    try expectShown("Today", "/", told: ["language:zh"])
  }

  func testRow2AChinesePageFromTheBackground() throws {
    try chinesePage()
    try lose(.background, expect: .zh)
  }
  func testRow2AChinesePageFromAColdStart() throws {
    try chinesePage()
    try lose(.coldStart, expect: .zh)
  }

  /// Row 3, from the background only: Plato is switched to English on the computer while the app only checks the
  /// connection, so no page tells it.
  func testRow3ASwitchOnTheComputerIsNotSeen() throws {
    try chinesePage()
    plato.on("/", .page("Today", language: "en"))
    let since = plato.requests.count
    switchAway()
    expect(2, of: "open", within: 15)
    let between = plato.requests.dropFirst(since).map(\.path)
    XCTAssertTrue(between.contains("/favicon.ico"), "no check: this proves nothing")
    XCTAssertEqual(between.filter { $0 != "/favicon.ico" }, [], "a page was loaded")
    try lose(.background, expect: .zh)
  }

  /// Row 4: the language switched in place, as Settings' select does, with no load.
  private func switchedInPlace() throws {
    plato.on(
      "/",
      .page(
        "Today", "<button onclick=\"document.documentElement.dataset.language='zh'\">Switch</button>", language: "en"))
    app.launch()
    try expectShown("Today", "/", told: ["language:en"])
    app.webViews.buttons["Switch"].tap()
    expectTold(["language:en", "language:zh"])
    XCTAssertEqual(plato.requests(to: "/").count, 1, "the page was loaded again: this proves nothing")
  }

  func testRow4SwitchedInPlaceFromTheBackground() throws {
    try switchedInPlace()
    try lose(.background, expect: .zh)
  }
  func testRow4SwitchedInPlaceFromAColdStart() throws {
    try switchedInPlace()
    try lose(.coldStart, expect: .zh)
  }

  /// Row 5: the unlock page, which Plato sends a phone without its passcode to.
  private func unlockPage() throws {
    plato.on("/", FakePlato.Answer(status: 307, headers: ["Location": "/unlock"]))
    plato.on("/unlock", .page("Unlock", language: "zh"))
    app.launch()
    try expectShown("Unlock", "/unlock", told: ["language:zh"])
  }

  func testRow5TheUnlockPageFromTheBackground() throws {
    try unlockPage()
    try lose(.background, expect: .zh)
  }
  func testRow5TheUnlockPageFromAColdStart() throws {
    try unlockPage()
    try lose(.coldStart, expect: .zh)
  }

  /// Row 7: after an English page, a page with only `lang="zh-Hans"` tells nothing; beside it, one with
  /// `data-language="zh"` does.
  private func langOnly(_ plato: Bool) throws {
    self.plato.on("/", .page("Today", "<a href='/next'>Next</a>", language: "en"))
    self.plato.on(
      "/next", plato ? .page("Elsewhere", language: "zh") : .page("Elsewhere", langOnly: "zh-Hans"))
    app.launch()
    try expectShown("Today", "/", told: ["language:en"])
    link("Next").tap()
    try expectShown("Elsewhere", "/next", told: ["language:en", plato ? "language:zh" : "ignored:none"])
  }

  func testRow7LangOnlyFromTheBackground() throws {
    try langOnly(false)
    try lose(.background, expect: .en)
  }
  func testRow7LangOnlyFromAColdStart() throws {
    try langOnly(false)
    try lose(.coldStart, expect: .en)
  }
  func testRow7DataLanguageFromTheBackground() throws {
    try langOnly(true)
    try lose(.background, expect: .zh)
  }
  func testRow7DataLanguageFromAColdStart() throws {
    try langOnly(true)
    try lose(.coldStart, expect: .zh)
  }

  /// Row 8: after a Chinese page, pages with `data-language` `fr` and empty are not kept.
  private func otherValues() throws {
    plato.on("/", .page("Today", "<a href='/fr'>French</a>", language: "zh"))
    plato.on("/fr", .page("French page", "<a href='/empty'>Empty</a>", language: "fr"))
    plato.on("/empty", .page("Empty page", language: ""))
    app.launch()
    try expectShown("Today", "/", told: ["language:zh"])
    link("French").tap()
    try expectShown("French page", "/fr", told: ["language:zh", "ignored:fr"])
    link("Empty").tap()
    try expectShown("Empty page", "/empty", told: ["language:zh", "ignored:fr", "ignored:"])
  }

  func testRow8OtherValuesFromTheBackground() throws {
    try otherValues()
    try lose(.background, expect: .zh)
  }
  func testRow8OtherValuesFromAColdStart() throws {
    try otherValues()
    try lose(.coldStart, expect: .zh)
  }

  /// Row 9: after a Chinese page, a link answered 502 whose body says English. The 502 is cancelled before it loads,
  /// so "can't reach Plato" shows at once, over no page: it has no pill, and it is checked there in place of coming
  /// back from the background.
  private func failedLink() throws {
    var down = FakePlato.Answer.page("Down", language: "en")
    down.status = 502
    plato.on("/", .page("Today", "<a href='/down'>Down</a>", language: "zh"))
    plato.on("/down", down)
    app.launch()
    try expectShown("Today", "/", told: ["language:zh"])
    link("Down").tap()
    expect(app.staticTexts[Words.cantReach.zh], within: 15)
    // A 502 is tried again until Plato's time is up (v1.6 D43): never let through.
    XCTAssertGreaterThan(plato.requests(to: "/down").count, 0)
    expectTold(["language:zh"])
  }

  func testRow9AFailedLinkOnThePage() throws {
    try failedLink()
    goAway(.s502)
    try expectCantReach(.zh)
  }
  func testRow9AFailedLinkFromAColdStart() throws {
    try failedLink()
    try lose(.coldStart, expect: .zh)
  }

  /// Row 10: after an English page, a page without `data-language` holding a frame of Plato's whose page has
  /// `data-language="zh"`. Only the main frame tells (D50).
  private func frame() throws {
    plato.on("/", .page("Today", "<a href='/framed'>Framed</a>", language: "en"))
    plato.on("/framed", .page("Framed", "<iframe src='/inner' style='height:300px'></iframe>"))
    plato.on("/inner", .page("Inner page", language: "zh"))
    app.launch()
    try expectShown("Today", "/", told: ["language:en"])
    link("Framed").tap()
    expect(page("Inner page"))
    try expectShown("Framed", "/framed", told: ["language:en", "ignored:none"])
    XCTAssertEqual(plato.requests(to: "/inner").count, 1)
  }

  func testRow10AFrameFromTheBackground() throws {
    try frame()
    try lose(.background, expect: .en)
  }
  func testRow10AFrameFromAColdStart() throws {
    try frame()
    try lose(.coldStart, expect: .en)
  }

  // MARK: The checks

  /// What the app was told of the language since its launch, in order: `language:<kept>` or `ignored:<value>` (D50).
  private var told: [String] {
    trace.filter { ["language", "ignored"].contains($0["event"]) }.map { "\($0["event"]!):\($0["language"] ?? "")" }
  }

  /// Waits until the app has been told as much as [expected], then checks it was told exactly that.
  private func expectTold(_ expected: [String], file: StaticString = #filePath, line: UInt = #line) {
    let end = Date(timeIntervalSinceNow: 10)
    var seen = told
    while seen.count < expected.count, Date() < end {
      usleep(50_000)
      seen = told
    }
    XCTAssertEqual(seen, expected, "told", file: file, line: line)
  }

  /// The page [title] at [path] is on screen, has begun to draw, and has told [told].
  private func expectShown(
    _ title: String, _ path: String, told: [String], file: StaticString = #filePath, line: UInt = #line
  ) throws {
    expect(page(title), within: first, file: file, line: line)
    XCTAssertEqual(trace.last { $0["event"] == "shown" }?["path"], path, file: file, line: line)
    expectTold(told, file: file, line: line)
  }

  /// Takes the app from where it is to "can't reach Plato" by [way], and checks that page in [language].
  private func lose(
    _ way: Way, expect language: Language, pill: Bool = true, file: StaticString = #filePath, line: UInt = #line
  ) throws {
    switch way {
    case .background:
      // Back from the background the app checks again, also on "can't reach Plato": the page is read once it has
      // given up.
      let lost = trace.filter { $0["event"] == "lost" }.count
      goAway(.silent)
      switchAway()
      if pill { expect(app.staticTexts[Words.checking.in(language)], within: 8, file: file, line: line) }
      expect(lost + 1, of: "lost", within: 20, file: file, line: line)
      try expectCantReach(language, file: file, line: line)
    case .coldStart:
      app.terminate()
      goAway(.s502)
      app.launchEnvironment["PLATO_TEST_FORGET_LANGUAGE"] = nil
      app.launch()
      try expectCantReach(language, file: file, line: line)
      // Nothing is under it: the pill shows over a page only.
      XCTAssertFalse(events.contains("pill"), file: file, line: line)
      XCTAssertFalse(app.staticTexts[Words.checking.in(language)].exists, file: file, line: line)
    }
  }

  /// "Can't reach Plato", Try again, Trying… and "Still can't reach Plato.", drawn and announced in [language], with
  /// what VoiceOver is given read back by the app (D53). Plato must not answer.
  private func expectCantReach(_ language: Language, file: StaticString = #filePath, line: UInt = #line) throws {
    // The language VoiceOver is told, written out: the app's own function would agree with itself.
    let voice = language == .zh ? "zh-Hans" : "en"
    expect(app.staticTexts[Words.cantReach.in(language)], within: 15, file: file, line: line)
    let drawn = try XCTUnwrap(trace.last { $0["event"] == "cantReach" }, file: file, line: line)
    for label in ["title", "sentence", "still", "button"] {
      XCTAssertEqual(drawn[label], voice, label, file: file, line: line)
    }
    XCTAssertEqual(drawn["buttonTitle"], Words.tryAgain.in(language), file: file, line: line)

    let again = app.buttons[Words.tryAgain.in(language)]
    expect(again, file: file, line: line)
    let before = trace.filter { $0["event"] == "announce" }.count
    again.tap()
    expect(app.buttons[Words.trying.in(language)], within: 3, file: file, line: line)
    XCTAssertEqual(
      trace.last { $0["event"] == "cantReach" }?["buttonTitle"], Words.trying.in(language), file: file, line: line)

    // The check gives up at Reach.timeout (6 s).
    expect(before + 1, of: "announce", within: 15, file: file, line: line)
    let said = trace.filter { $0["event"] == "announce" }.dropFirst(before)
    XCTAssertEqual(said.count, 1, file: file, line: line)
    XCTAssertEqual(said.first?["words"], Words.still.in(language), file: file, line: line)
    XCTAssertEqual(said.first?["language"], voice, file: file, line: line)
    expect(app.staticTexts[Words.still.in(language)], file: file, line: line)
  }
}

/// v2.1 D57: rows 1 and 2 against a real Plato, once on a Mac, through the fake, which forwards every request until it
/// answers 502. Skipped unless `PLATO_TEST_REAL_PLATO` holds that Plato's address: a branch build started with
/// `PLATO_TEST_HOOKS=1`, a temporary database and a port of its own, whose passcode is `PLATO_TEST_REAL_PASSCODE`.
/// Row 1 runs after row 2 (the names' order), so Plato is in Chinese then.
final class RealPlatoLanguageTests: PlatoTestCase {
  override func setUpWithError() throws {
    let address = ProcessInfo.processInfo.environment["PLATO_TEST_REAL_PLATO"]
    try XCTSkipIf(address == nil, "no real Plato")
    try super.setUpWithError()
    plato.forgetRules()  // the pages of PlatoTestCase are fakes
    plato.forward = URL(string: address!)
  }

  /// Picks [label] in Settings > Preferences, inside the web view, as the learner does.
  private func pick(_ label: String) {
    app.launch()
    let passcode = app.webViews.secureTextFields.firstMatch
    if passcode.waitForExistence(timeout: first) {
      passcode.tap()
      passcode.typeText(ProcessInfo.processInfo.environment["PLATO_TEST_REAL_PASSCODE"] ?? "")
      app.webViews.buttons["Unlock"].tap()
    }
    // A new Plato asks to connect ChatGPT first.
    let notNow = app.webViews.buttons["Not now"]
    if notNow.waitForExistence(timeout: 15) { notNow.tap() }
    expect(app.webViews.links["Settings"], within: first)
    app.webViews.links["Settings"].tap()
    // WebKit gives the select as an element named by its label, whose value is the item picked.
    let select = app.webViews.otherElements.matching(NSPredicate(format: "label == 'Language' AND value == 'English'"))
      .firstMatch
    expect(select, within: 15)
    select.tap()
    let item = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    expect(item)
    item.tap()
    expect(app.webViews.staticTexts["设置"], within: 15)
  }

  /// Row 2: Chinese picked in Plato, then Plato is gone, from the background and from a cold start.
  func testChinesePickedInPlato() throws {
    pick("中文")
    goAway(.silent)
    switchAway()
    expect(app.staticTexts[Words.checking.zh], within: 8)
    expect(app.staticTexts[Words.cantReach.zh], within: 15)
    app.terminate()
    goAway(.s502)
    app.launchEnvironment["PLATO_TEST_FORGET_LANGUAGE"] = nil
    app.launch()
    expect(app.staticTexts[Words.cantReach.zh], within: first)
    app.buttons[Words.tryAgain.zh].tap()
    expect(app.buttons[Words.trying.zh], within: 3)
    expect(app.staticTexts[Words.still.zh], within: 15)
  }

  /// Row 1: Chinese kept in Plato, but this phone never loaded a page of it: English.
  func testNeverLoadedWhilePlatoIsChinese() throws {
    goAway(.s502)
    app.launch()
    expect(app.staticTexts[Words.cantReach.en], within: first)
    app.terminate()
    app.launchEnvironment["PLATO_TEST_FORGET_LANGUAGE"] = nil
    app.launch()
    expect(app.staticTexts[Words.cantReach.en], within: first)
  }
}
