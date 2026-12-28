import XCTest

/// The page ends where the keyboard begins (D169): it is laid out in the space above it, with its box on the keyboard,
/// and gets the whole screen back when the keyboard goes. A page that says it moves with the keyboard itself keeps its
/// height and is told how much the keyboard covers (v3.1 D120). No bar with a check mark stands on the keyboard.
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
      <body><div id=page><p tabindex=0>The tutor's words</p><div style="flex:1"></div>
      <textarea aria-label="Your message"></textarea></div></body></html>
      """)

  /// A page that moves with the keyboard itself, as Plato's chat does: it shows what the app told it last.
  private static let moving = FakePlato.Answer.page(
    "Chat",
    """
    <p id=told tabindex=0>not told</p><textarea aria-label="Your message"></textarea><a href="/">Lesson</a>
    <script>
      window.platoKeyboard = (covered) => { told.textContent = "covered " + Math.round(covered) }
      window.webkit.messageHandlers.plato.postMessage({ keyboard: true })
    </script>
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
    XCTAssertLessThan(up.height, full.height, "the page kept its height over the keyboard")
    XCTAssertLessThanOrEqual(up.maxY, keyboard.frame.minY + 1, "the page goes under the keyboard")
    XCTAssertEqual(up.minY, full.minY, "the page moved instead of getting shorter")
    // The box sits at the page's bottom, and the words at the top are still in view: nothing was pushed up.
    XCTAssertGreaterThan(box.frame.maxY, up.maxY - 40)
    XCTAssertLessThanOrEqual(box.frame.maxY, up.maxY)
    XCTAssertGreaterThanOrEqual(words.frame.minY, up.minY)

    XCTAssertFalse(app.buttons["Done"].exists, "a bar stands on the keyboard")
    words.tap()  // outside the box
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
    XCTAssertEqual(webFrame { $0.height == full.height }, full, "the page did not get the whole screen back")
  }

  func testAPageThatMovesItselfKeepsItsHeight() throws {
    plato.on("/chat", Self.moving)
    plato.on("/", .page("Today", "<a href='/chat'>Next</a>"))
    app.launch()
    let next = app.webViews.links["Next"]
    expect(next, within: first)
    next.tap()
    let box = app.webViews.textViews["Your message"]
    expect(box)
    let full = web.frame

    box.tap()
    let keyboard = app.keyboards.element
    expect(keyboard)
    let told = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'covered '")).firstMatch
    expect(told)
    let covered = Double(told.label.dropFirst("covered ".count)) ?? 0
    XCTAssertGreaterThanOrEqual(covered, Double(full.maxY - keyboard.frame.minY) - 1, "told less than is covered")
    XCTAssertLessThan(covered, Double(full.height) / 2 + 60, "told far more than a keyboard")
    XCTAssertEqual(web.frame, full, "the web view changed its height")

    told.tap()  // outside the box, on something that takes the focus
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
    expect(page("covered 0"))
    XCTAssertEqual(web.frame, full)
  }

  /// The next page has not asked: it is laid out above the keyboard as ever.
  func testThePageAfterOneThatMovesItself() throws {
    plato.on("/", Self.moving)
    plato.on("/lesson", Self.lesson)
    app.launch()
    let link = app.webViews.links["Lesson"]
    expect(link, within: first)
    plato.on("/", Self.lesson)
    link.tap()
    let box = app.webViews.textViews["Your message"]
    let words = page("The tutor's words")
    expect(box)
    let full = web.frame

    box.tap()
    expect(app.keyboards.element)
    let up = webFrame { $0.height < full.height }
    XCTAssertLessThanOrEqual(up.maxY, app.keyboards.element.frame.minY + 1, "the page goes under the keyboard")
    XCTAssertEqual(up.minY, full.minY, "the page moved instead of getting shorter")
    XCTAssertLessThanOrEqual(box.frame.maxY, up.maxY)
    XCTAssertGreaterThanOrEqual(words.frame.minY, up.minY)

    words.tap()
    XCTAssertTrue(app.keyboards.element.waitForNonExistence(timeout: 5))
    XCTAssertEqual(webFrame { $0.height == full.height }, full, "the page did not get the whole screen back")
  }

}
