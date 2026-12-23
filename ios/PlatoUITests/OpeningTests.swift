import XCTest

/// Wireframes A: opening from scratch, another page, and **Try again**.
final class OpeningTests: PlatoTestCase {
  func testOpensToday() {
    app.launch()
    expect(page("Today"), within: first)
    XCTAssertFalse(cantReach.exists)
    XCTAssertEqual(events.filter { $0 != "active" }, ["opening", "shown", "open"])
  }

  func testCantReachWhenOpening() throws {
    for how in Away.allCases {
      goAway(how)
      app.launch()
      let opened = Date(timeIntervalSince1970: try time(of: "opening"))
      try expectLost(since: opened, "opening, \(how)")
      XCTAssertFalse(app.otherElements["launch"].exists)
      app.terminate()
      try comeBack()
    }
  }

  func testCantReachWhenAPageChanges() throws {
    for how in Away.allCases {
      app.launch()
      expect(link("Lesson 3"), within: first)
      goAway(how)
      let asked = try firstTime(of: "load.asked") { link("Lesson 3").tap() }
      try expectLost(since: asked, "page change, \(how)")
      app.terminate()
      try comeBack()
    }
  }

  func testOtherAnswersArePlatos() throws {
    for status in [404, 500] {
      plato.on("/", .status(status))
      app.launch()
      expect(page("Answer \(status)"), within: first)
      XCTAssertFalse(events.contains("lost"))
      app.terminate()
    }
    plato.on("/", FakePlato.Answer(status: 307, headers: ["Location": "/unlock"]))
    plato.on("/unlock", .page("Enter your passcode"))
    app.launch()
    expect(page("Enter your passcode"), within: first)
    XCTAssertFalse(events.contains("lost"))
  }

  func testOtherAnswersArePlatosWhenAPageChanges() throws {
    for status in [404, 500] {
      plato.on("/lesson", .status(status))
      app.launch()
      expect(link("Lesson 3"), within: first)
      link("Lesson 3").tap()
      expect(page("Answer \(status)"))
      XCTAssertFalse(events.contains("lost"))
      app.terminate()
    }
    plato.on("/lesson", FakePlato.Answer(status: 307, headers: ["Location": "/unlock"]))
    plato.on("/unlock", .page("Enter your passcode"))
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    expect(page("Enter your passcode"))
    XCTAssertFalse(events.contains("lost"))
  }

  /// The launch screen stays until the page is here: never a blank page.
  func testLateAnswerWhenOpening() throws {
    var late = FakePlato.Answer.page("Today")
    late.after = 4.5
    plato.on("/", late)
    app.launch()
    expect(app.otherElements["launch"])
    expect(page("Today"), within: first)
    XCTAssertFalse(app.otherElements["launch"].exists)
    XCTAssertFalse(events.contains("lost"))
    XCTAssertGreaterThan(try time(of: "open") - time(of: "opening"), 4.4)
  }

  /// D43: the web view's own start, a second or more, is not taken from Plato's 6 s.
  func testTheWebViewsStartIsNotPlatos() throws {
    var late = FakePlato.Answer.page("Today")
    late.after = 5.2
    plato.on("/", late)
    app.launch()
    expect(page("Today"), within: first)
    XCTAssertFalse(events.contains("lost"))
    let asked = try XCTUnwrap(plato.requests(to: "/").first).at.timeIntervalSince1970
    XCTAssertGreaterThan(asked - (try time(of: "opening")), 0.8, "the web view was there at once: this proves nothing")
  }

  /// Opens the app with a web view that takes [seconds] to start, one number for each load before its first request.
  private func launchLate(_ seconds: String) throws -> TimeInterval {
    app.launchEnvironment["PLATO_TEST_LATE_START"] = seconds
    app.launch()
    return try time(of: "opening")
  }

  /// When the web view first asked for Today, by the same clock.
  private func firstAsked() throws -> TimeInterval {
    try XCTUnwrap(plato.requests(to: "/").first, "the web view never asked").at.timeIntervalSince1970
  }

  /// D43: a web view that is slow to start, as on a phone just restarted, is no sign that Plato is away.
  func testASlowStartIsNotPlatoAway() throws {
    let opening = try launchLate("9")
    expect(page("Today"), within: 30)
    XCTAssertGreaterThan(try firstAsked() - opening, 8.5, "the start was not slow: this proves nothing")
    XCTAssertEqual(events.filter { $0 != "active" }, ["opening", "shown", "open"])
  }

