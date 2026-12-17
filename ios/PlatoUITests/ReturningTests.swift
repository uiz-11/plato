import XCTest

/// Wireframes A: switching back to the app.
final class ReturningTests: PlatoTestCase {
  private let counter = """
    <button onclick="this.textContent = 'Tapped ' + (window.n = (window.n || 0) + 1)">Tap me</button>
    <input aria-label="Answer">
    """

  override func setUpWithError() throws {
    try super.setUpWithError()
    plato.on("/", .page("Today", counter))
  }

  private func openAndLate(_ seconds: TimeInterval) {
    app.launch()
    expect(app.webViews.buttons["Tap me"], within: first)
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: seconds))
  }

  func testCantReachWhenSwitchingBack() throws {
    for how in Away.allCases {
      app.launch()
      expect(page("Today"), within: first)
      switchAway { goAway(how) }
      try expectLost(since: Date(timeIntervalSince1970: try time(of: "foreground")), "switching back, \(how)")
      app.terminate()
      try comeBack()
    }
  }

  /// Any answer but 502, 503 and 504 gives the page back, the way to the passcode page included (D42).
  func testOtherAnswersArePlatosWhenSwitchingBack() throws {
    app.launch()
    expect(app.webViews.buttons["Tap me"], within: first)
    var asked = plato.requests(to: "/favicon.ico").count
    for answer in [.status(404), .status(500), FakePlato.Answer(status: 307, headers: ["Location": "/unlock"])] {
      plato.on("/favicon.ico", answer)
      switchAway()
      expect(app.webViews.buttons["Tap me"])
      asked += 1
      XCTAssertEqual(plato.requests(to: "/favicon.ico").count, asked)
      XCTAssertFalse(events.contains("lost"))
    }
    XCTAssertEqual(plato.requests(to: "/unlock").count, 0)
  }

  /// The fake answers 0.5 s after it gets the check, which on a slow computer can itself be 0.5 s after the return. Then
  /// the pill is right to show, and that return says nothing: another is made, until one has its answer in time.
  func testAnswerAtHalfASecondShowsNothing() throws {
    openAndLate(0.5)
    for _ in 0..<5 {
      let before = plato.requests(to: "/favicon.ico").count
      switchAway()
      expect(app.webViews.buttons["Tap me"])
      let checks = plato.requests(to: "/favicon.ico")
      XCTAssertEqual(checks.count, before + 1)  // it did ask
      let sent = try XCTUnwrap(checks.last?.sent).timeIntervalSince1970 - time(of: "returning")
      XCTAssertGreaterThan(sent, 0.45)
      guard sent < 0.9 else { continue }
      let since = events.suffix(from: try XCTUnwrap(events.lastIndex(of: "returning")))
      XCTAssertEqual(since.filter { $0 != "active" }, ["returning", "open"])
      return
    }
    XCTFail("no answer came in time: this proves nothing")
  }

  func testPillFromOneSecondAndTapsBlocked() throws {
    openAndLate(3)
    let button = app.webViews.buttons["Tap me"].frame
    let spot = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: button.minX + 20, dy: button.midY))
    let headerBottom = page("Plato").frame
    switchAway()
    expect(pill, within: 3)
    XCTAssertGreaterThan(pill.frame.minY, headerBottom.maxY)
    spot.tap()
    XCTAssertFalse(events.suffix(1) == ["open"], "the tap came after the answer")
    expect(app.webViews.buttons["Tap me"])  // the tap before the answer did nothing
    XCTAssertFalse(pill.exists)
    let shown = try time(of: "pill") - time(of: "foreground")
    XCTAssertTrue((0.9...1.6).contains(shown), "the pill came at \(shown) s")
    spot.tap()
    expect(app.webViews.buttons["Tapped 1"])
    XCTAssertFalse(events.contains("lost"))
  }

  func testLateAnswerAndLateStart() throws {
    openAndLate(4.5)
    switchAway()
    expect(app.webViews.buttons["Tap me"])
    XCTAssertGreaterThan(try time(of: "open") - time(of: "foreground"), 4.4)
    XCTAssertFalse(events.contains("lost"))

    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon"))
    switchAway { plato.awayAtFirst(for: 2, .status(502)) }
    expect(app.webViews.buttons["Tap me"])
    XCTAssertGreaterThan(try time(of: "open") - time(of: "foreground"), 1.9)
    XCTAssertFalse(events.contains("lost"))

    plato.first(nil)
    switchAway { plato.stop() }
    Thread.sleep(until: Date(timeIntervalSince1970: try time(of: "foreground") + 2))
    try plato.start()
    expect(app.webViews.buttons["Tap me"])
    XCTAssertFalse(events.contains("lost"))
  }

  /// In the background, and until the answer, the page takes nothing and the keyboard is closed (D45, D53).
  func testBlockedFromTheBackgroundOn() throws {
    openAndLate(3)
    app.webViews.textFields["Answer"].tap()
    expect(app.keyboards.element)
    XCUIDevice.shared.press(.home)
    _ = app.wait(for: .runningBackground, timeout: 10)
    app.activate()
    expect(pill, within: 3)
    XCTAssertFalse(app.keyboards.element.exists)
    // "leaving" comes first, on the open page with the keyboard up: the same fields can say both.
    let states = trace.filter { ["leaving", "background", "foreground", "active"].contains($0["event"]!) }.suffix(4)
    XCTAssertEqual(states.map { $0["event"] }, ["leaving", "background", "foreground", "active"])
    for (state, blocked) in zip(states, [false, true, true, true]) {
      XCTAssertEqual(state["touch"], String(!blocked), "\(state)")
      XCTAssertEqual(state["hidden"], String(blocked), "\(state)")
      XCTAssertEqual(state["typing"], String(!blocked), "\(state)")
    }
  }

  /// The check's file, loaded once and kept for a year, does not stand in for Plato (D42). Only that file: the app keeps
  /// such a page after the test, and another test whose fake got the same port was given it.
  func testTheCheckIsNotAnsweredFromACache() throws {
    let kept = ["Cache-Control": "public, max-age=31536000, immutable"]
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", headers: kept, body: "icon"))
    plato.on("/", .page("Today", "<img src='/favicon.ico' alt=''>"))
    app.launch()
    expect(page("Today"), within: first)
    switchAway()  // the check has had its answer once too
    expect(page("Today"))
    switchAway { plato.stop() }
    expect(cantReach)
  }

  /// Leaving stops a page that is still arriving: it is loaded again on return, not given back in part (D50).
  func testLeavingWhileAPageArrives() throws {
    plato.on("/", .page("Today", "<a href='/lesson'>Lesson 3</a>"))
    plato.on("/lesson", half("Spring tides"))
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    expect(page("Spring tides"))
    XCTAssertFalse(link("Next lesson").exists)
    switchAway { plato.on("/lesson", .page("Spring tides", "<a href='/next'>Next lesson</a>")) }
    expect(link("Next lesson"))
    XCTAssertEqual(plato.requests(to: "/lesson").count, 2)
    XCTAssertFalse(events.contains("lost"))
  }

  /// The same before anything of the first page has come: the launch screen does not stay for good.
  func testLeavingWhileTheFirstPageArrives() throws {
    var head = FakePlato.Answer.page("Today")
    head.part = 0
    plato.on("/", head)
    app.launch()
    expect(app.otherElements["launch"])
    let end = Date(timeIntervalSinceNow: 4)
    while plato.requests(to: "/").isEmpty, Date() < end { usleep(50_000) }
    usleep(500_000)  // its answer has come
    XCTAssertFalse(events.contains("shown"))
    switchAway { plato.on("/", .page("Today")) }
    expect(page("Today"))
    XCTAssertFalse(app.otherElements["launch"].exists)
    XCTAssertEqual(plato.requests(to: "/").count, 2)
  }

  /// D43: left under the launch screen while the web view starts, the app asks again whether Plato is there.
  func testCantReachAfterLeavingDuringASlowStart() throws {
    app.launchEnvironment["PLATO_TEST_LATE_START"] = "40,40"
    app.launch()
    expect(app.otherElements["launch"])
    let end = Date(timeIntervalSinceNow: 5)
    while plato.requests(to: "/favicon.ico").isEmpty, Date() < end { usleep(50_000) }
    sleep(1)  // the first check has its answer
    switchAway { goAway(.refused) }
    let back = Date(timeIntervalSince1970: try time(of: "foreground"))
    XCTAssertFalse(events.contains("lost"))
    try expectLost(since: back, "back to a slow start")
    XCTAssertEqual(plato.requests(to: "/").count, 0, "the web view had started: this proves nothing")
  }

  /// What was being loaded when the app was left is forgotten once **Try again** has opened a page, also when the
  /// learner then moves inside Plato (`pushState`), which loads nothing.
  func testAnOldLoadDoesNotComeBack() throws {
    let today = FakePlato.Answer.page(
      "Today", "<button onclick=\"history.pushState({}, '', '/lesson'); this.textContent = 'Moved'\">Move</button>")
    plato.on("/", today)
    app.launch()
    expect(app.webViews.buttons["Move"], within: first)
    switchAway { goAway(.refused) }
    expect(cantReach)
    try comeBack()
    plato.on("/", .silent)
    tryAgain.tap()
    let end = Date(timeIntervalSinceNow: 5)
    while plato.requests(to: "/").count < 2, Date() < end { usleep(50_000) }
    switchAway { plato.on("/", today) }
    expect(app.webViews.buttons["Move"])
    app.webViews.buttons["Move"].tap()
    expect(app.webViews.buttons["Moved"])
    let before = plato.requests(to: "/").count
    switchAway()
    expect(app.webViews.buttons["Moved"])
    sleep(2)
    XCTAssertTrue(app.webViews.buttons["Moved"].exists)
    XCTAssertEqual(plato.requests(to: "/").count, before)
  }

  func testSwitchingBackToCantReach() throws {
    app.launch()
    expect(page("Today"), within: first)
    switchAway { goAway(.s502) }
    expect(cantReach)
    XCTAssertFalse(still.exists)
    switchAway()
    expect(still, within: 12)
    try switchAway { try comeBack() }
    expect(page("Today"))
    XCTAssertFalse(cantReach.exists)
  }
}
