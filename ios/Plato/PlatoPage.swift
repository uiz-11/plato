import UIKit
import WebKit

@MainActor
protocol PlatoPageDelegate: AnyObject {
  /// Plato has answered a load: whatever comes now, it is there (D43).
  func pageDidAnswer(_ page: PlatoPage)
  /// The page begins to draw.
  func pageDidShow(_ page: PlatoPage)
  /// A load could not reach Plato (D43).
  func pageDidFail(_ page: PlatoPage)
  /// Something on the page may have lost Plato (D44).
  func pageAsksForCheck(_ page: PlatoPage)
  /// iOS closed the page's web content, so nothing is on screen: the page waits for [resume] (D50).
  func pageLostItsContent(_ page: PlatoPage)
  /// v3.1 D60: the page starts voice input, or is done with it.
  func page(_ page: PlatoPage, voice: Bool)
  /// v3.1 D120: the page on show moves with the keyboard itself, or it is another one that does not.
  func page(_ page: PlatoPage, movesWithKeyboard: Bool)
  /// A link of Plato's that opens a new tab.
  func page(_ page: PlatoPage, opensNewTab url: URL)
}

/// One web view of Plato's with the rules for its loads (v1.6 D43, D44, D47, D49) and the pill over it (D46).
final class PlatoPage: UIView {
  weak var delegate: PlatoPageDelegate?
  let web: WKWebView
  private let home: URL
  private let pill = PillView()
  private var pillTop: NSLayoutConstraint!

  /// The main frame's load from its start until its page begins to draw.
  private var loading: URLRequest?
  /// That load's navigation, and whether the page started it rather than the app.
  private var navigation: WKNavigation?
  private var isPages = false
  /// The request the web view last asked about, which a load that starts now is for.
  private var candidate: URLRequest?
  /// When Plato must have answered: 6 s from the load's first request, nil before it (D43).
  private var answerBy: Date?
  /// Ends the load when it is up: the web view's 30 s to send a request, Plato's 6 to answer it, or the web view's 30
  /// to begin to draw the answer.
  private var loadTimer: Timer?
  private var retryTimer: Timer?
  /// A retry the web view has been given and has not asked about yet, and the page the learner chose meanwhile. The
  /// web view drops that one for the retry without a word, so it is loaded in the retry's place (D43).
  private var unasked: (retry: URL?, chosen: URLRequest?)?
  /// What to load once Plato answers: a load that the background stopped, or the last page when it was cut off
  /// partway or iOS closed the web content (D50).
  private var loadOnReturn: URL?
  private var isPaused = false
  #if DEBUG
    private var lateStart: Timer?
    /// Whether this web view has sent a request yet, for [LateStart].
    private var hasStarted = false
  #endif
  /// The page on screen was cut off, and has been loaded again once.
  private var wasCutOff = false

  var isLoading: Bool { loading != nil }

  /// D47: the last page that was shown, in this run only. The back-forward list moves when a page is committed and
  /// when a page moves inside Plato; `WKWebView.url` is the next page's from before its load starts until it fails.
  var lastPage: URL? {
    guard let url = web.backForwardList.currentItem?.url, url.isSameOrigin(as: home) else { return nil }
    return url
  }

