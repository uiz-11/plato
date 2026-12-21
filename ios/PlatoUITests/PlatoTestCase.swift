import XCTest

/// A test of the app against the fake Plato (v1.6 D53).
class PlatoTestCase: XCTestCase {
  let plato = FakePlato()
  let app = XCUIApplication()

  override func setUpWithError() throws {
    continueAfterFailure = false
    plato.on("/", .page("Today", "<a href='/lesson'>Lesson 3</a>"))
    plato.on("/lesson", .page("Spring tides", "<a href='/next'>Next lesson</a>"))
    plato.on("/next", .page("Reading a tide table"))
    try plato.start()
    app.launchEnvironment["PLATO_TEST_ADDRESS"] = plato.url
    // v2.1 D54: each test starts from a phone that never showed a Plato page. A test that launches again unsets it.
    app.launchEnvironment["PLATO_TEST_FORGET_LANGUAGE"] = "1"
  }

  override func tearDown() {
    printTimes()
    app.terminate()
    plato.stop()
  }

  var cantReach: XCUIElement { app.staticTexts["Can’t reach Plato"] }
  var tryAgain: XCUIElement { app.buttons["Try again"] }
  var still: XCUIElement { app.staticTexts["Still can’t reach Plato."] }
  var pill: XCUIElement { app.staticTexts["Checking connection…"] }

  func page(_ title: String) -> XCUIElement { app.webViews.staticTexts[title] }
  func link(_ title: String) -> XCUIElement { app.webViews.links[title] }

  /// How long a test waits for the first page after a launch. It ends the wait only: no rule is checked by it, and the
  /// web view of a slow computer takes long to start.
  let first: TimeInterval = 30

  func expect(
    _ element: XCUIElement, within seconds: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line
  ) {
    XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) did not show", file: file, line: line)
  }

  /// What the app wrote down, in order: the event's name and its details.
  var trace: [[String: String]] {
    let value = app.otherElements["plato-test-trace"].value as? String ?? "[]"
    return (try? JSONSerialization.jsonObject(with: Data(value.utf8))) as? [[String: String]] ?? []
  }
  /// The steps of a load are left out: they are there for [printTimes]. So are the records of the language (v2.1 D53,
  /// D56), which the tests of v1.6's phases do not count.
  var events: [String] {
    trace.compactMap { $0["event"] }.filter { !$0.hasPrefix("load.") && !Self.wordsEvents.contains($0) }
  }
  static let wordsEvents: Set = ["cantReach", "language", "ignored"]

  /// Puts the last launch's times in the log, in seconds from its start, so that a slow computer can be told from a
  /// wrong app: what the app did, and when the fake got each request and sent its answer.
  private func printTimes() {
    guard app.state == .runningForeground, let start = trace.first.flatMap({ Double($0["at"] ?? "") }) else { return }
    func after(_ time: TimeInterval) -> String { String(format: "%.2f", time - start) }
    let steps = trace.map { "\($0["event"] ?? "") \(after(Double($0["at"] ?? "") ?? 0))" }
    let requests = plato.requests.filter { $0.at.timeIntervalSince1970 >= start }.map { request in
      "\(request.path) \(after(request.at.timeIntervalSince1970))"
        + (request.sent.map { ">\(after($0.timeIntervalSince1970))" } ?? "")
    }
    print("TIMES \(name) \(steps.joined(separator: ", ")) | fake: \(requests.joined(separator: ", "))")
  }

  /// The ways Plato can be away (the wireframes' rule).
  enum Away: String, CaseIterable {
    case silent, refused, s502, s503, s504
  }

  func goAway(_ how: Away) {
    switch how {
    case .silent: plato.first { _ in .silent }
    case .refused: plato.stop()
    case .s502: plato.first { _ in .status(502) }
    case .s503: plato.first { _ in .status(503) }
    case .s504: plato.first { _ in .status(504) }
    }
  }

  func comeBack() throws {
    plato.first(nil)
    plato.stop()
    try plato.start()
  }

  /// Out to the home screen and back. [whileOut] runs once the app is in the background.
  func switchAway() { switchAway {} }
  func switchAway(whileOut: () throws -> Void) rethrows {
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.state == .runningBackgroundSuspended)
    try whileOut()
    app.activate()
  }

  /// The page [title], of which only the top arrives: the link at its end does not.
  func half(_ title: String, cut: Bool = false) -> FakePlato.Answer {
    var answer = FakePlato.Answer.page(title, "<p>\(String(repeating: "Water. ", count: 1000))</p><a href='/next'>Next lesson</a>")
    answer.part = answer.body.utf8.count - 200
    answer.cut = cut
    return answer
  }

  /// Plato's answer for [title] without any of the page, and [seconds] later the connection goes.
  func onlyAnswered(_ title: String, cutAfter seconds: TimeInterval) -> FakePlato.Answer {
    var answer = FakePlato.Answer.page(title)
    answer.part = 0
    answer.cut = true
    answer.cutAfter = seconds
    return answer
  }

  /// Ends the process that holds the page shown last, as iOS does when it is short of memory.
  func endWebContent() throws {
    let process = try XCTUnwrap(trace.last { $0["event"] == "shown" }?["process"].flatMap { Int32($0) })
    XCTAssertGreaterThan(process, 1)
    XCTAssertEqual(kill(process, SIGKILL), 0, "errno \(errno)")
  }

  /// The colours on screen at [points], from one picture, each as red, green and blue.
  func colours(at points: [CGPoint]) throws -> [[Int]] {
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

  /// When the app wrote down the last [event].
  func time(of event: String) throws -> TimeInterval {
    try XCTUnwrap(trace.last { $0["event"] == event }.flatMap { Double($0["at"] ?? "") }, "no \(event) in \(events)")
  }

  /// Waits until the app has written down [event] [count] times since its launch.
  func expect(
    _ count: Int, of event: String, within seconds: TimeInterval, file: StaticString = #filePath, line: UInt = #line
  ) {
    let end = Date(timeIntervalSinceNow: seconds)
    var seen = 0
    repeat {
      seen = trace.filter { $0["event"] == event }.count
      if seen >= count { break }
      usleep(50_000)
    } while Date() < end
    XCTAssertEqual(seen, count, "times \(event)", file: file, line: line)
  }

  /// Does [act], a tap, and gives the time of the first [event] the app wrote down after it. A rule's time starts there:
  /// on a slow computer the test's own tap and the web view's start take seconds before it, which are not Plato's (D43).
  func firstTime(of event: String, after act: () -> Void) throws -> Date {
    let before = trace.filter { $0["event"] == event }.count
    act()
    let end = Date(timeIntervalSinceNow: first)
    while Date() < end {
      if let at = trace.filter({ $0["event"] == event }).dropFirst(before).first.flatMap({ Double($0["at"] ?? "") }) {
        return Date(timeIntervalSince1970: at)
      }
      usleep(50_000)
    }
    return try XCTUnwrap(nil, "no \(event) after the tap")
  }

  /// _Can't reach Plato_ shows, and the app showed it within 10 s of [start], by the computer's clock.
  func expectLost(since start: Date, _ what: String, file: StaticString = #filePath, line: UInt = #line) throws {
    XCTAssertTrue(cantReach.waitForExistence(timeout: 15), "\(what): no page", file: file, line: line)
    let took = try time(of: "lost") - start.timeIntervalSince1970
    XCTAssertTrue((0...10).contains(took), "\(what): \(took) s", file: file, line: line)
  }
}
