import UIKit
import WebKit

@MainActor
protocol PlatoPageDelegate: AnyObject {
  /// The page's response is here: it draws from now on.
  func pageDidShow(_ page: PlatoPage)
  /// A load could not reach Plato (D43).
  func pageDidFail(_ page: PlatoPage)
  /// Something on the page may have lost Plato (D44).
  func pageAsksForCheck(_ page: PlatoPage)
  /// A link of Plato's that opens a new tab.
  func page(_ page: PlatoPage, opensNewTab url: URL)
}

/// One web view of Plato's with the rules for its loads (v1.6 D43, D44, D47, D49) and the pill over it (D46). The
/// app has one, and the Sources sheet another.
final class PlatoPage: UIView {
  weak var delegate: PlatoPageDelegate?
  let web: WKWebView
  private let home: URL
  private let pill = PillView()
  private var pillTop: NSLayoutConstraint!

  /// The main frame's load from its start to its response.
  private var loading: URLRequest?
  /// The request the web view last asked about, which a load that starts now is for.
  private var candidate: URLRequest?
  private var deadline: Date?
  /// Whether the load's first request has left, which starts its 6 s (D43).
  private var isAsked = false
  private var loadTimer: Timer?
  private var retryTimer: Timer?
  /// What to load when the app is back: a load that the background stopped, or the last page when iOS closed the
  /// web content (D50).
  private var loadOnReturn: URL?
  private var isPaused = false

  var isLoading: Bool { loading != nil }

  /// D47: the last page that was shown, in this run only. The back-forward list moves when a page is committed and
  /// when a page moves inside Plato; `WKWebView.url` is the next page's from before its load starts until it fails.
  var lastPage: URL? {
    guard let url = web.backForwardList.currentItem?.url, url.isSameOrigin(as: home) else { return nil }
    return url
  }

  init(home: URL, scripts: [WKUserScript] = []) {
    self.home = home
    let configuration = WKWebViewConfiguration()
    let content = configuration.userContentController
    content.addUserScript(
      WKUserScript(source: PageScript.watchFetch, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    scripts.forEach(content.addUserScript)
    web = WKWebView(frame: .zero, configuration: configuration)
    super.init(frame: .zero)
    content.add(WeakHandler(self), name: PageScript.handler)
    web.navigationDelegate = self
    web.allowsLinkPreview = false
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
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  /// Whether the page takes anything from the learner: touches, typing, VoiceOver (D45).
  func block(_ on: Bool) {
    if on { endEditing(true) }
    web.isUserInteractionEnabled = !on
    web.accessibilityElementsHidden = on
  }

  /// D46: the pill 8 pt under [bottom], over the faded page.
  func showPill(under bottom: CGFloat) {
    pillTop.constant = bottom + 8
    pill.isHidden = false
    web.alpha = 0.55
  }

  func endPill() {
    pill.isHidden = true
    web.alpha = 1
  }

  // MARK: Loads

  func open(_ url: URL) {
    endLoad()
    loadNow(URLRequest(url: url))
  }

  func stop() {
    endLoad()
    if web.isLoading { web.stopLoading() }
  }

  /// The app is in the background: a page on its way is loaded again on return.
  func pause() {
    isPaused = true
    if let unfinished = loading, unfinished.isGet { loadOnReturn = unfinished.url }
    stop()
  }

  /// Plato is there again: loads what [pause] left.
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
    loading = request
    if deadline == nil { startClock(Reach.loadLimit) }
    if let url = request.url, url == lastPage { web.reload() } else { web.load(request) }
  }

  /// Gives the load [seconds] from now, or what is left of the time it has when that is less.
  private func startClock(_ seconds: TimeInterval) {
    let end = min(Date(timeIntervalSinceNow: seconds), deadline ?? .distantFuture)
    deadline = end
    loadTimer?.invalidate()
    loadTimer = Timer.scheduledTimer(withTimeInterval: end.timeIntervalSinceNow, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.loadFailed() }
    }
  }

  private func endLoad() {
    loadTimer?.invalidate()
    retryTimer?.invalidate()
    deadline = nil
    isAsked = false
    loading = nil
  }

  /// One try failed: another after 0.5 s while the 6 s last, unless it would send a form again.
  private func tryFailed() {
    guard let request = loading, let deadline else { return }
    guard request.isGet, deadline.timeIntervalSinceNow > Reach.retryAfter else { return loadFailed() }
    retryTimer?.invalidate()
    retryTimer = Timer.scheduledTimer(withTimeInterval: Reach.retryAfter, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.loadNow(request) }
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
    candidate = action.request
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    // The app's own load, a retry included, keeps its clock. Any other is the page's: a link, a form, a script's.
    if loading?.url != candidate?.url || loading == nil {
      endLoad()
      loading = candidate
    }
    guard !isAsked else { return }
    isAsked = true
    startClock(Reach.timeout)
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
    endLoad()  // a page from the web view's own memory has no response to end it
    delegate?.pageDidShow(self)
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
  ) {
    if !error.isStop { tryFailed() }
  }

  /// The connection went in the middle of a page that had begun: ask whether Plato is still there.
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if !error.isStop { delegate?.pageAsksForCheck(self) }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    guard let page = lastPage else { return }
    if isPaused { loadOnReturn = page } else { open(page) }
  }
}

extension PlatoPage: WKScriptMessageHandler {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isSameOrigin(as: home) == true else { return }
    delegate?.pageAsksForCheck(self)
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
