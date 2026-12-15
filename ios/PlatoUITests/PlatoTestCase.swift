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
    app.launchEnvironment["PLATO_TEST_URL"] = plato.url
  }

  override func tearDown() {
    app.terminate()
    plato.stop()
  }

  var cantReach: XCUIElement { app.staticTexts["Can't reach Plato"] }
  var tryAgain: XCUIElement { app.buttons["Try again"] }
  var still: XCUIElement { app.staticTexts["Still can't reach Plato."] }
  var pill: XCUIElement { app.staticTexts["Checking connection…"] }

  func page(_ title: String) -> XCUIElement { app.webViews.staticTexts[title] }
  func link(_ title: String) -> XCUIElement { app.webViews.links[title] }

  func expect(
    _ element: XCUIElement, within seconds: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line
  ) {
    XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) did not show", file: file, line: line)
  }

  /// What the app wrote down, in order: the event's name and its details.
  var trace: [[String: String]] {
    let value = app.otherElements["trace"].value as? String ?? "[]"
    return (try? JSONSerialization.jsonObject(with: Data(value.utf8))) as? [[String: String]] ?? []
  }
  var events: [String] { trace.compactMap { $0["event"] } }
}