  /// D43: and Plato away is found without waiting for the web view.
  func testCantReachDuringASlowStart() throws {
    for how in [Away.silent, .refused] {
      goAway(how)
      try expectLost(since: Date(timeIntervalSince1970: try launchLate("20")), "a slow start, \(how)")
      XCTAssertEqual(plato.requests(to: "/").count, 0, "the web view had started: this proves nothing")
      app.terminate()
      try comeBack()
    }
  }

  /// D43: Plato answers the check and goes before the web view's first request: that request has its own 6 s, also
  /// when the start took almost all of its 30.
  func testPlatoGoesAwayDuringASlowStart() throws {
    let opening = try launchLate("27")
    let end = Date(timeIntervalSinceNow: 5)
    while plato.requests(to: "/favicon.ico").isEmpty, Date() < end { usleep(50_000) }
    XCTAssertEqual(plato.requests(to: "/favicon.ico").count, 1)
    sleep(1)  // the check has its answer
    goAway(.silent)
    XCTAssertTrue(cantReach.waitForExistence(timeout: 45))
    let asked = try firstAsked()
    XCTAssertGreaterThan(asked - opening, 26.5, "the start was not slow: this proves nothing")
    let took = try time(of: "lost") - asked
    XCTAssertTrue((5.5...7).contains(took), "\(took) s after the request")
  }

  /// D43: once Plato has answered, what the opening check would have said is not about it, also before the page draws.
  /// On return the web view has started, so that the answer is here long before the check's 6 s are over.
  func testTheAnswerEndsTheOpeningCheck() throws {
    plato.on("/", .silent)
    launchLateDraw("9")
    let end = Date(timeIntervalSinceNow: first)
    while plato.requests(to: "/").isEmpty, Date() < end { usleep(50_000) }
    switchAway {
      plato.on("/", .page("Today"))
      plato.on("/favicon.ico", .silent)
    }
    expect(page("Today"), within: 20)
    XCTAssertEqual(plato.requests(to: "/favicon.ico").count, 2)
    XCTAssertGreaterThan(try time(of: "open") - time(of: "foreground"), 8.5, "the page was not late: this proves nothing")
    XCTAssertFalse(events.contains("lost"))
  }

  /// Opens the app with pages that begin to draw late, by one number of seconds for each of Plato's answers.
  private func launchLateDraw(_ seconds: String) {
    app.launchEnvironment["PLATO_TEST_LATE_DRAW"] = seconds
    app.launch()
  }

  /// When Plato sent its first answer for [path].
  private func answered(_ path: String) throws -> TimeInterval {
    try XCTUnwrap(plato.requests(to: path).first?.sent, "no answer for \(path)").timeIntervalSince1970
  }

  /// D43: Plato has answered, so a web view that is slow to draw is no sign that it is away: not when opening, where the
  /// launch screen stays until then, and not for a later page, where the page before it stays.
  func testAPageThatDrawsLateIsNotPlatoAway() throws {
    launchLateDraw("9,9")
    let end = Date(timeIntervalSinceNow: first)
    while plato.requests(to: "/").first?.sent == nil, Date() < end { usleep(50_000) }
    Thread.sleep(until: Date(timeIntervalSince1970: try answered("/") + 7))
    XCTAssertTrue(app.otherElements["launch"].exists, "a blank page")
    expect(link("Lesson 3"))
    XCTAssertGreaterThan(try time(of: "shown") - answered("/"), 8.5, "the page was not late: this proves nothing")
    link("Lesson 3").tap()
    expect(page("Spring tides"), within: 20)
    XCTAssertGreaterThan(try time(of: "shown") - answered("/lesson"), 8.5, "the page was not late: this proves nothing")
    XCTAssertFalse(events.contains("lost"))
  }

  /// D43: a page that never begins to draw is waited for 30 s from Plato's answer, the first one and a later one.
  func testAPageThatNeverDraws() throws {
    launchLateDraw("60,0,60")
    XCTAssertTrue(cantReach.waitForExistence(timeout: 60))
    var took = try time(of: "lost") - answered("/")
    XCTAssertTrue((29.5...32).contains(took), "opening: \(took) s")
    tryAgain.tap()
    expect(link("Lesson 3"))
    link("Lesson 3").tap()
    XCTAssertTrue(cantReach.waitForExistence(timeout: 45))
    took = try time(of: "lost") - answered("/lesson")
    XCTAssertTrue((29.5...32).contains(took), "a later page: \(took) s")
  }

