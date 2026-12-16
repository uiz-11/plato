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
    expect(app.webViews.buttons["Tap me"])
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: seconds))
  }

  func testCantReachWhenSwitchingBack() throws {
    for how in Away.allCases {
      app.launch()
      expect(page("Today"))
      switchAway { goAway(how) }
      try expectLost(since: Date(timeIntervalSince1970: try time(of: "foreground")), "switching back, \(how)")
      app.terminate()
      try comeBack()
    }
  }

  /// Any answer but 502, 503 and 504 gives the page back, the way to the passcode page included (D42).
  func testOtherAnswersArePlatosWhenSwitchingBack() throws {
    app.launch()
    expect(app.webViews.buttons["Tap me"])
    var asked = 0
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

  func testAnswerAtHalfASecondShowsNothing() throws {
    openAndLate(0.5)
    let before = plato.requests(to: "/favicon.ico").count
    switchAway()
    expect(app.webViews.buttons["Tap me"])
    XCTAssertEqual(plato.requests(to: "/favicon.ico").count, before + 1)  // it did ask
    XCTAssertEqual(events.suffix(2), ["active", "open"])
    XCTAssertFalse(events.contains("pill"))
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

  /// Every file loaded once and kept for a year does not stand in for Plato (D42).
  func testTheCheckIsNotAnsweredFromACache() throws {
    let kept = ["Cache-Control": "public, max-age=31536000, immutable"]
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", headers: kept, body: "icon"))
    var today = FakePlato.Answer.page("Today", "<img src='/favicon.ico' alt=''>")
    today.headers = kept
    plato.on("/", today)
    app.launch()
    expect(page("Today"))
    switchAway()  // the check has had its answer once too
    expect(page("Today"))
    switchAway { plato.stop() }
    expect(cantReach)
  }

  func testSwitchingBackToCantReach() throws {
    app.launch()
    expect(page("Today"))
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
