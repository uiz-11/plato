import XCTest
import notify

/// Plato's light or dark look where the phone has the other (v1.6 D46, D51). The window's look stands for the phone's.
final class LookTests: PlatoTestCase {
  private enum Look: String {
    case light, dark
    var other: Look { self == .light ? .dark : .light }
    /// Plato's page.
    var page: Int { self == .light ? 255 : 10 }
    var pill: Int { self == .light ? 23 : 229 }
  }

  /// A lesson with the look the learner picked, or the phone's when there is none.
  private func openLesson(plato look: Look?, phone: Look) {
    let dark = "html,body,header{background:#0a0a0a;color:#fafafa}"
    let light = "html,body,header{background:#fff;color:#0a0a0a}"
    let style =
      switch look {
      case .dark: dark
      case .light: light
      case nil: "\(light)@media (prefers-color-scheme:dark){\(dark)}"
      }
    // A page in the phone's look has the ground of one not yet drawn, so a red mark tells when this one is on screen.
    let mark = "body::after{content:'';position:fixed;right:20px;bottom:200px;width:40px;height:40px;background:#f00}"
    let css = "<style>\(style)\(mark)</style>"
    plato.on("/", .page("Spring tides", "\(css)<a href='/next'>Next lesson</a>"))
    app.launchEnvironment["PLATO_TEST_LOOK"] = phone.rawValue
    app.launch()
    expect(link("Next lesson"), within: first)
    waitForMark()
    waitFor(look ?? phone, at: [middle], "the lesson")
  }

  private func waitForMark(line: UInt = #line) {
    // The web view ends at the safe area, 34 pt above the screen's bottom.
    let mark = CGPoint(x: app.frame.maxX - 40, y: app.frame.maxY - 254)
    var seen: [Int] = []
    for _ in 0..<40 {
      seen = (try? colours(at: [mark]))?.first ?? []
      if seen.count == 3, seen[0] > 200, seen[1] < 80, seen[2] < 80 { return }
      usleep(100_000)
    }
    XCTFail("the lesson is not drawn: \(seen)", line: line)
  }

  private var middle: CGPoint { CGPoint(x: 30, y: app.frame.midY) }
  private var bottom: CGPoint { CGPoint(x: 30, y: app.frame.maxY - 80) }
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

  private func expectPill(_ look: Look, _ when: String, line: UInt = #line) throws {
    expect(pill, within: 8, line: line)
    let frame = pill.frame
    let ground = try colours(at: [CGPoint(x: frame.minX - 4, y: frame.midY)])[0]
    XCTAssertTrue(isGrey(ground, look.pill), "\(when): the pill is \(ground)", line: line)
  }

  /// The looks the app wrote down since its launch, one for each change.
  private var looks: [String] { trace.filter { $0["event"] == "load.look" }.compactMap { $0["look"] } }

  /// What the app had written down once the first page's look was in, where the phone has the other look. A first page
  /// that draws more than 1 s after its load has the phone's look written first (D51); nothing else may come before
  /// Plato's. From here on a test compares with this.
  private func firstLooks(_ look: Look, line: UInt = #line) -> [String] {
    for _ in 0..<40 where looks.last != look.rawValue { usleep(100_000) }
    let first = looks
    XCTAssertTrue(
      [[look.rawValue], [look.other.rawValue, look.rawValue]].contains(first), "opening wrote \(first)", line: line)
    return first
  }

  private func expectPlatosLook(_ look: Look) throws {
    openLesson(plato: look, phone: look.other)
    waitFor(look, at: [middle, bottom], "the lesson")
    let first = firstLooks(look)

    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    switchAway()
    try expectPill(look, "the lesson, switching back")
    XCTAssertEqual(looks, first)

    // "Can't reach Plato" is the app's own: it has the phone's.
    XCTAssertTrue(pill.waitForNonExistence(timeout: 10))
    switchAway { goAway(.refused) }
    expect(cantReach)
    waitFor(look.other, at: [CGPoint(x: 8, y: app.frame.midY)], "Can't reach Plato")
  }

  func testPlatoDarkOnALightPhone() throws { try expectPlatosLook(.dark) }
  func testPlatoLightOnADarkPhone() throws { try expectPlatosLook(.light) }

  /// D50: from the moment iOS closes the web content until the page has drawn again, the look stays. The web view
  /// gives the phone's ground for a moment in between, too short for a picture: the app's own record tells.
  func testTheLookStaysWhenTheWebContentIsClosed() throws {
    openLesson(plato: .dark, phone: .light)
    let first = firstLooks(.dark)
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    let before = plato.requests(to: "/").count
    try endWebContent()
    try expectPill(.dark, "the lesson, closed by iOS")
    XCTAssertTrue(pill.waitForNonExistence(timeout: 20))
    sleep(2)
    XCTAssertEqual(plato.requests(to: "/").count, before + 1, "the lesson was not loaded again: this proves nothing")
    XCTAssertEqual(looks, first)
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
    let first = firstLooks(.dark)
    link("Next lesson").tap()
    expect(page("Reading a tide table"))
    waitFor(.light, at: [middle], "the light page")
    sleep(2)
    XCTAssertEqual(looks, first + ["light"])
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4.5))
    switchAway()
    try expectPill(.light, "the light page, switching back")
  }

  /// The phone changes while a lesson is open: Plato follows it until the learner has picked a look.
  func testThePhoneChangesUnderALesson() throws {
    openLesson(plato: nil, phone: .light)
    expect(1, of: "load.look", within: 5)  // the lesson's own look is taken 1 s after its load
    for look in [Look.dark, .light] {
      notify_post("PLATO_TEST_LOOK.\(look.rawValue)")
      waitFor(look, at: [middle, bottom], "the lesson that follows")
    }
    XCTAssertEqual(looks, ["light", "dark", "light"])

    for picked in [Look.dark, .light] {
      app.terminate()
      openLesson(plato: picked, phone: picked)
      for phone in [picked.other, picked] {
        notify_post("PLATO_TEST_LOOK.\(phone.rawValue)")
        sleep(2)
        waitFor(picked, at: [middle, bottom], "\(picked) picked, the phone \(phone)")
      }
      XCTAssertEqual(looks, [picked.rawValue])
    }
  }
}
