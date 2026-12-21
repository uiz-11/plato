import UIKit
import WebKit

#if DEBUG
  import notify
#endif

#if DEBUG
  /// v1.6 D53: makes the web view's start late, for the tests: `PLATO_TEST_LATE_START` holds the seconds for each load
  /// made before its first request, as "9" or "40,9".
  @MainActor
  enum LateStart {
    private static var seconds = (ProcessInfo.processInfo.environment["PLATO_TEST_LATE_START"] ?? "")
      .split(separator: ",").compactMap { TimeInterval($0) }
    static func next() -> TimeInterval? { seconds.isEmpty ? nil : seconds.removeFirst() }
  }

  /// v1.6 D53: makes a page begin to draw late, for the tests: `PLATO_TEST_LATE_DRAW` holds the seconds the app waits
  /// after each answer of Plato's before it lets the page in, as "9" or "0,60".
  @MainActor
  enum LateDraw {
    private static var seconds = (ProcessInfo.processInfo.environment["PLATO_TEST_LATE_DRAW"] ?? "")
      .split(separator: ",").compactMap { TimeInterval($0) }
    static func next() -> TimeInterval? { seconds.isEmpty ? nil : seconds.removeFirst() }
  }

  /// v1.6 D53: `PLATO_TEST_RETRY_AT_CLICK` puts the retry that waits at the moment the page asks for another one, which
  /// no test can hit by itself: `before` the app hears of the click, `after` it has let it pass, or `beforeLost`, where
  /// Plato's time is up too before the web view has asked about the retry.
  enum RetryAtClick: String {
    case before, after, beforeLost
    static let order = ProcessInfo.processInfo.environment["PLATO_TEST_RETRY_AT_CLICK"].flatMap(Self.init)
  }

  /// v2.1 D54: `PLATO_TEST_FORGET_LANGUAGE=1` removes the language kept from an earlier launch, so a test starts from a
  /// phone that never showed a Plato page.
  enum ForgetLanguage {
    static func run() {
      guard ProcessInfo.processInfo.environment["PLATO_TEST_FORGET_LANGUAGE"] == "1" else { return }
      UserDefaults.standard.removeObject(forKey: Words.key)
    }
  }

  /// v1.6 D53: `PLATO_TEST_LOOK`, `dark` or `light`, gives the app's window that look, whatever the Simulator has. The
  /// notifications `PLATO_TEST_LOOK.dark` and `PLATO_TEST_LOOK.light` change it while the app runs, as the phone can.
  @MainActor
  enum Look {
    static func give(to window: UIWindow) {
      guard let first = ProcessInfo.processInfo.environment["PLATO_TEST_LOOK"] else { return }
      let looks: [String: UIUserInterfaceStyle] = ["dark": .dark, "light": .light]
      window.overrideUserInterfaceStyle = looks[first] ?? .unspecified
      for (name, look) in looks {
        var token: Int32 = 0
        notify_register_dispatch("PLATO_TEST_LOOK.\(name)", &token, .main) { [weak window] _ in
          MainActor.assumeIsolated { window?.overrideUserInterfaceStyle = look }
        }
      }
    }
  }
#endif

/// v1.6 D53: what the app did and when, for the tests, which cannot look at an app in the background. Only a Debug
/// build started with `PLATO_TEST_ADDRESS` keeps it, as the value of a hidden element; anywhere else this does nothing.
@MainActor
enum Trace {
  #if DEBUG
    private static let on = ProcessInfo.processInfo.environment["PLATO_TEST_ADDRESS"] != nil
    private static var events: [[String: String]] = []
    private static var window: UIWindow?
    private static let element = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
  #endif

  static func add(_ event: String, _ details: [String: String] = [:]) {
    #if DEBUG
      guard on else { return }
      events.append(details.merging(["event": event, "at": String(Date().timeIntervalSince1970)]) { $1 })
      let json = try? JSONSerialization.data(withJSONObject: events)
      element.accessibilityValue = json.flatMap { String(data: $0, encoding: .utf8) }
    #endif
  }

  /// The page that begins to draw, and the process that holds it, which a test can end as iOS does.
  static func addShown(_ page: URL?, by web: WKWebView) {
    #if DEBUG
      let process = web.value(forKey: "_webProcessIdentifier") as? NSNumber
      add("shown", ["path": page?.path() ?? "", "process": process?.stringValue ?? ""])
    #endif
  }

  /// What [page]'s web view takes from the learner now, read from the views themselves: touches, VoiceOver, typing; and
  /// whether the pill is on it.
  static func addState(of page: PlatoPage, _ event: String) {
    #if DEBUG
      let web = page.web
      func typing(_ view: UIView) -> Bool { view.isFirstResponder || view.subviews.contains(where: typing) }
      add(
        event,
        [
          "touch": String(web.isUserInteractionEnabled), "hidden": String(web.accessibilityElementsHidden),
          "typing": String(typing(web)), "pill": String(page.hasPill),
        ])
    #endif
  }

  /// In a window of its own, as a sheet hides what is under it from the tests.
  static func show(in scene: UIWindowScene) {
    #if DEBUG
      guard on else { return }
      element.isAccessibilityElement = true
      element.accessibilityIdentifier = "plato-test-trace"
      let window = UIWindow(windowScene: scene)
      window.frame = element.frame
      window.windowLevel = .alert
      window.isUserInteractionEnabled = false
      window.addSubview(element)
      window.isHidden = false
      self.window = window
    #endif
  }
}
