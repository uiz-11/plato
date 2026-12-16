import XCTest

/// The Sources sheet (v1.6 D52).
final class SourcesTests: PlatoTestCase {
  override func setUpWithError() throws {
    try super.setUpWithError()
    let elsewhere = plato.url.replacingOccurrences(of: "127.0.0.1", with: "localhost")
    let text = (1...30).map { "<p>Paragraph \($0)</p>" }.joined()
    plato.on(
      "/",
      .page(
        "Spring tides",
        "\(text)<a target=_blank rel=noopener href='/courses/c/sources#s25'>Source 25</a>\(text)"))
    let rows = (1...40).map {
      "<li id='s\($0)' style='scroll-margin-top:80px'><a target=_blank rel=noopener href='\(elsewhere)o\($0)'>Paper \($0)</a><b>tapped \($0)</b></li>"
    }.joined()
    // As Plato's: the rows come hidden first, and move into the page after it has looked for its #.
    plato.on(
      "/courses/c/sources",
      .page(
        "Course",
        """
        <style>b{display:none}li:target b{display:inline}main{padding-bottom:57px}</style>
        <a href="#main">Skip to content</a>
        <div data-slot="phone-header"><a href="/settings">Settings</a></div>
        <div data-slot="build-line"><a data-slot="build-indicator" href="/build">Building</a>
          <button>Pause all builds</button></div>
        <div data-slot="course-header"><button>Course menu</button></div>
        <div data-slot="course-tabs"><a href="/courses/c">Syllabus</a></div>
        <div data-slot="connection-notice"><button>Got it</button></div>
        <div data-slot="phone-tabs"><a href="/">Today tab</a></div>
        <div id="late" hidden><ul>\(rows)</ul></div>
        <script>
        if (typeof EventSource !== "undefined") {
          document.querySelector("main").insertAdjacentHTML("afterbegin", "<button>Open course</button>")
        }
        setTimeout(() => {
          const late = document.getElementById("late")
          document.querySelector("main").append(...late.childNodes)
        }, 400)</script>
        """))
  }

  private var done: XCUIElement { app.navigationBars["Sources"].buttons["Done"] }
  private var sources: XCUIElement { app.webViews["sources"] }

  /// Where [element] is once the page has stopped scrolling: its last point can come after the app is idle.
  private func settled(_ element: XCUIElement) -> CGRect {
    var frame = element.frame
    var same = 0
    for _ in 0..<50 where same < 5 {
      usleep(100_000)
      same = element.frame == frame ? same + 1 : 0
      frame = element.frame
    }
    XCTAssertEqual(same, 5, "the page never stopped")
    return frame
  }

  private func openSheet() -> CGRect {
    app.launch()
    let number = link("Source 25")
    expect(number, within: first)
    while !number.isHittable { app.swipeUp(velocity: .slow) }
    let frame = settled(number)
    number.tap()
    expect(done)
    return frame
  }

  func testOpensAtTheSourceTapped() throws {
    _ = openSheet()
    let tapped = app.staticTexts["tapped 25"]
    expect(tapped)
    XCTAssertTrue(tapped.isHittable)
    XCTAssertGreaterThan(tapped.frame.minY, app.navigationBars["Sources"].frame.maxY)
    // Only the sources' own links, and none of Plato's.
    let links = sources.links.allElementsBoundByIndex.map(\.label)
    XCTAssertTrue(links.contains("Paper 25"))
    XCTAssertEqual(links.filter { !$0.hasPrefix("Paper ") }, [])
    XCTAssertEqual(sources.buttons.allElementsBoundByIndex.map(\.label), [])
  }

  func testDoneAndSwipingDownReturnToTheSamePlace() throws {
    let before = openSheet()
    done.tap()
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    XCTAssertEqual(link("Source 25").frame, before)

    link("Source 25").tap()
    expect(done)
    let bar = app.navigationBars["Sources"].coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
    bar.press(forDuration: 0.1, thenDragTo: bar.withOffset(CGVector(dx: 0, dy: 600)))
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    XCTAssertEqual(link("Source 25").frame, before)
    XCTAssertEqual(plato.requests(to: "/").count, 1)
  }

