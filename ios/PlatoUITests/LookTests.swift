import XCTest
import notify

/// Plato's light or dark look where the phone has the other (v1.6 D46, D51, D52). The window's look stands for the
/// phone's.
final class LookTests: PlatoTestCase {
  private enum Look: String {
    case light, dark
    var other: Look { self == .light ? .dark : .light }
    /// Plato's page, which is also the ground of the bar and of the empty sheet.
    var page: Int { self == .light ? 255 : 10 }
    var pill: Int { self == .light ? 23 : 229 }
  }

  private var bar: XCUIElement { app.navigationBars["Sources"] }
  private var paper: XCUIElement { app.staticTexts["Paper 1"] }

  /// A lesson and its sources with the look the learner picked, or the phone's when there is none.
  private func openLesson(plato look: Look?, phone: Look) {
    let dark = "html,body,header{background:#0a0a0a;color:#fafafa}"
    let light = "html,body,header{background:#fff;color:#0a0a0a}"
    let style =
      switch look {
      case .dark: dark
      case .light: light
      case nil: "\(light)@media (prefers-color-scheme:dark){\(dark)}"
      }
    let css = "<style>\(style)</style>"
    plato.on(
      "/", .page("Spring tides", "\(css)<a target=_blank rel=noopener href='/courses/c/sources#s1'>Source 1</a>"))
    plato.on("/courses/c/sources", .page("Course", "\(css)<p id=s1>Paper 1</p>"))
    app.launchEnvironment["PLATO_TEST_LOOK"] = phone.rawValue
    app.launch()
    expect(link("Source 1"), within: first)
    waitFor(look ?? phone, at: [middle], "the lesson")
  }

  private var middle: CGPoint { CGPoint(x: 30, y: app.frame.midY) }
  private var bottom: CGPoint { CGPoint(x: 30, y: app.frame.maxY - 80) }
  private var inBar: CGPoint { CGPoint(x: 30, y: barFrame.midY) }
  /// Where the bar and its texts are, kept by [openSheet]: a blocked sheet hides them from the tests.
  private var barFrame = CGRect.zero
  private var texts: [(String, CGRect)] = []

  private func openSheet() {
    link("Source 1").tap()
    expect(bar.buttons["Done"])
    sleep(1)  // the sheet has come up by then
    barFrame = bar.frame
    texts = [("Sources", bar.staticTexts["Sources"].frame), ("Done", bar.buttons["Done"].frame)]
  }

  private func isGrey(_ colour: [Int], _ grey: Int) -> Bool { colour.allSatisfy { abs($0 - grey) <= 1 } }

  /// Waits until all of [points] have the page's colour in [look].
  private func waitFor(_ look: Look, at points: [CGPoint], _ what: String, line: UInt = #line) {
    var seen: [[Int]] = []
    for _ in 0..<40 {
      seen = (try? colours(at: points)) ?? []
      if !seen.isEmpty, seen.allSatisfy({ isGrey($0, look.page) }) { return }
      usleep(100_000)
    }
    XCTFail("\(what) is not \(look): \(seen)", line: line)
  }

  /// The bar's ground, and its title and **Done**, which must read on it.
  private func expectBar(_ look: Look, _ when: String, line: UInt = #line) throws {
    let ground = try colours(at: [inBar])[0]
    XCTAssertTrue(isGrey(ground, look.page), "\(when): the bar is \(ground)", line: line)
    for (label, frame) in texts {
      let points = stride(from: frame.minX + 1, to: frame.maxX - 1, by: 1).map { CGPoint(x: $0, y: frame.midY) }
      let greys = try colours(at: points).map { $0[0] }
      let ink = look == .light ? greys.min()! : greys.max()!
      XCTAssertTrue(look == .light ? ink < 60 : ink > 195, "\(when): \(label) has \(ink) on \(ground)", line: line)
    }
  }

  private func expectPill(_ look: Look, _ when: String, line: UInt = #line) throws {
    expect(pill, within: 8, line: line)
    let frame = pill.frame
    let ground = try colours(at: [CGPoint(x: frame.minX - 4, y: frame.midY)])[0]
    XCTAssertTrue(isGrey(ground, look.pill), "\(when): the pill is \(ground)", line: line)
  }

  /// The looks the app wrote down since its launch, one for each change.
  private var looks: [String] { trace.filter { $0["event"] == "load.look" }.compactMap { $0["look"] } }

