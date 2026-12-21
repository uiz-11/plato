import UIKit

/// The whole app (v1.6 FR-006; plan: The phone app; wireframes A): Plato's pages in a web view, with the launch
/// screen, "Can't reach Plato" and the pill drawn over it.
final class PlatoViewController: UIViewController {
  /// What is on screen: the launch screen (A1), Plato's page, that page while switching back (A5), "Can't reach
  /// Plato" (A2, A4), or the same while it tries again (A3).
  private enum Phase: String { case opening, open, returning, lost, trying }

  private let home: URL
  private let page: PlatoPage
  /// The Sources sheet, while one is open (D52).
  private weak var sheet: SourcesSheet?
  private let launch = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()!.view!
  private let cantReach = CantReachView()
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

  init(home: URL) {
    self.home = home
    page = PlatoPage(home: home)
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  // MARK: Views

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(named: "Page")

    page.delegate = self
    page.web.scrollView.contentInsetAdjustmentBehavior = .never
    page.web.accessibilityIdentifier = "plato"

    let safe = view.safeAreaLayoutGuide
    // The page ends where the keyboard begins, so it is laid out in the space above it and its box sits on the
    // keyboard; with no keyboard the guide's top is the safe area's bottom (D169). Pinned to the safe area, the web
    // view kept its height and WebKit pushed the page up, leaving the top of the screen empty.
    place(page, in: [safe.topAnchor, view.keyboardLayoutGuide.topAnchor, safe.leadingAnchor, safe.trailingAnchor])
    for full in [cantReach, launch] {
      place(full, in: [view.topAnchor, view.bottomAnchor, view.leadingAnchor, view.trailingAnchor])
    }
    cantReach.isHidden = true
    cantReach.onTryAgain = { [weak self] in self?.tryAgain() }
    launch.accessibilityIdentifier = "launch"

    observations = [
      page.web.observe(\.underPageBackgroundColor) { [weak self] _, _ in MainActor.assumeIsolated { self?.paint() } },
      page.web.observe(\.isLoading) { [weak self] _, _ in MainActor.assumeIsolated { self?.loadingChanged() } },
    ]
    Trace.add(phase.rawValue)
    block(true)
    page.open(home)
    checkWhileOpening()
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

  /// Plato's light or dark look, read from the page: it can differ from the phone's (D51). None before the first page.
  private var look = UIUserInterfaceStyle.unspecified {
    didSet {
      if look != oldValue { Trace.add("load.look", ["look": look == .dark ? "dark" : "light"]) }
      page.look = look
      sheet?.look = look
    }
  }

  /// From a load's start until 1 s after its end. A new page has the phone's own ground until it draws, which can be
  /// after the load has ended, so that ground says nothing about Plato meanwhile.
  private var isNew = false
  private var newTimer: Timer?

  private func loadingChanged() {
    newTimer?.invalidate()
    isNew = true
    guard !page.web.isLoading else { return }
    newTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.isNew = false
        self?.paint()
      }
    }
  }

  private func readLook() {
    func white(_ colour: UIColor) -> CGFloat {
      var white: CGFloat = 1
      colour.resolvedColor(with: traitCollection).getWhite(&white, alpha: nil)
      return white
    }
    let ground = white(page.web.underPageBackgroundColor)
    if isNew && abs(ground - white(.systemBackground)) < 0.001 { return }
    look = ground < 0.5 ? .dark : .light
  }

  /// D51: the bands around the page take the page's own colour, and the status bar's text the one that reads on it.
  private func paint() {
    readLook()
    let showsPage = phase == .open || phase == .returning
    view.backgroundColor = showsPage ? page.web.underPageBackgroundColor : UIColor(named: "Page")
    setNeedsStatusBarAppearanceUpdate()
  }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    guard phase == .open || phase == .returning else { return .default }
    return switch look {
    case .dark: .lightContent
    case .light: .darkContent
    default: .default
    }
  }

  private func block(_ on: Bool) {
    page.block(on)
    sheet?.block(on)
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
    page.forgetPause()
    sheet?.dismiss(animated: false)
    sheet = nil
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
    page.forgetPause()
    phase = .trying
    cantReach.show(.trying)
    run { [self] answered in
      if answered { page.open(page.lastPage ?? home) } else { showCantReach(still: true) }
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
      guard answered else { return showCantReach() }
      if reportedMeanwhile { return checkQuietly() }
      page.resume()
      sheet?.page.resume()
    }
  }

  /// D43: whether Plato is there, asked without the web view, whose own start can take longer than Plato gets.
  private func checkWhileOpening() {
    run { [self] answered in
      if !answered { showCantReach() }  // else the page is on its way, or has its own time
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
    page.stop()
    sheet?.page.stop()
  }

  // MARK: Leaving and coming back (D45)

  /// Control Center and notifications come here too, without a background: nothing is blocked.
  func resignActive() { traceBlocked("leaving") }

  func enterBackground() {
    inBackground = true
    block(true)
    page.pause()
    sheet?.page.pause()
    stopEverything()
    endPill()
    traceBlocked("background")
  }

  func enterForeground() {
    guard inBackground else { return }  // the first start comes here too
    inBackground = false
    traceBlocked("foreground")
    switch phase {
    case .opening:
      page.resume()
      checkWhileOpening()
    case .lost, .trying: tryAgain()
    case .open, .returning: comeBack()
    }
  }

  func becomeActive() { traceBlocked("active") }

  private func traceBlocked(_ event: String) { Trace.addState(of: sheet?.page ?? page, event) }

  private func comeBack() {
    phase = .returning
    pillTimer?.invalidate()
    pillTimer = Timer.scheduledTimer(withTimeInterval: Reach.pillAfter, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.showPill() }
    }
    run { [self] answered in
      guard answered else { return showCantReach() }
      page.resume()
      sheet?.page.resume()
      showPageWhenLoaded()
    }
  }

  /// The page stays blocked, under the pill's rules, until a load that the background stopped is here.
  private func showPageWhenLoaded() {
    if !page.isLoading && sheet?.page.isLoading != true { showPage() }
  }

  /// D46: 8 pt under the page's header; 69 pt down, as under the player's, when the page does not say.
  private func showPill() {
    var shown = false
    let show = { [weak self] (bottom: CGFloat) in
      guard let self, !shown, phase == .returning, !inBackground else { return }
      shown = true
      if let sheet { sheet.showPill() } else { page.showPill(under: bottom) }
      Trace.add("pill")
    }
    page.web.evaluateJavaScript(PageScript.headerBottom) { bottom, _ in
      show((bottom as? NSNumber).map { CGFloat(truncating: $0) } ?? 61)
    }
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: false) { _ in MainActor.assumeIsolated { show(61) } }
  }

  private func endPill() {
    pillTimer?.invalidate()
    page.endPill()
    sheet?.page.endPill()
  }
}

