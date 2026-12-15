import UIKit
import WebKit

/// The whole app (v1.6 FR-006; plan: The phone app; wireframes A): Plato's pages in a web view, with the launch
/// screen, "Can't reach Plato" and the pill drawn over it.
final class PlatoViewController: UIViewController {
  /// What is on screen: the launch screen (A1), Plato's page, that page while switching back (A5), "Can't reach
  /// Plato" (A2, A4), or the same while it tries again (A3).
  private enum Phase: String { case opening, open, returning, lost, trying }

  private let home: URL
  private var web: WKWebView!
  private let launch = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()!.view!
  private let cantReach = CantReachView()
  private let pill = PillView()
  private var pillTop: NSLayoutConstraint!
  private var observations: [NSKeyValueObservation] = []

  private var phase = Phase.opening {
    didSet { if phase != oldValue { Trace.add(phase.rawValue) } }
  }
  private var inBackground = false

  /// The check under way, for whatever phase it belongs to.
  private var check: Check?
  /// D44: a report came while a check ran, so another follows it.
  private var reportedMeanwhile = false
  private var pillTimer: Timer?

  /// D47: the last page that was shown, in this run only. The back-forward list moves when a page is committed and
  /// when a page moves inside Plato; `WKWebView.url` is already the next page's before that one's load starts.
  private var lastPage: URL? {
    guard let url = web.backForwardList.currentItem?.url, url.isSameOrigin(as: home) else { return nil }
    return url
  }
  /// The main frame's load from its start to its response (D43).
  private var loading: URLRequest?
  /// The request the web view last asked about, which a load that starts now is for.
  private var loadingCandidate: URLRequest?
  private var loadDeadline: Date?
  private var loadTimer: Timer?
  private var retryTimer: Timer?
  private var isRetry = false
  /// What to load once the check on switching back passes: a load that the background stopped, or the last page
  /// when iOS closed the web content (D50).
  private var loadOnReturn: URL?

  init(home: URL) {
    self.home = home
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  // MARK: Views

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(named: "Page")

    let configuration = WKWebViewConfiguration()
    configuration.userContentController.addUserScript(
      WKUserScript(source: PageScript.watchFetch, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    configuration.userContentController.add(WeakHandler(self), name: PageScript.handler)
    web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsLinkPreview = false
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.accessibilityIdentifier = "plato"
    #if DEBUG
      web.isInspectable = true
    #endif

    let safe = view.safeAreaLayoutGuide
    place(web, in: [safe.topAnchor, safe.bottomAnchor, safe.leadingAnchor, safe.trailingAnchor])
    let edges = [view.topAnchor, view.bottomAnchor] as [NSLayoutYAxisAnchor]
    for full in [cantReach, launch] {
      place(full, in: [edges[0], edges[1], view.leadingAnchor, view.trailingAnchor])
    }
    pill.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(pill)
    pillTop = pill.topAnchor.constraint(equalTo: web.topAnchor)
    NSLayoutConstraint.activate([pillTop, pill.centerXAnchor.constraint(equalTo: view.centerXAnchor)])
    pill.isHidden = true
    cantReach.isHidden = true
    cantReach.onTryAgain = { [weak self] in self?.tryAgain() }
    launch.accessibilityIdentifier = "launch"
    Trace.show(in: view)

    observations = [
      web.observe(\.underPageBackgroundColor) { [weak self] _, _ in MainActor.assumeIsolated { self?.paint() } },
    ]
    Trace.add(phase.rawValue)
    block(true)
    open(home)
  }

  private func place(_ child: UIView, in anchors: [AnyObject]) {
    child.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(child)
    NSLayoutConstraint.activate([
      child.topAnchor.constraint(equalTo: anchors[0] as! NSLayoutYAxisAnchor),
      child.bottomAnchor.constraint(equalTo: anchors[1] as! NSLayoutYAxisAnchor),
      child.leadingAnchor.constraint(equalTo: anchors[2] as! NSLayoutXAxisAnchor),
      child.trailingAnchor.constraint(equalTo: anchors[3] as! NSLayoutXAxisAnchor),
    ])
  }

  /// D51: the bands around the page take the page's own colour, and the status bar's text the one that reads on it.
  private func paint() {
    let showsPage = phase == .open || phase == .returning
    view.backgroundColor = showsPage ? web.underPageBackgroundColor : UIColor(named: "Page")
    setNeedsStatusBarAppearanceUpdate()
  }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    guard phase == .open || phase == .returning, web != nil else { return .default }
    var white: CGFloat = 1
    web.underPageBackgroundColor.resolvedColor(with: traitCollection).getWhite(&white, alpha: nil)
    return white < 0.5 ? .lightContent : .darkContent
  }

  /// Whether Plato's page takes anything from the learner: touches, typing, VoiceOver (D45).
  private func block(_ on: Bool) {
    web.isUserInteractionEnabled = !on
    web.accessibilityElementsHidden = on
  }

  // MARK: The phases

  private func showPage() {
    phase = .open
    launch.isHidden = true
    cantReach.isHidden = true
    endPill()
    block(inBackground)
    paint()
  }

  private func showCantReach(still: Bool = false) {
    stopEverything()
    phase = .lost
    view.endEditing(true)
    block(true)
    endPill()
    launch.isHidden = true
    cantReach.show(still ? .still : .ready)
    let isNew = cantReach.isHidden
    cantReach.isHidden = false
    paint()
    if isNew { cantReach.focusTitle() }
    if still {
      let words = "Still can't reach Plato."
      Trace.add("announce", ["words": words])
      UIAccessibility.post(notification: .announcement, argument: words)
    }
  }

  private func tryAgain() {
    stopEverything()
    phase = .trying
    cantReach.show(.trying)
    run { [self] answered in
      if answered { open(lastPage ?? home) } else { showCantReach(still: true) }
    }
  }

  /// What the page reports (D44): a check with nothing on screen.
  private func checkQuietly() {
    guard phase == .open, !inBackground else { return }
    if check != nil {
      reportedMeanwhile = true
      return
    }
    reportedMeanwhile = false
    run { [self] answered in
      if !answered { showCantReach() } else if reportedMeanwhile { checkQuietly() }
    }
  }

  private func run(_ then: @escaping (Bool) -> Void) {
    check = Check(home: home) { [weak self] answered in
      self?.check = nil
      then(answered)
    }
  }

  private func stopEverything() {
    check?.cancel()
    check = nil
    reportedMeanwhile = false
    endLoad()
    if web.isLoading { web.stopLoading() }
  }

  // MARK: Leaving and coming back (D45)

  func enterBackground() {
    inBackground = true
    view.endEditing(true)
    block(true)
    if phase == .open || phase == .returning, let unfinished = loading, unfinished.isGet {
      loadOnReturn = unfinished.url
    }
    stopEverything()
    endPill()
    traceBlocked("background")
  }

  func enterForeground() {
    guard inBackground else { return }  // the first start comes here too
    inBackground = false
    traceBlocked("foreground")
    switch phase {
    case .opening: open(home)
    case .lost, .trying: tryAgain()
    case .open, .returning: comeBack()
    }
  }

  func becomeActive() { traceBlocked("active") }

  private func traceBlocked(_ event: String) { Trace.addState(of: web, event) }

  private func comeBack() {
    phase = .returning
    pillTimer = Timer.scheduledTimer(withTimeInterval: Reach.pillAfter, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.showPill() }
    }
    run { [self] answered in
      guard answered else { return showCantReach() }
      if let url = loadOnReturn {
        loadOnReturn = nil
        open(url)  // the page stays blocked, under the pill's rules, until this one is here
      } else {
        showPage()
      }
    }
  }

