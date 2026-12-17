import XCTest

/// Wireframes A: Plato lost, or only slow, while a page is in use.
final class InUseTests: PlatoTestCase {
  override func setUpWithError() throws {
    try super.setUpWithError()
    plato.on(
      "/",
      .page(
        "Today",
        """
        <button onclick="sessionStorage.clicked = Date.now(); fetch('/act', { method: 'POST' }).then((r) => r.ok && (this.textContent = 'Saved'))">Save</button>
        <button onclick="this.textContent = 'Tapped ' + (window.n = (window.n || 0) + 1)">Tap me</button>
        <p id=clicked></p>
        <script>if (sessionStorage.clicked) clicked.textContent = 'Clicked ' + sessionStorage.clicked</script>
        """))
    plato.on("/act", FakePlato.Answer(type: "text/plain", body: "ok"))
  }

  /// The time runs from the click, as the page got it before it sent anything: on a slow computer the test's tap alone
  /// takes 2 s. The page is covered by then, so it keeps the time and shows it once **Try again** has loaded it again.
  func testCantReachWhenAnActionGetsNoAnswer() throws {
    for how in Away.allCases {
      app.launch()
      expect(app.webViews.buttons["Save"], within: first)
      goAway(how)
      let before = plato.requests(to: "/act").count
      app.webViews.buttons["Save"].tap()
      expect(cantReach, within: 15)
      let lost = try time(of: "lost")
      // A refused connection leaves no record.
      if how != .refused { XCTAssertGreaterThan(plato.requests(to: "/act").count, before, "\(how): not sent") }
      try comeBack()
      tryAgain.tap()
      let shown = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Clicked '")).firstMatch
      expect(shown)
      let clicked = try XCTUnwrap(Double(shown.label.dropFirst("Clicked ".count)), "\(how): \(shown.label)") / 1000
      let took = lost - clicked
      print("CLICK \(how): lost \(String(format: "%.2f", took)) s after it")
      XCTAssertTrue((0...10).contains(took), "action, \(how): \(took) s")
      app.terminate()
    }
  }

  /// An action that Plato answers with an error is the page's to show: the app does not even check.
  func testOtherAnswersToAnActionArePlatos() throws {
    app.launch()
    expect(app.webViews.buttons["Save"], within: first)
    let opening = plato.requests(to: "/favicon.ico").count
    for (n, status) in [404, 500].enumerated() {
      plato.on("/act", .status(status))
      app.webViews.buttons["Save"].tap()
      sleep(1)
      XCTAssertEqual(plato.requests(to: "/act").count, n + 1)
    }
    XCTAssertEqual(plato.requests(to: "/favicon.ico").count, opening)
    XCTAssertFalse(events.contains("lost"))
  }

  func testASlowActionShowsNothing() throws {
    plato.on("/act", FakePlato.Answer(type: "text/plain", body: "ok", after: 8))
    app.launch()
    expect(app.webViews.buttons["Save"], within: first)
    let opening = plato.requests(to: "/favicon.ico").count
    app.webViews.buttons["Save"].tap()
    sleep(4)
    app.webViews.buttons["Tap me"].tap()
    expect(app.webViews.buttons["Tapped 1"], within: 2)
    XCTAssertFalse(app.webViews.buttons["Saved"].exists)
    expect(app.webViews.buttons["Saved"])
    XCTAssertGreaterThanOrEqual(plato.requests(to: "/favicon.ico").count, opening + 2)  // asked at 3 and 6 s
    XCTAssertTrue(Set(events).isDisjoint(with: ["lost", "pill"]))
  }

  func testPlatoGoesAwayDuringASlowAction() throws {
    for how in [Away.silent, .refused] {
      plato.on("/act", FakePlato.Answer(type: "text/plain", body: "ok", after: 30))
      app.launch()
      expect(app.webViews.buttons["Save"], within: first)
      app.webViews.buttons["Save"].tap()
      sleep(5)
      XCTAssertFalse(cantReach.exists)
      let gone = Date()
      goAway(how)
      try expectLost(since: gone, "5 s into an action, \(how)")
      app.terminate()
      try comeBack()
    }
  }

  /// A request cut off because the learner left the page is not Plato lost.
  func testLeavingPagesWithRequestsUnderWay() throws {
    for n in 0...20 {
      plato.on(
        "/p\(n)", .page("Page \(n)", "<a href='/p\(n + 1)'>On \(n)</a><script>fetch('/slow\(n)')</script>"))
      plato.on("/slow\(n)", .silent)
    }
    plato.on("/", .page("Today", "<a href='/p0'>Start</a>"))
    app.launch()
    expect(link("Start"), within: first)
    link("Start").tap()
    for n in 0..<20 {
      expect(link("On \(n)"))
      link("On \(n)").tap()
    }
    expect(page("Page 20"))
    sleep(7)  // a check that failed would have ended
    XCTAssertFalse(events.contains("lost"))
    for n in 0..<20 {
      XCTAssertNotNil(plato.requests(to: "/slow\(n)").first?.cutOff, "request \(n) was not cut off")
    }
  }

  /// D50: a page whose web content iOS closed is loaded again, with the pill over the empty page from 1 s. The web view's
  /// new start, which can be slow, is not Plato's time (D43); Plato away meanwhile is found without waiting for it.
  func testWebContentClosedWhileInUse() throws {
    app.launchEnvironment["PLATO_TEST_LATE_START"] = "0,9"
    app.launch()
    expect(app.webViews.buttons["Tap me"], within: first)
    let loaded = plato.requests(to: "/").count
    let closed = Date()
    try endWebContent()
    expect(pill, within: 3)
    let end = Date(timeIntervalSinceNow: 20)
    while plato.requests(to: "/").count == loaded, Date() < end { usleep(50_000) }
    let again = try XCTUnwrap(plato.requests(to: "/").dropFirst(loaded).first, "it was not loaded again").at
    XCTAssertGreaterThan(again.timeIntervalSince(closed), 8.5, "the start was not slow: this proves nothing")
    expect(app.webViews.buttons["Tap me"])
    XCTAssertEqual(events.filter { $0 != "active" }, ["opening", "shown", "open", "returning", "pill", "shown", "open"])
    let shown = try time(of: "pill") - time(of: "returning")
    XCTAssertTrue((0.9...1.6).contains(shown), "\(shown) s")
    XCTAssertFalse(pill.exists)
    app.webViews.buttons["Tap me"].tap()
    expect(app.webViews.buttons["Tapped 1"])
    app.terminate()

    app.launchEnvironment["PLATO_TEST_LATE_START"] = "0,20"
    app.launch()
    expect(app.webViews.buttons["Tap me"], within: first)
    let before = plato.requests(to: "/").count
    goAway(.silent)
    let gone = Date()
    try endWebContent()
    try expectLost(since: gone, "web content closed")
    XCTAssertEqual(plato.requests(to: "/").count, before, "the web view had started: this proves nothing")
  }
}