  init(home: URL) {
    self.home = home
    let configuration = WKWebViewConfiguration()
    #if DEBUG
      // v3.1 D65: a test never opens the Mac's microphone.
      if Self.isTest { configuration.preferences.setValue(true, forKey: "mockCaptureDevicesEnabled") }
    #endif
    let content = configuration.userContentController
    web = PlatoWebView(frame: .zero, configuration: configuration)
    super.init(frame: .zero)
    addScripts()
    content.add(WeakHandler(self), name: PageScript.handler)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsLinkPreview = false
    NotificationCenter.default.addObserver(
      self, selector: #selector(keyboardWillChange), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    web.addGestureRecognizer(EdgeSwipe { [weak self] in self?.web.evaluateJavaScript(PageScript.swipeBack) })
    #if DEBUG
      web.isInspectable = true
    #endif

    web.translatesAutoresizingMaskIntoConstraints = false
    pill.translatesAutoresizingMaskIntoConstraints = false
    addSubview(web)
    addSubview(pill)
    pill.isHidden = true
    pillTop = pill.topAnchor.constraint(equalTo: topAnchor)
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: topAnchor), web.bottomAnchor.constraint(equalTo: bottomAnchor),
      web.leadingAnchor.constraint(equalTo: leadingAnchor), web.trailingAnchor.constraint(equalTo: trailingAnchor),
      pillTop, pill.centerXAnchor.constraint(equalTo: centerXAnchor),
    ])
    followTheKeyboard()
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  /// v3 D101, D102: how far a page's message box is from its bottom, for each page loaded from now on. Nil until the app
  /// knows its safe area, which is before the first page is here.
  var boxBottom: Int? {
    didSet { if boxBottom != oldValue { addScripts() } }
  }

  /// All of the app's scripts: one alone cannot be replaced.
  private func addScripts() {
    let content = web.configuration.userContentController
    content.removeAllUserScripts()
    func add(_ source: String, _ time: WKUserScriptInjectionTime) {
      content.addUserScript(WKUserScript(source: source, injectionTime: time, forMainFrameOnly: true))
    }
    add(PageScript.watchFetch, .atDocumentStart)
    add(PageScript.platoApp, .atDocumentStart)
    add(PageScript.language, .atDocumentEnd)
    if let boxBottom { add(PageScript.boxBottom(boxBottom), .atDocumentStart) }
  }

  // MARK: The keyboard

  /// v3.1 D120: the page on show moves with the keyboard itself, so the web view keeps its height. A page says so; each
  /// new one has not yet.
  private(set) var movesWithKeyboard = false {
    didSet {
      guard movesWithKeyboard != oldValue else { return }
      if movesWithKeyboard {
        ownTheKeyboard()
      } else {
        scrollLock = nil
        link?.invalidate()
        link = nil
      }
      delegate?.page(self, movesWithKeyboard: movesWithKeyboard)
    }
  }

  private var scrollLock: NSKeyValueObservation?
  private var follower: UIView?
  private var link: CADisplayLink?
  private var target: CGFloat = 0
  private var start: CGFloat = 0
  private var since = CACurrentMediaTime()

  /// WebKit does nothing of its own for the keyboard from the first page that asks for this: it cannot be given back.
  /// A page that does not ask, after one that did, is still laid out above the keyboard by the web view's height.
  private func ownTheKeyboard() {
    let center = NotificationCenter.default
    for name in [
      UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification,
      UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
    ] { center.removeObserver(web, name: name, object: nil) }
    scrollLock = web.scrollView.observe(\.contentOffset) { scroll, _ in
      MainActor.assumeIsolated { if scroll.contentOffset.y != 0 { scroll.contentOffset.y = 0 } }
    }
  }

  /// A view on the top of the keyboard: where it is on the screen is where the keyboard is, as it moves too.
  private func followTheKeyboard() {
    let view = UIView()
    view.isUserInteractionEnabled = false
    view.translatesAutoresizingMaskIntoConstraints = false
    addSubview(view)
    // All the way down when there is no keyboard, under the safe area too.
    keyboardLayoutGuide.usesBottomSafeArea = false
    NSLayoutConstraint.activate([
      view.bottomAnchor.constraint(equalTo: keyboardLayoutGuide.topAnchor), view.heightAnchor.constraint(equalToConstant: 1),
      view.widthAnchor.constraint(equalToConstant: 1), view.leadingAnchor.constraint(equalTo: leadingAnchor),
    ])
    layoutIfNeeded()
    follower = view
  }

  @objc private func keyboardWillChange(_ note: Notification) {
    guard movesWithKeyboard, let window, let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
    else { return }
    let inWindow = window.convert(end, from: window.screen.coordinateSpace)
    let next = max(0, web.convert(web.bounds, to: window).maxY - inWindow.minY)
    guard link == nil || next != target else { return }
    target = next
    start = keyboardNow()
    since = CACurrentMediaTime()
    link?.invalidate()
    link = CADisplayLink(target: self, selector: #selector(keyboardFrame))
    link?.add(to: .main, forMode: .common)
    // Going down does not wait: a box that starts late has to run, and runs under the keyboard.
    if target < start { keyboardFrame() }
  }

  /// Where the keyboard's top is now: how far over the web view's bottom, negative while it is under it.
  private func keyboardNow() -> CGFloat {
    guard let window, let follower else { return 0 }
    let shown = follower.layer.presentation()?.frame.maxY ?? follower.frame.maxY
    return web.convert(web.bounds, to: window).maxY - convert(CGPoint(x: 0, y: shown), to: window).y
  }

  /// Going up, the page is told when the keyboard is seen to move, not when it is said to: the keyboard is at times
  /// drawn late. Its move starts as far along as the keyboard is, and is not corrected after.
  @objc private func keyboardFrame() {
    let now = keyboardNow()
    let down = target < start
    // Not seen to move in the time its own animation takes: there is none to follow, so straight to the end.
    let still = abs(now - start) <= 1
    guard down || !still || CACurrentMediaTime() - since > 0.3 else { return }
    link?.invalidate()
    link = nil
    let elapsed = down ? 0 : still ? Self.span : Self.time(at: (now - start) / (target - start))
    let below = max(0, (window?.bounds.maxY ?? 0) - web.convert(web.bounds, to: window).maxY)
    web.evaluateJavaScript(
      PageScript.keyboardMoves(
        covered: Double(target), below: Double(below), milliseconds: Double(Self.span),
        at: Date().timeIntervalSince1970 * 1000 - Double(elapsed)))
  }

  /// The keyboard's curve, one sample each 1/60 s, and its time in milliseconds.
  private static let curve: [CGFloat] = [
    0, 0.076, 0.236, 0.362, 0.508, 0.627, 0.724, 0.803, 0.868, 0.915, 0.950, 0.975, 0.988, 0.995, 1,
  ]
  private static let span: CGFloat = 233

  /// How long the keyboard takes to come [part] of its way.
  private static func time(at part: CGFloat) -> CGFloat {
    let p = min(0.99, max(0, part))
    let i = max(0, (curve.firstIndex { $0 >= p } ?? 1) - 1)
    return (CGFloat(i) + (p - curve[i]) / (curve[i + 1] - curve[i])) / CGFloat(curve.count - 1) * span
  }

  /// Whether the page takes anything from the learner: touches, typing, VoiceOver (D45).
  func block(_ on: Bool) {
    if on { endEditing(true) }
    web.isUserInteractionEnabled = !on
    web.accessibilityElementsHidden = on
  }

  /// D46: the pill 8 pt under [bottom], over the faded page.
  func showPill(under bottom: CGFloat) {
    pillTop.constant = bottom + 8
    pill.show()
    web.alpha = 0.55
  }

  /// The pill has Plato's light or dark look, as the page has. Not set on the web view: Plato follows the phone in it
  /// until the learner picks a look (D46).
  var look = UIUserInterfaceStyle.unspecified {
    didSet { pill.overrideUserInterfaceStyle = look }
  }

  var hasPill: Bool { !pill.isHidden }

  func endPill() {
    pill.isHidden = true
    web.alpha = 1
  }

  // MARK: Loads

  func open(_ url: URL) { open(URLRequest(url: url)) }

  private func open(_ request: URLRequest) {
    endLoad()
    loadNow(request)
  }

  func stop() {
    endLoad()
    if web.isLoading { web.stopLoading() }
  }

  /// The app is in the background: a page on its way is loaded again on return.
  func pause() {
    isPaused = true
    if let unfinished = loading {
      if unfinished.isGet { loadOnReturn = unfinished.url }
    } else if web.isLoading {
      loadOnReturn = lastPage  // only part of it is here
    }
    stop()
  }

  /// Plato is there: loads what [pause], or a connection that went, left unfinished.
  func resume() {
    isPaused = false
    guard let url = loadOnReturn else { return }
    loadOnReturn = nil
    open(url)
  }

  /// _Can't reach Plato_ shows, so **Try again** decides what is loaded.
  func forgetPause() {
    isPaused = false
    loadOnReturn = nil
  }

  /// A page opened again at its own address is reloaded: loading an address with a `#` again would only move in it.
  private func loadNow(_ request: URLRequest) {
    Trace.add("load.began")
    loading = request
    navigation = nil  // the try before this one, if it is still ending, is not this load's
    if loadTimer == nil { endLoad(after: Reach.webViewLimit) }
    #if DEBUG
      if !hasStarted, let late = LateStart.next() {
        lateStart = Timer.scheduledTimer(withTimeInterval: late, repeats: false) { [weak self] _ in
          MainActor.assumeIsolated { _ = self?.web.load(request) }
        }
        return
      }
    #endif
    if let url = request.url, url == lastPage { web.reload() } else { web.load(request) }
  }

  /// The load has failed [seconds] from now, in place of the time it had.
  private func endLoad(after seconds: TimeInterval) {
    loadTimer?.invalidate()
    loadTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.loadFailed() }
    }
  }

  private func endLoad() {
    #if DEBUG
      lateStart?.invalidate()
    #endif
    loadTimer?.invalidate()
    loadTimer = nil
    retryTimer?.invalidate()
    unasked = nil
    answerBy = nil
    isPages = false
    navigation = nil
    loading = nil
  }

  /// One try failed: another after 0.5 s while the 6 s last, unless it would send a form again. They are the 6 s of
  /// the first request, also when this try had its answer and was cut off after it.
  private func tryFailed() {
    guard let request = loading else { return }
    navigation = nil
    let left = answerBy?.timeIntervalSinceNow ?? 0
    guard request.isGet, left > Reach.retryAfter else { return loadFailed() }
    endLoad(after: left)
    retryTimer?.invalidate()
    retryTimer = Timer.scheduledTimer(withTimeInterval: Reach.retryAfter, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.unasked = (request.url, nil)
        self?.loadNow(request)
      }
    }
  }

  private func loadFailed() {
    stop()
    delegate?.pageDidFail(self)
  }
}