  /// D43: a connection that goes after the answer and before the page is tried again, in the 6 s of the first request.
  func testAnAnswerCutOffIsTriedAgain() throws {
    let cut = onlyAnswered("Spring tides", cutAfter: 1)
    plato.on("/lesson") { $0 == 0 ? cut : .page("Spring tides") }
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    expect(page("Spring tides"))
    XCTAssertEqual(plato.requests(to: "/lesson").count, 2)
    XCTAssertFalse(events.contains("lost"))
    app.terminate()

    // And Plato gone after it: those 6 s end it, not the 30 of a page that is slow to draw.
    plato.on("/lesson") { $0 == 2 ? cut : .silent }
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    XCTAssertTrue(cantReach.waitForExistence(timeout: 45))
    let asked = plato.requests(to: "/lesson")
    XCTAssertEqual(asked.count, 4, "it was not tried again: this proves nothing")
    let took = try time(of: "lost") - asked[2].at.timeIntervalSince1970
    XCTAssertTrue((5.5...7).contains(took), "\(took) s after the first request")
  }

  /// D43: and when those 6 s are over by then, it is lost at once.
  func testAnAnswerCutOffLateIsLostAtOnce() throws {
    plato.on("/lesson", onlyAnswered("Spring tides", cutAfter: 8))
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    XCTAssertTrue(cantReach.waitForExistence(timeout: 45))
    let took = try time(of: "lost") - answered("/lesson")
    XCTAssertTrue((7.5...9.5).contains(took), "\(took) s after the answer")
    XCTAssertEqual(plato.requests(to: "/lesson").count, 1)
  }

  /// D43: a web view that does not start at all is waited for 30 s. **Try again** then waits for its start too.
  func testAWebViewThatDoesNotStart() throws {
    let opening = try launchLate("60,9")
    XCTAssertTrue(cantReach.waitForExistence(timeout: 45))
    let took = try time(of: "lost") - opening
    XCTAssertTrue((29.5...32).contains(took), "\(took) s")
    XCTAssertEqual(plato.requests(to: "/").count, 0, "the web view had started: this proves nothing")
    tryAgain.tap()
    expect(page("Today"), within: 30)
    XCTAssertGreaterThan(try firstAsked() - time(of: "trying"), 8.5, "the start was not slow: this proves nothing")
    XCTAssertEqual(events.filter { $0 != "active" }, ["opening", "lost", "trying", "shown", "open"])
  }

  func testPlatoThatAnswersAfterTwoSeconds() throws {
    plato.awayAtFirst(for: 2, .status(502))
    app.launch()
    expect(page("Today"), within: first)
    XCTAssertFalse(events.contains("lost"))
    XCTAssertGreaterThan(try time(of: "open") - time(of: "opening"), 1.9)
    app.terminate()

    plato.first(nil)
    plato.stop()
    app.launch()
    let opening = try time(of: "opening")
    Thread.sleep(until: Date(timeIntervalSince1970: opening + 2))
    XCTAssertFalse(page("Today").exists)
    try plato.start()
    expect(page("Today"))
    XCTAssertFalse(events.contains("lost"))
  }

  /// D43: a page change is tried again too, for the page asked for and not the one it leaves.
  func testAPageChangeIsTriedAgain() throws {
    app.launch()
    expect(link("Lesson 3"), within: first)
    plato.awayAtFirst(for: 2, .status(502))
    link("Lesson 3").tap()
    expect(page("Spring tides"))
    XCTAssertGreaterThan(plato.requests(to: "/lesson").count, 2)
    XCTAssertEqual(plato.requests(to: "/").count, 1)
    XCTAssertFalse(events.contains("lost"))
  }

  /// D43: a page on its way that another tap replaces is no failure, and the new one has its own 6 s.
  func testAPageReplacedByAnotherIsNoFailure() throws {
    plato.on("/", .page("Today", "<a href='/slow'>Slow</a><a href='/lesson'>Lesson 3</a>"))
    plato.on("/slow", .silent)
    var late = FakePlato.Answer.page("Spring tides")
    late.after = 5.2
    plato.on("/lesson", late)
    app.launch()
    expect(link("Slow"), within: first)
    link("Slow").tap()
    sleep(1)
    XCTAssertEqual(plato.requests(to: "/slow").count, 1)
    link("Lesson 3").tap()
    expect(page("Spring tides"))
    XCTAssertNotNil(plato.requests(to: "/slow").first?.cutOff)
    XCTAssertFalse(events.contains("lost"))
  }

