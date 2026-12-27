import XCTest

/// v3.1 T007: which fingers are a swipe back. The page here only counts what it hears; what a swipe does on a page of
/// Plato's is that page's, and tested with it (D93).
final class SwipeTests: PlatoTestCase {
  override func setUpWithError() throws {
    try super.setUpWithError()
    plato.on(
      "/",
      .page(
        "Swipes",
        """
        <p id="swipes">swipes 0</p><p id="taps">taps 0</p><p id="chosen">nothing chosen</p>
        <button id="edge" style="position:fixed;left:0;bottom:0;width:90px;height:120px">edge</button>
        <p>Words to choose with a long press, many of them, on more than one line of the page.</p>
        <div style="height:2000px"></div><p>The end</p>
        <script>
        let swipes = 0, taps = 0
        addEventListener('plato-swipe-back', () => document.getElementById('swipes').textContent = 'swipes ' + ++swipes)
        document.getElementById('edge').onclick = () => document.getElementById('taps').textContent = 'taps ' + ++taps
        document.addEventListener('selectionchange', () => {
          if (String(getSelection())) document.getElementById('chosen').textContent = 'chosen'
        })
        </script>
        """))
    app.launch()
    expect(page("swipes 0"), within: first)
  }

  private var width: CGFloat { app.frame.width }

  private func at(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
  }

  private func drag(from x: CGFloat, to end: CGFloat, speed: CGFloat = 800, after press: TimeInterval = 0.05) {
    let y = app.frame.midY
    at(x, y).press(
      forDuration: press, thenDragTo: at(end, y), withVelocity: XCUIGestureVelocity(speed), thenHoldForDuration: 0.2)
  }

  /// The count after a finger: a count that should not move is given time to.
  private func count(is swipes: Int, _ what: String, line: UInt = #line) {
    expect(page("swipes \(swipes)"), line: line)
    sleep(1)
    XCTAssertTrue(page("swipes \(swipes)").exists, what, line: line)
  }

  func testWhereItStartsAndHowFarItGoes() {
    drag(from: 2, to: width * 0.8)
    count(is: 1, "a swipe")
    drag(from: 14, to: width * 0.8)
    count(is: 2, "from 14 pt")
    drag(from: 20, to: width * 0.8)
    count(is: 2, "from 20 pt")
    drag(from: 40, to: width * 0.8)
    count(is: 2, "from 40 pt")
    drag(from: 2, to: 2 + width * 0.2, speed: 300)
    count(is: 2, "a fifth of the width")
    drag(from: 2, to: 2 + width * 0.3, speed: 300)
    count(is: 3, "three tenths of the width")
  }

  func testAFingerThatRestsOrIsSlow() {
    drag(from: 2, to: width * 0.8, after: 0.6)
    count(is: 0, "held still first")
    drag(from: 2, to: width * 0.8, speed: 100)
    count(is: 1, "slow from the start")
  }

  func testTheEdgeIsStillThePages() {
    let edge = at(5, app.frame.maxY - 90)
    edge.tap()
    expect(page("taps 1"))
    drag(from: 2, to: width * 0.8)
    count(is: 1, "a swipe")
    XCTAssertTrue(page("taps 1").exists, "a swipe over the button does not press it")

    at(12, page("Words to choose with a long press, many of them, on more than one line of the page.").frame.minY + 10)
      .press(forDuration: 1.2)
    expect(page("chosen"))

    let before = page("swipes 1").frame.minY
    at(4, app.frame.maxY * 0.7).press(forDuration: 0.05, thenDragTo: at(120, app.frame.maxY * 0.4))
    sleep(1)
    XCTAssertLessThan(page("swipes 1").frame.minY, before - 50, "a drag more up than right scrolls")
    count(is: 1, "a vertical drag")
  }

  /// The public calls drag in one line only. This one turns, by XCTest's private calls, in this target alone.
  func testAFingerThatGoesOutAndComesBack() throws {
    for _ in 1...10 {
      try path([(2, 0), (32, 0.1), (width * 0.8, 0.6), (30, 1.2), (30, 1.4)])
    }
    count(is: 0, "out and back")
    try path([(2, 0), (32, 0.1), (width * 0.8, 0.6), (width * 0.8, 0.8)])
    count(is: 1, "the same calls, without the way back")
  }

  private func path(_ points: [(CGFloat, TimeInterval)]) throws {
    let kind = try XCTUnwrap(NSClassFromString("XCPointerEventPath"))
    let records = try XCTUnwrap(NSClassFromString("XCSynthesizedEventRecord"))
    func make(_ type: AnyClass) throws -> NSObject {
      try XCTUnwrap((type as AnyObject).perform(NSSelectorFromString("alloc")).takeUnretainedValue() as? NSObject)
    }
    typealias Start = @convention(c) (NSObject, Selector, CGPoint, Double) -> Unmanaged<NSObject>
    typealias Move = @convention(c) (NSObject, Selector, CGPoint, Double) -> Void
    typealias Lift = @convention(c) (NSObject, Selector, Double) -> Void
    typealias Run = @convention(c) (NSObject, Selector, UnsafeMutablePointer<NSError?>?) -> Bool
    let y = app.frame.midY
    let start = NSSelectorFromString("initForTouchAtPoint:offset:")
    let allocated = try make(kind)
    let finger = unsafeBitCast(allocated.method(for: start), to: Start.self)(
      allocated, start, CGPoint(x: points[0].0, y: y), 0
    ).takeUnretainedValue()
    let move = NSSelectorFromString("moveToPoint:atOffset:")
    for (x, offset) in points.dropFirst() {
      unsafeBitCast(finger.method(for: move), to: Move.self)(finger, move, CGPoint(x: x, y: y), offset)
    }
    let lift = NSSelectorFromString("liftUpAtOffset:")
    unsafeBitCast(finger.method(for: lift), to: Lift.self)(finger, lift, (points.last?.1 ?? 0) + 0.02)
    let record = try XCTUnwrap(
      make(records).perform(NSSelectorFromString("initWithName:"), with: "swipe").takeUnretainedValue() as? NSObject)
    record.perform(NSSelectorFromString("addPointerEventPath:"), with: finger)
    let run = NSSelectorFromString("synthesizeWithError:")
    var error: NSError?
    XCTAssertTrue(
      unsafeBitCast(record.method(for: run), to: Run.self)(record, run, &error), "\(String(describing: error))")
  }
}
