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

  private func openLesson() {
    app.launch()
    expect(link("Source 25"), within: first)
  }

  private func openSheet() -> CGRect {
    openLesson()
    return tapSource()
  }

  private func tapSource() -> CGRect {
    let number = link("Source 25")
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

  /// When the sheet's last load began.
  private func began() throws -> TimeInterval {
    try XCTUnwrap(trace.last { $0["event"] == "load.began" }.flatMap { Double($0["at"] ?? "") })
  }

  /// D52: the sheet has nothing to show until its page draws: the pill is on it from 2 s on, also once the check made on
  /// opening has passed, and goes as the page comes.
  func testThePillWhileTheSheetIsEmpty() throws {
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,5"
    _ = openSheet()
    let bar = app.navigationBars["Sources"].frame
    expect(pill, within: 5)
    XCTAssertEqual(pill.frame.minY - 6, bar.maxY + 8, accuracy: 0.5)
    let shown = try time(of: "pill") - began()
    XCTAssertTrue((1.9...2.6).contains(shown), "the pill came at \(shown) s")
    sleep(1)
    XCTAssertNotNil(plato.requests(to: "/favicon.ico").last?.sent, "the check had no answer: this proves nothing")
    XCTAssertTrue(pill.exists, "the check took the pill away")
    XCTAssertFalse(app.staticTexts["tapped 25"].exists, "the page was not late: this proves nothing")
    expect(app.staticTexts["tapped 25"])
    XCTAssertFalse(pill.exists, "the pill is over the page")
    XCTAssertEqual(events.filter { $0 == "pill" }.count, 1)
    XCTAssertFalse(events.contains("returning"))
  }

  /// The colours on screen at [points], from one picture, each as red, green and blue.
  private func colours(at points: [CGPoint]) throws -> [[Int]] {
    let cg = try XCTUnwrap(XCUIScreen.main.screenshot().image.cgImage)
    return try points.map { try colour(of: cg, at: $0) }
  }

  private func colour(of cg: CGImage, at point: CGPoint) throws -> [Int] {
    let context = try XCTUnwrap(
      CGContext(
        data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    let scale = CGFloat(cg.width) / app.frame.width
    let size = CGSize(width: cg.width, height: cg.height)
    context.draw(cg, in: CGRect(origin: CGPoint(x: -point.x * scale, y: point.y * scale - size.height + 1), size: size))
    let pixel = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
    return (0..<3).map { Int(pixel[$0]) }
  }

  /// D52: in the dark the empty sheet has the colour of Plato's page, bar included, before the pill and under it. The
  /// web view's own colour there is lighter.
  func testTheEmptySheetIsDark() throws {
    app.launchEnvironment["PLATO_TEST_LOOK"] = "dark"
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,20,20,20,20,20,20"
    openLesson()
    XCTAssertTrue(isDark(try lessonColour()), "the app is not dark: this proves nothing about the sheet")
    try expectTheEmptySheetDark()
  }

  /// The same with the phone set to dark, as the learner has it. On CI the Simulator once stayed light after being set,
  /// for a reason not known: only when the lesson is light too is this skipped, and says that it tested nothing.
  func testTheEmptySheetIsDarkAsThePhone() throws {
    XCUIDevice.shared.appearance = .dark
    defer { XCUIDevice.shared.appearance = .light }
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,20,20,20,20,20,20"
    openLesson()
    let lesson = try lessonColour()
    try XCTSkipIf(lesson.allSatisfy { $0 > 200 }, "the Simulator did not turn dark: the lesson is \(lesson)")
    XCTAssertTrue(isDark(lesson), "the lesson is neither light nor dark: \(lesson)")
    try expectTheEmptySheetDark()
  }

  /// The lesson's own colour, at its edge, where it has no text.
  private func lessonColour() throws -> [Int] {
    try colours(at: [CGPoint(x: 4, y: app.frame.midY)])[0]
  }

  private func isDark(_ colour: [Int]) -> Bool { colour.allSatisfy { $0 < 60 } }

  private func expectTheEmptySheetDark() throws {
    _ = tapSource()
    let bar = app.navigationBars["Sources"].frame
    let spots = [CGPoint(x: 30, y: bar.midY), CGPoint(x: 30, y: app.frame.midY), CGPoint(x: 30, y: app.frame.maxY - 80)]
    func expectDark(_ colours: [[Int]], _ when: String) {
      for part in colours.joined() { XCTAssertEqual(part, 10, accuracy: 1, "\(when): \(colours)") }
      XCTAssertFalse(app.staticTexts["tapped 25"].exists, "the page was not late: this proves nothing")
    }
    expect(pill, within: 5)
    expectDark(try colours(at: spots), "under the pill")

    // Before the pill: on a slow computer the picture can come too late, so the sheet is opened again until one is not.
    for _ in 0..<5 {
      done.tap()
      XCTAssertTrue(done.waitForNonExistence(timeout: 5))
      link("Source 25").tap()
      Thread.sleep(until: Date(timeIntervalSince1970: try began() + 1))  // the sheet has come up by then
      let before = try colours(at: spots)
      let taken = Date().timeIntervalSince1970
      expect(pill, within: 5)
      if taken < (try time(of: "pill")) { return expectDark(before, "before the pill") }
    }
    XCTFail("no picture was taken before the pill: this proves nothing")
  }

  /// The pill only tells: **Done** and swiping down close the sheet under it, and nothing of it stays on the lesson.
  func testClosingTheSheetWhileItIsEmpty() throws {
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,20,20"
    _ = openSheet()
    expect(pill, within: 5)
    done.tap()
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    XCTAssertFalse(pill.exists)

    link("Source 25").tap()
    expect(pill, within: 5)
    let bar = app.navigationBars["Sources"].coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
    bar.press(forDuration: 0.1, thenDragTo: bar.withOffset(CGVector(dx: 0, dy: 600)))
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    XCTAssertFalse(pill.exists)
    XCTAssertTrue(link("Source 25").isHittable)
    XCTAssertFalse(events.contains("lost"))
  }

  /// Left while it is empty: on return the pill is the return's, once, until the page is there.
  func testSwitchingBackWhileTheSheetIsEmpty() throws {
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,20,4"
    _ = openSheet()
    expect(pill, within: 5)
    // The 20 s are the first answer's: left before it, they would be those of the load made on return.
    expect(2, of: "load.answered", within: first)
    XCTAssertEqual(events.filter { $0 == "shown" }.count, 1, "the sheet was not empty: this proves nothing")
    switchAway()
    expect(app.staticTexts["tapped 25"])
    XCTAssertFalse(pill.exists)
    let since = events.suffix(from: try XCTUnwrap(events.lastIndex(of: "returning"))).filter { $0 != "active" }
    XCTAssertEqual(since, ["returning", "pill", "shown", "open"])
    XCTAssertEqual(trace.last { $0["event"] == "leaving" }?["pill"], "true", "it was not left with the pill: this proves nothing")
    XCTAssertEqual(trace.last { $0["event"] == "foreground" }?["pill"], "false", "the sheet's own pill was still there")
    let shown = try time(of: "pill") - time(of: "foreground")
    XCTAssertTrue((0.9...1.6).contains(shown), "the pill came at \(shown) s")
    sleep(2)
    XCTAssertEqual(events.last, "open", "the pill came back")
  }

  /// A page that draws before the pill's time has no pill, then or later. The time is 12 s here: a slow computer takes
  /// more than the real 2 s for every sheet. That the 12 s count is seen on a second sheet, whose page is held back.
  func testNoPillOnAQuickSheet() throws {
    app.launchEnvironment["PLATO_TEST_SHEET_PILL"] = "12"
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,0,25"
    _ = openSheet()
    expect(app.staticTexts["tapped 25"], within: 20)
    let drawn = try time(of: "shown") - began()
    XCTAssertLessThan(drawn, 11.5, "the page came after the pill's time: this proves nothing")
    Thread.sleep(until: Date(timeIntervalSince1970: try began() + 12.7))  // the pill would be here by now
    XCTAssertGreaterThan(Date().timeIntervalSince1970 - (try began()), 12.6)
    XCTAssertFalse(events.contains("pill"), "drawn at \(drawn) s")
    XCTAssertFalse(pill.exists)

    done.tap()
    XCTAssertTrue(done.waitForNonExistence(timeout: 5))
    link("Source 25").tap()
    expect(pill, within: 20)
    let shown = try time(of: "pill") - began()
    XCTAssertTrue((11.9...12.6).contains(shown), "the pill came at \(shown) s")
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