  /// The same between two tries of the page that is replaced, when there is no load for the web view to stop.
  func testAPageReplacedBetweenTriesIsNoFailure() throws {
    plato.on("/", .page("Today", "<a href='/down'>Down</a><a href='/lesson'>Lesson 3</a>"))
    plato.on("/down", .status(502))
    var late = FakePlato.Answer.page("Spring tides")
    late.after = 5.2
    plato.on("/lesson", late)
    app.launch()
    expect(link("Down"), within: first)
    link("Down").tap()
    let end = Date(timeIntervalSinceNow: 4)
    while plato.requests(to: "/down").count < 2, Date() < end { usleep(20_000) }
    link("Lesson 3").tap()
    expect(page("Spring tides"))
    let asked = try XCTUnwrap(plato.requests(to: "/lesson").first).at
    XCTAssertEqual(plato.requests(to: "/lesson").count, 1)
    XCTAssertFalse(plato.requests(to: "/down").contains { $0.at > asked }, "the page left was tried again")
    XCTAssertFalse(events.contains("lost"))
  }

  /// Opens Today and taps Down, which Plato does not answer at first. The page then does [click] by itself 0.2 s after
  /// that answer, while the app waits 0.5 s to try again, and the app puts the retry at the click, in [order].
  private func clickAtTheRetry(_ order: String, _ click: String, _ body: String = "") {
    plato.on("/down") { $0 == 0 ? .status(502) : .page("Down", "<a href='/away'>Away</a>") }
    plato.on("/lesson", .page("Spring tides", "<a href='/away'>Away</a>"))
    plato.on("/away") { $0 == 0 ? .status(502) : .page("Back again") }
    plato.on("/sign") { [plato] _ in
      plato.sentInside("/down").map { Date().timeIntervalSince($0) > 0.2 } == true ? .page("now") : .status(404)
    }
    plato.on(
      "/",
      .page(
        "Today",
        """
        <a href='/down' onclick='watch()'>Down</a><a id=lesson href='/lesson'>Lesson 3</a>\(body)<script>
        function watch() {
          const timer = setInterval(() => {
            const sign = new XMLHttpRequest()
            sign.open('GET', '/sign')
            sign.onload = () => {
              if (sign.status !== 200 || window.clicked) return
              window.clicked = true
              clearInterval(timer)
              \(click)
            }
            sign.send()
          }, 20)
        }
        </script>
        """))
    app.launchEnvironment["PLATO_TEST_RETRY_AT_CLICK"] = order
    app.launch()
    expect(link("Down"), within: first)
    link("Down").tap()
  }

  /// The retry was waiting when the page asked for another one, or the test proves nothing.
  private func expectCrossed() {
    XCTAssertEqual(trace.filter { $0["event"] == "load.crossed" }.count, 1, "no retry was waiting: this proves nothing")
  }

  /// D43: a tap at the moment of a retry opens the page tapped, whichever of the two the web view hears of first.
  func testATapJustAfterARetry() throws { try tapAtTheRetry("before") }
  func testATapJustBeforeARetry() throws { try tapAtTheRetry("after") }

  private func tapAtTheRetry(_ order: String) throws {
    clickAtTheRetry(order, "document.getElementById('lesson').click()")
    expect(page("Spring tides"))
    expectCrossed()
    XCTAssertEqual(plato.requests(to: "/lesson").count, 1)
    XCTAssertEqual(plato.requests(to: "/down").count, 1, "the page left was tried again")
    // Nothing is left of it: the next page that fails at first is tried again, and is the one that opens.
    link("Away").tap()
    expect(page("Back again"))
    XCTAssertEqual(plato.requests(to: "/away").count, 2)
    XCTAssertFalse(events.contains("lost"))
  }

  /// D43: and when Plato's time is up at that moment too, the page tapped is not opened over _Can't reach Plato_.
  func testATapAtTheMomentOfALostRetry() throws {
    clickAtTheRetry("beforeLost", "document.getElementById('lesson').click()")
    expect(cantReach)
    expectCrossed()
    sleep(2)
    XCTAssertTrue(cantReach.exists)
    XCTAssertEqual(plato.requests(to: "/lesson").count, 0)
  }

