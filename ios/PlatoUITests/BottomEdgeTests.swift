import XCTest

/// v3 T007 (D100–D103): what the app tells a page of the phone's bottom edge. Run on a phone with a home bar and on one
/// without. The page reads the variable itself: with a fallback, 16 would look right when the app says nothing.
final class BottomEdgeTests: PlatoTestCase {
  /// By the phone's model, never from the safe area, which is what the app goes by. An unknown phone fails.
  private func told() throws -> String {
    let model = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? "no model"
    let phones = ["iPhone18,3": "0px", "iPhone18,5": "0px", "iPhone14,6": "16px"]  // iPhone 17, 17e, SE 3
    let value = try XCTUnwrap(phones[model], "which bottom edge has \(model)?")
    print("BOTTOM EDGE \(model) \(value)")
    return value
  }

  /// A page that shows the variable as its head read it, before anything was drawn, and as it is now, with a box that
  /// uses it. [body] goes under them.
  private func edgePage(_ title: String, _ body: String = "", css: String = "") -> FakePlato.Answer {
    .page(
      title,
      """
      <style>\(css)textarea{position:fixed;left:16px;height:44px;bottom:var(--app-box-bottom, 40px)}</style>
      <script>
        const read = () =>
          "[" + getComputedStyle(document.documentElement).getPropertyValue("--app-box-bottom").trim() + "]"
        const atStart = read()
      </script>
      <p id=start></p><p id=now></p><p id=shorter tabindex=0></p>\(body)<textarea aria-label="Your message"></textarea>
      <script>
        start.textContent = "start " + atStart
        const full = innerHeight
        const show = () => {
          now.textContent = "now " + read()
          shorter.textContent = innerHeight < full - 100 ? "keyboard up" : "keyboard down"
        }
        show()
        setInterval(show, 100)
      </script>
      """)
  }

  private func expectTold(_ value: String, _ when: String, line: UInt = #line) {
    expect(page("start [\(value)]"), line: line)
    expect(page("now [\(value)]"), line: line)
  }

  private var box: XCUIElement { app.webViews.textViews["Your message"] }

  func testTheFirstPageAfterAColdStart() throws {
    let value = try told()
    plato.on("/", edgePage("Today"))
    app.launch()
    expect(page("Today"), within: first)
    expectTold(value, "after a cold start")
    // The page's own box is that far from its end.
    let web = app.webViews["plato"].frame
    XCTAssertEqual("\(Int((web.maxY - box.frame.maxY).rounded()))px", value)
  }

  func testTheKeyboardChangesNothing() throws {
    let value = try told()
    plato.on("/", edgePage("Today"))
    app.launch()
    expect(page("keyboard down"), within: first)
    expectTold(value, "before the keyboard")
    box.tap()
    expect(app.keyboards.element)
    expect(page("keyboard up"))
    expectTold(value, "with the keyboard")
    page("keyboard up").tap()  // outside the box, on something that takes the focus
    XCTAssertTrue(app.keyboards.element.waitForNonExistence(timeout: 5))
    expect(page("keyboard down"))
    expectTold(value, "after the keyboard")
  }

  /// A page with a value of its own does not win, nor does one whose `<html>` loses everything it had, as when React
  /// draws the whole page anew.
  func testAnotherPage() throws {
    let value = try told()
    let strip = "for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name)"
    plato.on("/", edgePage("Today", "<a href='/next'>Next</a>"))
    plato.on(
      "/next",
      edgePage(
        "Next page", "<button onclick=\"\(strip);this.textContent='Drawn anew'\">Draw anew</button>",
        css: ":root{--app-box-bottom:9px}"))
    app.launch()
    expect(link("Next"), within: first)
    link("Next").tap()
    expect(page("Next page"))
    expect(page("now [\(value)]"))
    app.webViews.buttons["Draw anew"].tap()
    expect(app.webViews.buttons["Drawn anew"])
    usleep(300_000)  // the page reads again every 100 ms
    XCTAssertTrue(page("now [\(value)]").exists)
  }

  /// iOS closes the page's web content; the page loaded again is told too.
  func testThePageLoadedAgainAfterIOSClosedIt() throws {
    let value = try told()
    plato.on("/") { self.edgePage($0 == 0 ? "First" : "Again") }
    app.launch()
    expect(page("First"), within: first)
    try endWebContent()
    expect(page("Again"), within: first)
    expectTold(value, "loaded again")
  }

  /// v3 D104: on a phone set to Chinese iOS's own words in the app are Chinese, as `zh-Hans` is one of its languages.
  func testAPhoneSetToChinese() {
    plato.on("/", .page("Today", "<input type=file accept='image/*' aria-label=Picture>"))
    app.launchArguments += ["-AppleLanguages", "(zh-Hans)"]
    app.launch()
    expect(page("Today"), within: first)
    app.webViews.buttons["Picture"].firstMatch.tap()
    expect(app.buttons["照片图库"].firstMatch)
  }
}