extension PlatoPage: WKNavigationDelegate {
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    let isMain = action.targetFrame?.isMainFrame ?? true
    guard isMain, let url = action.request.url, url.scheme != "about" else { return decisionHandler(.allow) }
    guard url.isSameOrigin(as: home) else {
      decisionHandler(.cancel)
      UIApplication.shared.open(url)  // D49
      return
    }
    guard action.targetFrame != nil else {
      decisionHandler(.cancel)
      delegate?.page(self, opensNewTab: url)
      return
    }
    #if DEBUG
      let crossing = retryTimer?.isValid == true && url != loading?.url ? RetryAtClick.order : nil
      if crossing != nil { Trace.add("load.crossed") }
      if crossing == .before || crossing == .beforeLost { retryTimer?.fire() }
      defer {
        if crossing == .after { retryTimer?.fire() }
        if crossing == .beforeLost { loadFailed() }
      }
    #endif
    if let asked = unasked, url == asked.retry {
      unasked = nil
      if let chosen = asked.chosen {
        decisionHandler(.cancel)
        open(chosen)
        return
      }
    } else if let loading, url != loading.url {
      // The learner moves on, so the page left is not tried again. A form is not sent by the app (D43).
      retryTimer?.invalidate()
      if action.request.isGet { unasked?.chosen = action.request }
    }
    candidate = action.request
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation started: WKNavigation!) {
    // The app's own load, a retry included, keeps its clock. Any other is the page's: a link, a form, a script's.
    if loading?.url != candidate?.url || loading == nil {
      endLoad()
      loading = candidate
      isPages = true
      loadOnReturn = nil  // the learner has moved on from what was left
    }
    navigation = started
    Trace.add("load.asked")
    #if DEBUG
      hasStarted = true
    #endif
    guard answerBy == nil else { return }
    // However long the web view took to get here, Plato has its whole 6 s.
    answerBy = Date(timeIntervalSinceNow: Reach.timeout)
    endLoad(after: Reach.timeout)
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
  ) {
    guard response.isForMainFrame else { return decisionHandler(.allow) }
    Trace.add("load.answered")
    if let status = (response.response as? HTTPURLResponse)?.statusCode, Reach.isDown(status) {
      decisionHandler(.cancel)
      tryFailed()
      return
    }
    endLoad(after: Reach.webViewLimit)
    delegate?.pageDidAnswer(self)
    #if DEBUG
      if let late = LateDraw.next(), late > 0 {
        Timer.scheduledTimer(withTimeInterval: late, repeats: false) { _ in
          MainActor.assumeIsolated { decisionHandler(.allow) }
        }
        return
      }
    #endif
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    movesWithKeyboard = false
    endLoad()
    delegate?.pageDidShow(self)
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation failed: WKNavigation!, withError error: Error
  ) {
    guard error.isStop else { return tryFailed() }
    // The page gave its own load up, with none in its place: it stays as it is. The app's own load always ends in
    // a page or in a failure, so it keeps its clock.
    if isPages, failed === navigation { endLoad() }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { wasCutOff = false }

  /// The connection went in the middle of a page that had begun: ask whether Plato is still there, and load the page
  /// again if so. Once only: a page that is cut off each time stays as far as it came.
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    guard !error.isStop else { return }
    if !wasCutOff { loadOnReturn = lastPage }
    wasCutOff = true
    delegate?.pageAsksForCheck(self)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard let page = lastPage else { return }
    #if DEBUG
      hasStarted = false
    #endif
    if !isPaused { stop() }
    loadOnReturn = page
    if !isPaused { delegate?.pageLostItsContent(self) }
  }
}