  func testASourceOpensSafariAndTheSheetStays() throws {
    _ = openSheet()
    let paper = app.links["Paper 25"]
    expect(app.staticTexts["tapped 25"])
    let before = paper.frame
    paper.tap()
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 15))
    app.activate()
    expect(paper)
    XCTAssertEqual(paper.frame, before)
    XCTAssertTrue(done.isHittable)
    XCTAssertEqual(plato.requests(to: "/courses/c/sources").count, 1)
    safari.terminate()
  }

  func testPlatoAwayWhenANumberIsTapped() throws {
    app.launch()
    let number = link("Source 25")
    expect(number, within: first)
    while !number.isHittable { app.swipeUp(velocity: .slow) }
    goAway(.refused)
    let opened = try firstTime(of: "load.began") { number.tap() }
    try expectLost(since: opened, "a source number")
    XCTAssertTrue(done.waitForNonExistence(timeout: 2))
    try comeBack()
    tryAgain.tap()
    expect(page("Spring tides"))
    XCTAssertEqual(plato.requests(to: "/courses/c/sources").count, 0)
  }

  /// D43: the sheet's web view starts when it opens: a slow start is no sign that Plato is away, and Plato away is found
  /// without waiting for it. The app's own web view starts at once here, and the sheet's late.
  func testASlowStartOfTheSheet() throws {
    app.launchEnvironment["PLATO_TEST_LATE_START"] = "0,9"
    _ = openSheet()
    expect(app.staticTexts["tapped 25"], within: 20)
    let began = try XCTUnwrap(trace.filter { $0["event"] == "load.began" }.last.flatMap { Double($0["at"] ?? "") })
    let asked = try XCTUnwrap(plato.requests(to: "/courses/c/sources").first).at.timeIntervalSince1970
    XCTAssertGreaterThan(asked - began, 8.5, "the start was not slow: this proves nothing")
    XCTAssertFalse(events.contains("lost"))
    app.terminate()

    app.launchEnvironment["PLATO_TEST_LATE_START"] = "0,20"
    app.launch()
    let number = link("Source 25")
    expect(number, within: first)
    while !number.isHittable { app.swipeUp(velocity: .slow) }
    let before = plato.requests(to: "/courses/c/sources").count
    goAway(.refused)
    let opened = try firstTime(of: "load.began") { number.tap() }
    try expectLost(since: opened, "a slow sheet")
    XCTAssertEqual(plato.requests(to: "/courses/c/sources").count, before, "the sheet had started: this proves nothing")
  }

  /// D50: the sheet's web content closed by iOS: the sheet is blocked, with the pill on it, until its page is back.
  func testWebContentClosedInTheSheet() throws {
    let lesson = openSheet()
    expect(app.staticTexts["tapped 25"])
    let spot = app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: done.frame.midX, dy: done.frame.midY))
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    try endWebContent()
    expect(pill, within: 3)
    spot.tap()
    XCTAssertNotEqual(events.last, "open", "the tap came after the answer")
    expect(app.staticTexts["tapped 25"])
    XCTAssertTrue(done.exists)
    XCTAssertEqual(plato.requests(to: "/courses/c/sources").count, 2)
    XCTAssertEqual(plato.requests(to: "/").count, 1)
    spot.tap()
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    XCTAssertEqual(link("Source 25").frame, lesson, "the lesson under the sheet moved")
  }

  /// Switching back blocks the sheet too, and its bar, until Plato answers.
  func testSwitchingBackWithTheSheetOpen() throws {
    _ = openSheet()
    expect(app.staticTexts["tapped 25"])
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    let bar = app.navigationBars["Sources"].frame
    let spot = app.coordinate(withNormalizedOffset: .zero).withOffset(
      CGVector(dx: done.frame.midX, dy: done.frame.midY))
    switchAway()
    expect(pill, within: 3)
    XCTAssertEqual(pill.frame.minY - 6, bar.maxY + 8, accuracy: 0.5)  // the text is 6 pt inside the pill
    spot.tap()
    XCTAssertNotEqual(events.last, "open", "the tap came after the answer")
    expect(app.staticTexts["tapped 25"])
    XCTAssertTrue(done.exists)
    spot.tap()
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    // And lost with the sheet open.
    link("Source 25").tap()
    expect(done)
    switchAway { goAway(.refused) }
    expect(cantReach)
    // A sheet left open is hidden from the tests, but it would still be over the page and take its taps.
    XCTAssertTrue(tryAgain.wait(for: \.isHittable, toEqual: true, timeout: 2), "the sheet is still there")
  }
}