  private let form = """
    <form id=form method=post action='/sent'><input name=answer aria-label=Answer value='High water'></form>
    """

  /// D43: a form sent just before a retry goes once, by the page.
  func testAFormJustBeforeARetry() throws {
    plato.on("/sent", .page("Sent"))
    clickAtTheRetry("after", "document.getElementById('form').submit()", form)
    expect(page("Sent"))
    expectCrossed()
    XCTAssertEqual(plato.requests(to: "/sent").map(\.method), ["POST"])
    XCTAssertEqual(plato.requests(to: "/down").count, 1)
  }

  /// D43: one sent just after it is lost to the retry. The app does not send it: it has no body to send.
  func testAFormJustAfterARetry() throws {
    plato.on("/sent", .page("Sent"))
    clickAtTheRetry("before", "document.getElementById('form').submit()", form)
    expect(page("Down"))
    expectCrossed()
    sleep(2)
    XCTAssertEqual(plato.requests(to: "/sent").count, 0)
    XCTAssertFalse(events.contains("lost"))
  }

  /// D43: a page cut off partway is loaded again once Plato answers, and only once.
  func testAPageCutOffIsLoadedAgain() throws {
    let cut = half("Spring tides", cut: true)
    let whole = FakePlato.Answer.page("Spring tides", "<a href='/next'>Next lesson</a>")
    plato.on("/lesson") { $0 == 0 ? cut : whole }
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    expect(link("Next lesson"))
    XCTAssertEqual(plato.requests(to: "/lesson").count, 2)
    XCTAssertFalse(events.contains("lost"))
    app.terminate()

    plato.on("/lesson", cut)
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    expect(page("Spring tides"))
    sleep(5)
    XCTAssertEqual(plato.requests(to: "/lesson").count, 4)
    XCTAssertFalse(events.contains("lost"))
  }

  /// The learner who moves on from a page that was cut off is not taken back to it.
  func testMovingOnFromAPageCutOff() throws {
    var cut = FakePlato.Answer.page(
      "Spring tides", "<a href='/next'>Onwards</a><p>\(String(repeating: "Water. ", count: 1000))</p>")
    cut.part = cut.body.utf8.count - 200
    cut.cut = true
    plato.on("/lesson", cut)
    plato.on("/favicon.ico", FakePlato.Answer(type: "image/x-icon", body: "icon", after: 4))
    app.launch()
    expect(link("Lesson 3"), within: first)
    let opening = plato.requests(to: "/favicon.ico").count
    link("Lesson 3").tap()
    expect(link("Onwards"))
    let end = Date(timeIntervalSinceNow: 4)
    while plato.requests(to: "/favicon.ico").count == opening, Date() < end { usleep(50_000) }
    link("Onwards").tap()
    expect(page("Reading a tide table"))
    XCTAssertEqual(plato.requests(to: "/favicon.ico").count, opening + 1)  // it was asked for, and answers after this
    sleep(5)
    XCTAssertTrue(page("Reading a tide table").exists)
    XCTAssertEqual(plato.requests(to: "/lesson").count, 1)
  }