  private func expectPlatosLook(_ look: Look) throws {
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = "0,12"
    openLesson(plato: look, phone: look.other)
    openSheet()
    try expectPill(look, "the empty sheet")
    try expectBar(look, "the empty sheet")
    waitFor(look, at: [middle, bottom], "the empty sheet")
    XCTAssertFalse(paper.exists, "the page was not late: this proves nothing")
    expect(paper, within: 20)
    waitFor(look, at: [middle, bottom], "the page in the sheet")
    try expectBar(look, "the sheet")
    bar.buttons["Done"].tap()
    XCTAssertTrue(bar.waitForNonExistence(timeout: 5))

    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    switchAway()
    try expectPill(look, "the lesson, switching back")
    XCTAssertEqual(looks, [look.rawValue])

    // "Can't reach Plato" is the app's own: it has the phone's.
    XCTAssertTrue(pill.waitForNonExistence(timeout: 10))
    switchAway { goAway(.refused) }
    expect(cantReach)
    waitFor(look.other, at: [CGPoint(x: 8, y: app.frame.midY)], "Can't reach Plato")
  }

  func testPlatoDarkOnALightPhone() throws { try expectPlatosLook(.dark) }
  func testPlatoLightOnADarkPhone() throws { try expectPlatosLook(.light) }

  /// D50: from the moment iOS closes the web content until the new page has drawn, the look stays. The web view gives
  /// the phone's ground for a moment in between, too short for a picture: the app's own record tells.
  func testTheLookStaysWhenTheWebContentIsClosed() throws {
    openLesson(plato: .dark, phone: .light)
    openSheet()
    expect(paper)
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    try endWebContent()
    try expectPill(.dark, "the sheet, closed by iOS")
    try expectBar(.dark, "the sheet, closed by iOS")
    expect(paper, within: 20)
    sleep(2)
    XCTAssertEqual(looks, ["dark"])
    try expectBar(.dark, "the sheet, loaded again")

    bar.buttons["Done"].tap()
    XCTAssertTrue(bar.waitForNonExistence(timeout: 5))
    let before = plato.requests(to: "/").count
    try endLessonsContent()
    try expectPill(.dark, "the lesson, closed by iOS")
    XCTAssertTrue(pill.waitForNonExistence(timeout: 20))
    sleep(2)
    XCTAssertEqual(plato.requests(to: "/").count, before + 1, "the lesson was not loaded again: this proves nothing")
    XCTAssertEqual(looks, ["dark"])
  }

  /// Ends the process of the lesson, which was not the last page shown.
  private func endLessonsContent() throws {
    let process = try XCTUnwrap(trace.last { $0["event"] == "shown" && $0["path"] == "/" }?["process"].flatMap { Int32($0) })
    XCTAssertGreaterThan(process, 1)
    XCTAssertEqual(kill(process, SIGKILL), 0, "errno \(errno)")
  }

  /// A page in the phone's look after one in the other: its ground is the phone's own, so it is taken for Plato's only
  /// 1 s after its load, with nothing else to make the app look again.
  func testAPageInThePhonesLookAfterOneInTheOther() throws {
    let light = "<style>html,body,header{background:#fff;color:#0a0a0a}</style>"
    plato.on("/next", .page("Reading a tide table", light))
    let dark = "<style>html,body,header{background:#0a0a0a;color:#fafafa}</style>"
    plato.on("/", .page("Spring tides", "\(dark)<a href='/next'>Next lesson</a>"))
    app.launchEnvironment["PLATO_TEST_LOOK"] = "light"
    app.launch()
    expect(link("Next lesson"), within: first)
    waitFor(.dark, at: [middle], "the dark page")
    XCTAssertEqual(looks, ["dark"])
    link("Next lesson").tap()
    expect(page("Reading a tide table"))
    waitFor(.light, at: [middle], "the light page")
    sleep(2)
    XCTAssertEqual(looks, ["dark", "light"])
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    switchAway()
    try expectPill(.light, "the light page, switching back")
  }

  /// The phone changes while the sheet is open: Plato follows it until the learner has picked a look, and the sheet
  /// follows Plato.
  func testThePhoneChangesUnderTheSheet() throws {
    openLesson(plato: nil, phone: .light)
    openSheet()
    expect(paper)
    try expectBar(.light, "before")
    for look in [Look.dark, .light] {
      notify_post("PLATO_TEST_LOOK.\(look.rawValue)")
      waitFor(look, at: [inBar, middle, bottom], "the sheet that follows")
      try expectBar(look, "the sheet that follows")
    }
    XCTAssertEqual(looks, ["light", "dark", "light"])

    for picked in [Look.dark, .light] {
      app.terminate()
      openLesson(plato: picked, phone: picked)
      openSheet()
      expect(paper)
      for phone in [picked.other, picked] {
        notify_post("PLATO_TEST_LOOK.\(phone.rawValue)")
        sleep(2)
        try expectBar(picked, "\(picked) picked, the phone \(phone)")
        waitFor(picked, at: [middle, bottom], "\(picked) picked, the phone \(phone)")
      }
      XCTAssertEqual(looks, [picked.rawValue])
    }
  }
}
