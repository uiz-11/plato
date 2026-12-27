import XCTest

/// The page ends where the keyboard begins (D169): it is laid out in the space above it, with its box on the keyboard,
/// and gets the whole screen back when the keyboard goes.
final class KeyboardTests: PlatoTestCase {
  /// A lesson's shape: words at the top, a box at the bottom of a page one screen high, as `h-svh` makes it. The
  /// `onclick` stands for the listener React has on Plato's pages: without one, a tap on words leaves the focus.
  private static let lesson = FakePlato.Answer(
    headers: ["Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate"],
    body: """
      <!doctype html><html><head><meta charset="utf-8"><title>Lesson</title>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>body{margin:0;font:17px -apple-system}
      #page{height:100svh;display:flex;flex-direction:column}#page p{margin:16px}
      textarea{margin:16px;height:44px;font-size:16px}</style></head>
      <body><div id=page onclick=""><p>The tutor's words</p><div style="flex:1"></div>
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
    // v3.1 D71: nothing is between the page and the keyboard.
    XCTAssertFalse(app.buttons["Done"].exists, "the bar above the keyboard shows")
    XCTAssertLessThan(up.height, full.height, "the page kept its height over the keyboard")
    XCTAssertLessThanOrEqual(up.maxY, keyboard.frame.minY + 1, "the page goes under the keyboard")
    XCTAssertEqual(up.minY, full.minY, "the page moved instead of getting shorter")
    // The box sits at the page's bottom, and the words at the top are still in view: nothing was pushed up.
    XCTAssertGreaterThan(box.frame.maxY, up.maxY - 40)
    XCTAssertLessThanOrEqual(box.frame.maxY, up.maxY)
    XCTAssertGreaterThanOrEqual(words.frame.minY, up.minY)

    words.tap()
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
    XCTAssertEqual(webFrame { $0.height == full.height }, full, "the page did not get the whole screen back")
  }

  /// A chat that scrolls in a view of its own and is at its end, as a chat of Plato's is, over a box, and a line of what the page was told about the keyboard.
  private static let chat = FakePlato.Answer(
    headers: ["Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate"],
    body: """
      <!doctype html><html><head><meta charset="utf-8"><title>Chat</title>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>body{margin:0;font:17px -apple-system}
      #page{height:100svh;display:flex;flex-direction:column}#chat{flex:1;overflow:auto}p{margin:16px}
      textarea{margin:16px;height:44px;font-size:16px}#told{margin:0 16px;font-size:10px}</style></head>
      <body><div id=page onclick=""><p id=told>told</p><div id=chat></div>
      <textarea aria-label="Your message"></textarea></div><script>
      for (let i = 1; i <= 60; i++) chat.insertAdjacentHTML('beforeend', `<p>Line ${i}</p>`)
      chat.scrollTop = chat.scrollHeight
      let height = innerHeight
      const note = (what) => { told.textContent += ' ' + what }
      addEventListener('plato-keyboard-hide', (e) => note('hide:' + Math.round(e.detail)))
      addEventListener('plato-keyboard-hidden', () => note('hidden'))
      addEventListener('plato-keyboard-show', () => note('show'))
      addEventListener('resize', () => { note(innerHeight > height ? 'taller' : 'shorter'); height = innerHeight })
      </script></body></html>
      """)

  /// What the page was told and how its window changed, in order.
  private var told: [String] {
    let line = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'told'")).firstMatch
    return line.label.split(separator: " ").dropFirst().map(String.init)
  }

  private func openChatWithKeyboard() -> XCUIElement {
    plato.on("/", Self.chat)
    app.launch()
    let box = app.webViews.textViews["Your message"]
    expect(box, within: first)
    box.tap()
    expect(app.keyboards.element)
    _ = webFrame { $0.height < app.frame.height - 250 }
    return box
  }

  /// v3.1 D70: the page hears that the keyboard goes before its window grows, and how long it takes.
  func testThePageIsToldAboutTheKeyboard() throws {
    _ = openChatWithKeyboard()
    XCTAssertTrue(told.contains("show"), "\(told)")
    let before = told.count

    // The learner's way out that needs no drag: a tap on the page.
    app.webViews.staticTexts["Line 60"].tap()
    XCTAssertTrue(app.keyboards.element.waitForNonExistence(timeout: 5))
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))

    let after = Array(told.dropFirst(before))
    let hide = try XCTUnwrap(after.firstIndex { $0.hasPrefix("hide:") }, "\(after)")
    let taller = try XCTUnwrap(after.firstIndex(of: "taller"), "\(after)")
    XCTAssertLessThan(hide, taller, "the page grew before it was told: \(after)")
    XCTAssertGreaterThan(Int(after[hide].dropFirst(5)) ?? 0, 100, "\(after)")
    XCTAssertTrue(after.contains("hidden"), "\(after)")
  }

  /// v3.1 D71: a drag down into the keyboard closes it, from a chat that scrolls in a view of its own.
  func testADragIntoTheKeyboardClosesIt() throws {
    let box = openChatWithKeyboard()
    box.typeText("kept")
    let keyboard = app.keyboards.element
    let top = web.frame.minY
    func point(_ y: CGFloat) -> XCUICoordinate {
      app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.midX, dy: y))
    }
    func drag(_ from: CGFloat, to: CGFloat) {
      point(from).press(forDuration: 0.05, thenDragTo: point(to), withVelocity: 300, thenHoldForDuration: 0.3)
    }

    drag(top + 80, to: top + 200)
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
    XCTAssertTrue(keyboard.exists, "a drag inside the chat closed the keyboard")

    drag(top + 80, to: app.frame.maxY - 20)
    XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5), "the keyboard stayed")
    XCTAssertEqual(box.value as? String, "kept")
  }
}