  /// D46: 8 pt under the page's header; 69 pt down, as under the player's, when the page does not say.
  private func showPill() {
    var shown = false
    let show = { [weak self] (bottom: CGFloat) in
      guard let self, !shown, phase == .returning, !inBackground else { return }
      shown = true
      pillTop.constant = bottom + 8
      pill.isHidden = false
      web.alpha = 0.55
      Trace.add("pill")
    }
    web.evaluateJavaScript(PageScript.headerBottom) { bottom, _ in
      show((bottom as? NSNumber).map { CGFloat(truncating: $0) } ?? 61)
    }
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: false) { _ in MainActor.assumeIsolated { show(61) } }
  }

  private func endPill() {
    pillTimer?.invalidate()
    pill.isHidden = true
    web.alpha = 1
  }

  // MARK: Loads (D43)

  private func open(_ url: URL) {
    endLoad()
    loadNow(URLRequest(url: url))
  }

  /// A page opened again at its own address is reloaded: loading an address with a `#` again would only move in it.
  private func loadNow(_ request: URLRequest) {
    loading = request
    if loadDeadline == nil { startLoadClock() }
    if let request = request.url, request == lastPage {
      web.reload()
    } else {
      web.load(request)
    }
  }

  private func startLoadClock() {
    loadDeadline = Date(timeIntervalSinceNow: Reach.timeout)
    loadTimer = Timer.scheduledTimer(withTimeInterval: Reach.timeout, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.loadFailed() }
    }
  }

  private func endLoad() {
    loadTimer?.invalidate()
    retryTimer?.invalidate()
    loadDeadline = nil
    loading = nil
    isRetry = false
  }

  /// One try failed: another after 0.5 s while the 6 s last, unless it would send a form again.
  private func tryFailed() {
    guard let request = loading, let deadline = loadDeadline else { return }
    guard request.isGet, deadline.timeIntervalSinceNow > Reach.retryAfter else { return loadFailed() }
    retryTimer = Timer.scheduledTimer(withTimeInterval: Reach.retryAfter, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.isRetry = true
        self?.loadNow(request)
      }
    }
  }

  private func loadFailed() { showCantReach(still: phase == .trying) }
}

// MARK: - The web view's reports

extension PlatoViewController: WKNavigationDelegate, WKUIDelegate {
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
    // A link that opens a new tab, as a source number does: the Sources sheet takes it (D52).
    guard action.targetFrame != nil else { return decisionHandler(.cancel) }
    loadingCandidate = action.request
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    if isRetry {
      isRetry = false
      return  // the same load, on the same clock
    }
    if loading == nil || loading?.url != loadingCandidate?.url {
      // The page's own: a link, a form, or the script's.
      endLoad()
      loading = loadingCandidate
      startLoadClock()
    }
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
  ) {
    guard response.isForMainFrame else { return decisionHandler(.allow) }
    if let status = (response.response as? HTTPURLResponse)?.statusCode, Reach.isDown(status) {
      decisionHandler(.cancel)
      tryFailed()
      return
    }
    endLoad()
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if phase != .lost { showPage() }
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
  ) {
    if error.isStop { return }
    tryFailed()
  }

  /// The connection went in the middle of a page that had begun: ask whether Plato is still there.
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if !error.isStop { checkQuietly() }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    Trace.add("terminated")
    let page = lastPage ?? home
    if inBackground || phase == .returning {
      loadOnReturn = page
    } else if phase == .open {
      open(page)
    }
  }
}

extension PlatoViewController: WKScriptMessageHandler {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isSameOrigin(as: home) == true else { return }
    checkQuietly()
  }
}

/// The user content controller holds its handlers strongly; this keeps the app's controller out of that loop.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
  private weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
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