extension PlatoPage: WKScriptMessageHandler {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isSameOrigin(as: home) == true else { return }
    // v2.1 D50: a string is about a fetch (D44); an object tells voice input (v3.1 D60), the keyboard (D120) or the page's language (D51);
    // anything else is dropped.
    if message.body is String {
      delegate?.pageAsksForCheck(self)
      return
    }
    if let voice = (message.body as? [String: Any])?["voice"] as? Bool {
      delegate?.page(self, voice: voice)
      return
    }
    if let keyboard = (message.body as? [String: Any])?["keyboard"] as? Bool {
      movesWithKeyboard = keyboard
      return
    }
    let told = (message.body as? [String: Any])?["language"]
    guard let language = (told as? String).flatMap(Words.Language.init) else {
      Trace.add("ignored", ["language": (told as? String) ?? "none"])
      return
    }
    Words.keep(language)
    Trace.add("language", ["language": language.rawValue])
  }
}

extension PlatoPage: WKUIDelegate {
  #if DEBUG
    fileprivate static var isTest: Bool { ProcessInfo.processInfo.environment["PLATO_TEST_ADDRESS"] != nil }
  #endif

  /// v3.1 D63: the app answers for the page, so WebKit does not ask the learner a second time.
  func webView(
    _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
  ) {
    var granted = MicrophoneRule.grants(
      microphoneAlone: type == .microphone, mainFrame: frame.isMainFrame, scheme: origin.`protocol`, host: origin.host,
      port: origin.port, home: home)
    #if DEBUG
      // D65: a test that did not get the mock devices would record with the Mac's.
      if Self.isTest, webView.configuration.preferences.value(forKey: "mockCaptureDevicesEnabled") as? Bool != true {
        granted = false
      }
      // A test's way to the line of a microphone that is not allowed.
      if Self.isTest, ProcessInfo.processInfo.environment["PLATO_TEST_REFUSE_MICROPHONE"] != nil { granted = false }
    #endif
    Trace.add("media", ["main": String(frame.isMainFrame), "port": String(origin.port), "granted": String(granted)])
    decisionHandler(granted ? .grant : .deny)
  }
}

/// The user content controller holds its handlers strongly; this keeps the page out of that loop.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
  private weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
}

/// Without the bar iOS puts above the keyboard for a page's fields.
/// No bar with arrows and a check mark on the keyboard (v3.1 D120).
private final class PlatoWebView: WKWebView {
  override var inputAccessoryView: UIView? { nil }
}

extension URLRequest {
  fileprivate var isGet: Bool { (httpMethod ?? "GET").uppercased() == "GET" }
}

extension Error {
  /// A load that a newer one replaced, or that the app stopped: not a failure (D43).
  fileprivate var isStop: Bool {
    let error = self as NSError
    return error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled
      || error.domain == "WebKitErrorDomain" && error.code == 102
  }
}
