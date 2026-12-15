import XCTest

/// Wireframes A, "Opening from scratch" and "Lost while in use" by a page change.
final class OpeningTests: PlatoTestCase {
  func testOpensToday() {
    app.launch()
    expect(page("Today"))
    XCTAssertFalse(cantReach.exists)
    XCTAssertEqual(events.filter { $0 != "active" }, ["opening", "open"])
  }

  /// D47: a link whose page can't be reached does not become the page **Try again** opens.
  func testTryAgainReturnsToThePageBeforeALinkThatFailed() throws {
    app.launch()
    expect(link("Lesson 3"))
    link("Lesson 3").tap()
    expect(link("Next lesson"))
    plato.stop()
    link("Next lesson").tap()
    expect(cantReach)
    try plato.start()
    tryAgain.tap()
    expect(page("Spring tides"))
    XCTAssertFalse(page("Reading a tide table").exists)
    XCTAssertEqual(plato.requests(to: "/next").count, 0)
    XCTAssertEqual(plato.requests(to: "/lesson").count, 2)
  }
}
