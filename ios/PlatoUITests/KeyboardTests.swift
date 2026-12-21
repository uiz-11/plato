import XCTest

/// The page ends where the keyboard begins (D169): it is laid out in the space above it, with its box on the keyboard,
/// and gets the whole screen back when the keyboard goes.
final class KeyboardTests: PlatoTestCase {
  /// A lesson's shape: words at the top, a box at the bottom of a page one screen high, as `h-svh` makes it.
  private static let lesson = FakePlato.Answer(
    headers: ["Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate"],
    body: """
      <!doctype html><html><head><meta charset="utf-8"><title>Lesson</title>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>body{margin:0;font:17px -apple-system}
      #page{height:100svh;display:flex;flex-direction:column}#page p{margin:16px}
      textarea{margin:16px;height:44px;font-size:16px}</style></head>
      <body><div id=page><p>The tutor's words</p><div style="flex:1"></div>
      <textarea aria-label="Your message"></textarea></div></body></html>
      """)

  private var web: XCUIElement { app.webViews["plato"] }

  /// Waits for the web view's height to meet [done], and gives its frame.
  private func webFrame(within seconds: TimeInterval = 5, until done: (CGRect) -> Bool) -> CGRect {
    let end = Date(timeIntervalSinceNow: seconds)
    var frame = web.frame
    while !done(frame) && Date() < end {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
      frame = web.frame
    }
    return frame
  }

  func testThePageEndsAtTheKeyboard() throws {
    plato.on("/", Self.lesson)
    app.launch()
    let box = app.webViews.textViews["Your message"]
    let words = page("The tutor's words")
    expect(box, within: first)
    let full = web.frame

    box.tap()
    let keyboard = app.keyboards.element
    expect(keyboard)
    let up = webFrame { $0.height < full.height }
    // The keyboard's own frame leaves out the form toolbar above it, which the page also ends at.
    XCTAssertLessThan(up.height, full.height, "the page kept its height over the keyboard")
    XCTAssertLessThanOrEqual(up.maxY, keyboard.frame.minY + 1, "the page goes under the keyboard")
    XCTAssertEqual(up.minY, full.minY, "the page moved instead of getting shorter")
    // The box sits at the page's bottom, and the words at the top are still in view: nothing was pushed up.
    XCTAssertGreaterThan(box.frame.maxY, up.maxY - 40)
    XCTAssertLessThanOrEqual(box.frame.maxY, up.maxY)
    XCTAssertGreaterThanOrEqual(words.frame.minY, up.minY)

    // The check mark on the form toolbar closes the keyboard.
    app.buttons["Done"].firstMatch.tap()
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
    XCTAssertEqual(webFrame { $0.height == full.height }, full, "the page did not get the whole screen back")
  }
}