  /// D43: a page that gives its own load up, with none in its place, has lost nothing.
  func testALoadGivenUpIsNoFailure() throws {
    let elsewhere = plato.url.replacingOccurrences(of: "127.0.0.1", with: "localhost")
    plato.on("/", .page("Today", "<a href='/out'>Out</a><a href='/slow'>Slow</a><a href='#here'>Here</a><p id=here>Here it is</p>"))
    plato.on("/out", FakePlato.Answer(status: 307, headers: ["Location": elsewhere + "other"]))
    plato.on("/slow", .silent)
    app.launch()
    expect(link("Out"), within: first)
    link("Slow").tap()
    sleep(1)
    link("Here").tap()
    sleep(7)  // the slow page's time would be up
    XCTAssertNotNil(plato.requests(to: "/slow").first?.cutOff)  // it was given up
    XCTAssertFalse(events.contains("lost"))
    link("Out").tap()
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 15))
    app.activate()
    expect(link("Out"))
    sleep(7)
    XCTAssertTrue(link("Out").isHittable)
    XCTAssertFalse(events.contains("lost"))
    safari.terminate()
  }

  /// Opens a page that does [move] by itself, a request for [path], as soon as Plato has got the check of **Try again**,
  /// and goes as far as **Try again**. The page asks for its sign with `XMLHttpRequest`, which the app does not watch.
  private func tryAgainWhileThePageMoves(_ move: String, to path: String, _ form: String = "") throws {
    plato.on("/go", .status(404))
    plato.on(
      "/",
      .page(
        "Today",
        """
        \(form)<script>
        const timer = setInterval(() => {
          const sign = new XMLHttpRequest()
          sign.onload = () => {
            if (sign.status !== 200 || window.moved) return
            window.moved = true
            clearInterval(timer)
            \(move)
          }
          sign.open('GET', '/go')
          sign.send()
        }, 500)
        </script>
        """))
    app.launch()
    expect(page("Today"), within: first)
    var checks = 0
    plato.first { request in
      if request.path == "/favicon.ico" { checks += 1 }  // the first is for coming back
      if request.path == "/go" { return .status(checks < 2 ? 404 : 200) }
      return request.path == path ? nil : .silent
    }
    switchAway()
    expect(cantReach)
    XCTAssertEqual(plato.requests(to: path).count, 0, "the page has moved already")
    tryAgain.tap()
    expect(still, within: 12)
    let moved = try XCTUnwrap(plato.requests(to: path).first, "the page did not move").at.timeIntervalSince1970
    let into = moved - (try time(of: "trying"))
    XCTAssertTrue((0...3).contains(into), "the test's own set-up, not the app: the page moved \(into) s into the check, not early in it")
    XCTAssertGreaterThan(try time(of: "announce") - time(of: "trying"), 5.5)
  }

  /// A page can move by itself under _Can't reach Plato_: only the check that **Try again** makes decides.
  func testAPageThatMovesByItselfWhileTryingAgain() throws {
    try tryAgainWhileThePageMoves("location.href = '/lesson'", to: "/lesson")
    XCTAssertEqual(plato.requests(to: "/lesson").count, 1)
    XCTAssertEqual(events.filter { $0 == "open" }.count, 1)
  }

  /// The same when what the page sends by itself fails at once, as a form does: the check still gets its 6 s.
  func testAPageThatFailsByItselfWhileTryingAgain() throws {
    plato.on("/send", .status(502))
    try tryAgainWhileThePageMoves(
      "document.forms[0].submit()", to: "/send", "<form method=post action=/send></form>")
  }

  /// And under "Still can't reach Plato.", which stays.
  func testAPageThatFailsByItselfWhenLost() throws {
    plato.on(
      "/", .page("Today", "<button onclick=\"setTimeout(() => location.href = '/lesson', 20000)\">Later</button>"))
    app.launch()
    expect(app.webViews.buttons["Later"], within: first)
    app.webViews.buttons["Later"].tap()
    plato.first { _ in .silent }
    switchAway()
    expect(cantReach)
    tryAgain.tap()
    expect(still, within: 12)
    XCTAssertEqual(plato.requests(to: "/lesson").count, 0, "too late: the page has moved already")
    let end = Date(timeIntervalSinceNow: 15)
    while plato.requests(to: "/lesson").isEmpty, Date() < end { usleep(50_000) }
    XCTAssertEqual(plato.requests(to: "/lesson").count, 1, "the page did not move")
    sleep(8)  // its 6 s are up
    XCTAssertTrue(still.exists)
  }

  func testTryAgainAfterOpening() throws {
    goAway(.s502)
    app.launch()
    expect(cantReach)
    XCTAssertFalse(still.exists)
    let button = tryAgain.frame
    tryAgain.tap()
    expect(app.buttons["Trying…"], within: 3)
    expect(still, within: 12)
    XCTAssertEqual(trace.filter { $0["event"] == "announce" }.map { $0["words"] }, ["Still can’t reach Plato."])
    expect(tryAgain)
    XCTAssertEqual(tryAgain.frame, button, "the button jumped")
    let middle = (cantReach.frame.minY + still.frame.maxY) / 2
    try comeBack()
    tryAgain.tap()
    expect(page("Today"))
    XCTAssertFalse(cantReach.exists)
    // Wireframes A: centred vertically inside the safe area, which Plato's page fills (D51).
    XCTAssertEqual(middle, app.webViews["plato"].frame.midY, accuracy: 1)
  }

  /// D47: a link whose page can't be reached does not become the page **Try again** opens.
  func testTryAgainReturnsToThePageBeforeALinkThatFailed() throws {
    app.launch()
    expect(link("Lesson 3"), within: first)
    link("Lesson 3").tap()
    expect(link("Next lesson"))
    plato.stop()
    link("Next lesson").tap()
    expect(cantReach)
    try plato.start()
    tryAgain.tap()
    expect(page("Spring tides"))
    XCTAssertFalse(page("Reading a tide table").exists)
    XCTAssertEqual(plato.requests(to: "/next").count, 0)
    XCTAssertEqual(plato.requests(to: "/lesson").count, 2)
  }

  /// D47: a move inside Plato (`pushState`) is the last page too.
  func testTryAgainReturnsToAMoveInsidePlato() throws {
    plato.on("/", .page("Today", "<button onclick=\"history.pushState({}, '', '/lesson')\">Move</button>"))
    app.launch()
    expect(app.webViews.buttons["Move"], within: first)
    app.webViews.buttons["Move"].tap()
    switchAway { goAway(.refused) }
    expect(cantReach)
    try comeBack()
    tryAgain.tap()
    expect(page("Spring tides"))
  }

  func testSessionSurvivesQuitting() throws {
    let session = UUID().uuidString
    plato.on("/unlock", .page("Enter your passcode", "<form method=post action=/unlocked><button>Open</button></form>"))
    plato.on(
      "/unlocked",
      FakePlato.Answer(
        status: 303,
        headers: [
          "Location": "/", "Set-Cookie": "plato_session=\(session); Path=/; Max-Age=15552000; HttpOnly; SameSite=lax",
        ]))
    plato.first { request in
      guard request.path == "/", request.headers["cookie"]?.contains(session) != true else { return nil }
      return FakePlato.Answer(status: 307, headers: ["Location": "/unlock"])
    }
    app.launch()
    expect(app.webViews.buttons["Open"], within: first)
    app.webViews.buttons["Open"].tap()
    expect(page("Today"))
    app.terminate()
    app.launch()
    expect(page("Today"), within: first)
    XCTAssertEqual(plato.requests(to: "/unlock").count, 1)
  }

  func testALinkToAnotherSiteOpensSafari() throws {
    let elsewhere = plato.url.replacingOccurrences(of: "127.0.0.1", with: "localhost")
    plato.on("/", .page("Today", "<a href='\(elsewhere)other'>Elsewhere</a>"))
    app.launch()
    expect(link("Elsewhere"), within: first)
    link("Elsewhere").tap()
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 15))
    app.activate()
    expect(link("Elsewhere"))
    XCTAssertTrue(link("Elsewhere").isHittable)
    XCTAssertFalse(events.contains("lost"))
    safari.terminate()
  }

  /// D43: a form is sent once, also when Plato is away: sending it again could do its work twice.
  func testAFormIsNotSentAgain() throws {
    plato.on("/", .page("Today", "<form method=post action=/send><button>Send</button></form>"))
    plato.on("/send", .status(502))
    app.launch()
    expect(app.webViews.buttons["Send"], within: first)
    app.webViews.buttons["Send"].tap()
    expect(cantReach)
    XCTAssertEqual(plato.requests(to: "/send").map(\.method), ["POST"])
  }

  /// v2.1 D59: every new tab opens in the page, a course's sources too: there is no Sources sheet.
  func testANewTabOpensInThePage() throws {
    plato.on("/courses/c/sources", .page("Course sources", "<p id=s1>Paper 1</p>"))
    for (label, href, title) in [
      ("Next lesson", "/next", "Reading a tide table"), ("Source 1", "/courses/c/sources#s1", "Course sources"),
    ] {
      plato.on("/", .page("Today", "<a target=_blank rel=noopener href='\(href)'>\(label)</a>"))
      app.launch()
      expect(link(label), within: first)
      link(label).tap()
      // In the app's own web view: the sheet had one of its own.
      expect(app.webViews["plato"].staticTexts[title])
      app.terminate()
    }
  }

  /// D48: at the largest text size the page scrolls, and its button can be used.
  func testLargestTextSize() throws {
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
    goAway(.s502)
    app.launch()
    expect(cantReach)
    try comeBack()
    if !tryAgain.isHittable { app.swipeUp() }
    XCTAssertTrue(tryAgain.isHittable)
    tryAgain.tap()
    expect(page("Today"))
  }
}