extension PlatoViewController: PlatoPageDelegate {
  func pageDidAnswer(_ page: PlatoPage) {
    guard phase == .opening else { return }
    check?.cancel()  // Plato is there, whatever the check would say later
    check = nil
  }

  func pageDidShow(_ shown: PlatoPage) {
    Trace.addShown(shown.lastPage, by: shown.web)
    switch phase {
    case .returning: if check == nil { showPageWhenLoaded() }
    case .opening: showPage()
    case .trying: if check == nil { showPage() }  // else the page moved by itself: the check decides
    case .open:
      if shown === sheet?.page { endPill() }
      paint()
    case .lost: break
    }
  }

  func pageDidFail(_ failed: PlatoPage) {
    // A page can still move by itself under "Can't reach Plato"; only the app's own try counts there.
    if phase == .lost || phase == .trying && check != nil { return }
    showCantReach(still: phase == .trying)
  }

  func pageAsksForCheck(_ page: PlatoPage) { checkQuietly() }

  /// D50: as switching back, since there is no page to see or touch until it is loaded again.
  func pageLostItsContent(_ lost: PlatoPage) {
    switch phase {
    case .open, .returning:
      check?.cancel()
      reportedMeanwhile = false
      block(true)
      comeBack()
    case .trying: if check == nil { lost.resume() }  // else the check decides
    case .opening, .lost: break
    }
  }

  func page(_ source: PlatoPage, opensNewTab url: URL) {
    guard SourcesSheet.opens(url) else { return source.open(url) }
    guard source === page, sheet == nil, phase == .open else { return }
    let sheet = SourcesSheet(home: home, url: url)
    sheet.page.delegate = self
    self.sheet = sheet
    sheet.look = look
    present(sheet, animated: true)
    checkQuietly()  // the sheet's web view starts now, which can take longer than Plato gets (D43)
    // The sheet is empty until its first page begins to draw: the pill says why (D52).
    var pillAfter = Reach.sheetPillAfter
    #if DEBUG
      pillAfter = SheetPill.after ?? pillAfter
    #endif
    pillTimer?.invalidate()
    pillTimer = Timer.scheduledTimer(withTimeInterval: pillAfter, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.phase == .open, !self.inBackground, let sheet = self.sheet else { return }
        sheet.showPill()
        Trace.add("pill")
      }
    }
  }
}
