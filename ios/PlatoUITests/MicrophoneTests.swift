import XCTest

/// v3.1 T004: who gets the microphone, and the screen while voice input is on. The Simulator's devices are WebKit's
/// mock ones (D65).
final class MicrophoneTests: PlatoTestCase {
  /// The other address: a second fake, on another port.
  private let other = FakePlato()

  /// Asks for [what] and hands [say] what it got.
  private static let ask = """
    async function ask(what, say) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(what)
        say('got ' + stream.getTracks().map((track) => track.label).join(', '))
        stream.getTracks().forEach((track) => track.stop())
      } catch (e) { say(e.name) }
    }
    """

  private let buttons = """
    <p id="out">idle</p><p id="app"></p>
    <button onclick="ask({audio: true}, out)">Sound</button>
    <button onclick="ask({video: true}, out)">Picture</button>
    <button onclick="ask({audio: true, video: true}, out)">Both</button>
    <button onclick="tell(true)">On</button><button onclick="tell(false)">Off</button>
    <button onclick="location.reload()">Reload</button><a href="/next">Next lesson</a>
    <button onclick="fetch('/gone')">Ask Plato</button>
    """

  private var script: String {
    """
    <script>\(Self.ask)
    const out = (text) => document.getElementById('out').textContent = text
    const tell = (voice) => window.webkit.messageHandlers.plato.postMessage({ voice })
    document.getElementById('app').textContent = 'app ' + JSON.stringify(window.platoApp ?? null)
    addEventListener('message', (e) => out('frame ' + e.data))
    </script>
    """
  }

  override func setUpWithError() throws {
    try super.setUpWithError()
    try other.start()
    plato.on("/", .page("Today", buttons + script))
  }

  override func tearDown() {
    super.tearDown()
    other.stop()
  }

  private func open() {
    app.launch()
    expect(page("Today"), within: first)
  }

  private func tap(_ button: String) { app.webViews.buttons[button].tap() }
  private func says(_ text: String) {
    expect(app.webViews.staticTexts[text], within: 15)
  }

  private var asked: [String] {
    trace.filter { $0["event"] == "media" }.map { "main \($0["main"] ?? "") granted \($0["granted"] ?? "")" }
  }
  private var screen: [String] { trace.filter { $0["event"] == "awake" }.compactMap { $0["on"] } }

  private func expectScreen(_ states: [String], _ note: String, file: StaticString = #filePath, line: UInt = #line) {
    let end = Date(timeIntervalSinceNow: 20)
    while screen != states && Date() < end { usleep(200_000) }
    XCTAssertEqual(screen, states, note, file: file, line: line)
  }

  /// D63: no second question, also after a reload. The name of the track is that of a mock device (D65).
  func testPlatosPageGetsTheMicrophone() throws {
    open()
    tap("Sound")
    says("got Mock audio device 1")
    tap("Reload")
    says("idle")
    tap("Sound")
    says("got Mock audio device 1")
    // WebKit may remember the grant over a reload and not ask the app again.
    XCTAssertEqual(Set(asked), ["main true granted true"])
  }

  func testTheCameraIsRefused() throws {
    open()
    for button in ["Picture", "Both"] {
      tap("Reload")
      says("idle")
      tap(button)
      says("NotAllowedError")
    }
    XCTAssertEqual(asked, ["main true granted false", "main true granted false"])
  }

  /// A frame asks by itself and tells the page. The outer page allows it to ask, so the refusal is the app's.
  private func expectFrameRefused(at address: String, _ fake: FakePlato) throws {
    fake.on("/frame", .page("Frame", "<script>\(Self.ask)\nask({audio: true}, (t) => parent.postMessage(t, '*'))</script>"))
    plato.on("/", .page("Today", buttons + script + "<iframe src=\"\(address)frame\" allow=\"microphone\"></iframe>"))
    open()
    says("frame NotAllowedError")
    XCTAssertEqual(asked, ["main false granted false"])
  }

  func testAFrameOfPlatosAddressIsRefused() throws {
    try expectFrameRefused(at: plato.url, plato)
  }

  func testAPageOfAnotherAddressIsRefused() throws {
    try expectFrameRefused(at: other.url, other)
  }

  /// D62: each end, from on.
  func testTheScreenStaysOnUntilTheEndOfVoiceInput() throws {
    open()
    tap("On")
    expectScreen(["true"], "on")
    tap("Off")
    expectScreen(["true", "false"], "off by the page")

    tap("On")
    expectScreen(["true", "false", "true"], "on again")
    tap("Reload")
    expectScreen(["true", "false", "true", "false"], "off by a reload")

    says("idle")
    tap("On")
    expectScreen(["true", "false", "true", "false", "true"], "on before the background")
    switchAway()
    expectScreen(["true", "false", "true", "false", "true", "false"], "off in the background")
  }

  func testLostContentEndsTheScreenStayingOn() throws {
    open()
    tap("On")
    expectScreen(["true"], "on")
    try endWebContent()
    expectScreen(["true", "false"], "off when the content is lost")
  }

  func testCantReachEndsTheScreenStayingOn() throws {
    open()
    tap("On")
    expectScreen(["true"], "on")
    plato.first { _ in .silent }
    tap("Ask Plato")
    expect(cantReach, within: 30)
    expectScreen(["true", "false"], "off under Can't reach Plato")
  }

  func testAFramesMessageIsNotTaken() throws {
    let frame = "<script>window.webkit.messageHandlers.plato.postMessage({voice: true}); parent.postMessage('sent', '*')</script>"
    plato.on("/frame", .page("Frame", frame))
    plato.on("/", .page("Today", buttons + script + "<iframe src=\"/frame\"></iframe>"))
    open()
    says("frame sent")
    sleep(1)
    XCTAssertEqual(screen, [])
    tap("On")
    expectScreen(["true"], "the page's own is taken")
  }

  /// D61.
  func testThePageReadsThatItIsInTheApp() throws {
    open()
    says("app {\"voice\":true}")
    tap("Reload")
    says("idle")
    says("app {\"voice\":true}")
  }
}
