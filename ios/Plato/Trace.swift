import UIKit

/// v1.6 D53: what the app did and when, for the tests, which cannot look at an app in the background. Only a Debug
/// build started with `PLATO_TEST_URL` keeps it, as the value of a hidden element; anywhere else this does nothing.
@MainActor
enum Trace {
  #if DEBUG
    private static let on = ProcessInfo.processInfo.environment["PLATO_TEST_URL"] != nil
    private static var events: [[String: String]] = []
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

  static func show(in view: UIView) {
    #if DEBUG
      guard on else { return }
      element.isAccessibilityElement = true
      element.accessibilityIdentifier = "trace"
      element.isUserInteractionEnabled = false
      view.addSubview(element)
    #endif
  }
}
