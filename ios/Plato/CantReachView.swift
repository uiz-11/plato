import UIKit

/// Wireframes A2–A4: "Can't reach Plato", drawn by the app (v1.6 D48).
final class CantReachView: UIScrollView {
  enum Look { case ready, trying, still }

  var onTryAgain: () -> Void = {}
  private let title = UILabel()
  private let button = UIButton(configuration: .filled())
  private let still = UILabel()

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = UIColor(named: "Page")
    accessibilityIdentifier = "cant-reach"
    alwaysBounceVertical = false
    // By itself a scroll view keeps clear of the safe area only when it scrolls, and this one mostly does not: the
    // column would sit as far above the middle as the status bar is tall.
    contentInsetAdjustmentBehavior = .always

    Self.style(title, size: 20, weight: .bold, color: "Ink")
    title.text = "Can't reach Plato"
    title.accessibilityTraits = .header
    let text = UILabel()
    Self.style(text, size: 14, weight: .regular, color: "Muted")
    // 14 pt text on 21 pt lines, as the wireframes draw it.
    let lines = NSMutableParagraphStyle()
    lines.lineSpacing = UIFontMetrics.default.scaledValue(for: 21 - UIFont.systemFont(ofSize: 14).lineHeight)
    text.attributedText = NSAttributedString(
      string:
        "Plato runs on your computer. Check that it's on and awake, and that this phone is on your private network.",
      attributes: [.paragraphStyle: lines])
    Self.style(still, size: 13, weight: .regular, color: "Ink")
    still.text = "Still can't reach Plato."
    still.textAlignment = .center

    button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    button.addAction(UIAction { [weak self] _ in self?.onTryAgain() }, for: .touchUpInside)

    let column = UIStackView(arrangedSubviews: [title, text, button, still])
    column.axis = .vertical
    column.spacing = 8
    column.setCustomSpacing(24, after: text)
    column.setCustomSpacing(16, after: button)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.leadingAnchor.constraint(equalTo: frameLayoutGuide.leadingAnchor, constant: 24),
      column.trailingAnchor.constraint(equalTo: frameLayoutGuide.trailingAnchor, constant: -24),
      column.topAnchor.constraint(greaterThanOrEqualTo: contentLayoutGuide.topAnchor, constant: 24),
      column.bottomAnchor.constraint(lessThanOrEqualTo: contentLayoutGuide.bottomAnchor, constant: -24),
      column.centerYAnchor.constraint(equalTo: contentLayoutGuide.centerYAnchor),
      contentLayoutGuide.widthAnchor.constraint(equalTo: frameLayoutGuide.widthAnchor),
      contentLayoutGuide.heightAnchor.constraint(greaterThanOrEqualTo: safeAreaLayoutGuide.heightAnchor),
    ])
    show(.ready)
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  func show(_ look: Look) {
    var configuration = UIButton.Configuration.filled()
    configuration.title = look == .trying ? "Trying…" : "Try again"
    configuration.showsActivityIndicator = look == .trying
    configuration.imagePadding = 8
    configuration.baseBackgroundColor = UIColor(named: "Button")
    configuration.baseForegroundColor = UIColor(named: "ButtonText")
    configuration.background.cornerRadius = 10
    configuration.cornerStyle = .fixed
    configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
      var attributes = attributes
      attributes.font = Self.font(size: 14, weight: .semibold)
      return attributes
    }
    button.configuration = configuration
    // Not `isEnabled`: the wireframes keep the button's look while it takes no taps.
    button.isUserInteractionEnabled = look != .trying
    button.accessibilityTraits = look == .trying ? [.button, .notEnabled] : .button
    still.alpha = look == .still ? 1 : 0  // its room is kept, so the column does not jump
    still.isAccessibilityElement = look == .still
  }

  func focusTitle() { UIAccessibility.post(notification: .screenChanged, argument: title) }

  static func font(size: CGFloat, weight: UIFont.Weight) -> UIFont {
    UIFontMetrics.default.scaledFont(for: .systemFont(ofSize: size, weight: weight))
  }

  private static func style(_ label: UILabel, size: CGFloat, weight: UIFont.Weight, color: String) {
    label.font = font(size: size, weight: weight)
    label.adjustsFontForContentSizeCategory = true
    label.textColor = UIColor(named: color)
    label.numberOfLines = 0
  }
}

/// Wireframes A5: the pill "Checking connection…".
final class PillView: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    let label = UILabel()
    label.text = "Checking connection…"
    label.font = CantReachView.font(size: 12, weight: .regular)
    label.adjustsFontForContentSizeCategory = true
    label.textColor = UIColor(named: "ButtonText")
    label.translatesAutoresizingMaskIntoConstraints = false
    backgroundColor = UIColor(named: "Button")
    accessibilityIdentifier = "pill"
    addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
      label.topAnchor.constraint(equalTo: topAnchor, constant: 6),
      label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6),
    ])
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  override func layoutSubviews() {
    super.layoutSubviews()
    layer.cornerRadius = bounds.height / 2
  }
}
