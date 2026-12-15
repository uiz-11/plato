import UIKit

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

  /// What [web] takes from the learner now, read from the views themselves: touches, VoiceOver, typing.
  static func addState(of web: UIView, _ event: String) {
    #if DEBUG
      func typing(_ view: UIView) -> Bool { view.isFirstResponder || view.subviews.contains(where: typing) }
      add(
        event,
        [
          "touch": String(web.isUserInteractionEnabled), "hidden": String(web.accessibilityElementsHidden),
          "typing": String(typing(web)),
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
