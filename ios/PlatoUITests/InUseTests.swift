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
        <button onclick="fetch('/act', { method: 'POST' }).then((r) => r.ok && (this.textContent = 'Saved'))">Save</button>
        <button onclick="this.textContent = 'Tapped ' + (window.n = (window.n || 0) + 1)">Tap me</button>
        """))
    plato.on("/act", FakePlato.Answer(type: "text/plain", body: "ok"))
  }

  func testCantReachWhenAnActionGetsNoAnswer() throws {
    for how in Away.allCases {
      app.launch()
      expect(app.webViews.buttons["Save"])
      goAway(how)
      let tapped = Date()
      app.webViews.buttons["Save"].tap()
      try expectLost(since: tapped, "action, \(how)")
      app.terminate()
      try comeBack()
    }
  }

  /// An action that Plato answers with an error is the page's to show: the app does not even check.
  func testOtherAnswersToAnActionArePlatos() throws {
    app.launch()
    expect(app.webViews.buttons["Save"])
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
    expect(app.webViews.buttons["Save"])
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
      expect(app.webViews.buttons["Save"])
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
    expect(link("Start"))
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
}
