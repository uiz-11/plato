import UIKit
import UIKit.UIGestureRecognizerSubclass

/// v3.1 D91, D92: a finger from the left edge of the view it is on. It gives up on a finger that starts off more up or
/// down than to the right, or has not moved by the time a long press would be due, so that both are the page's.
final class EdgeSwipe: UIPanGestureRecognizer, UIGestureRecognizerDelegate {
  private static let edge: CGFloat = 16
  private static let moved: CGFloat = 10
  private static let patience: TimeInterval = 0.3

  private let swiped: () -> Void
  private var start = CGPoint.zero
  private var latest = CGPoint.zero
  private var tooStill: DispatchWorkItem?

  init(swiped: @escaping () -> Void) {
    self.swiped = swiped
    super.init(target: nil, action: nil)
    addTarget(self, action: #selector(changed))
    delegate = self
    maximumNumberOfTouches = 1
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesBegan(touches, with: event)
    guard let touch = touches.first, numberOfTouches == 1 else { return }
    start = touch.location(in: view)
    latest = start
    let still = DispatchWorkItem { [weak self] in
      guard let self, state == .possible, hypot(latest.x - start.x, latest.y - start.y) < Self.moved else { return }
      state = .failed
    }
    tooStill = still
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.patience, execute: still)
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    if let touch = touches.first { latest = touch.location(in: view) }
    let right = latest.x - start.x
    let off = abs(latest.y - start.y)
    // A few points are a finger settling, not a direction.
    if state == .possible, hypot(right, off) > 4, off >= right {
      state = .failed
      return
    }
    super.touchesMoved(touches, with: event)
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    if let touch = touches.first { latest = touch.location(in: view) }
    super.touchesEnded(touches, with: event)
  }

  override func reset() {
    super.reset()
    tooStill?.cancel()
  }

  @objc private func changed() {
    guard state == .ended, let view, latest.x - start.x > view.bounds.width / 4 else { return }
    swiped()
  }

  func gestureRecognizer(_ swipe: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    touch.location(in: view).x <= Self.edge
  }

  /// WebKit's long press would take a slow start for its own.
  func gestureRecognizer(_ swipe: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    true
  }
}
