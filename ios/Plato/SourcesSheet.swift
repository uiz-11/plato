import UIKit
import WebKit

/// The sheet with a course's sources, at the one tapped in a lesson (v1.6 D52).
final class SourcesSheet: UINavigationController {
  let page: PlatoPage

  /// Whether a new tab's address is a course's sources.
  static func opens(_ url: URL) -> Bool {
    let parts = url.pathComponents
    return parts.count == 4 && parts[1] == "courses" && parts[3] == "sources"
  }

  init(home: URL, url: URL) {
    page = PlatoPage(
      home: home,
      scripts: [
        WKUserScript(source: PageScript.onlySources, injectionTime: .atDocumentStart, forMainFrameOnly: true)
      ])
    page.web.accessibilityIdentifier = "sources"
    // Until the page draws, the sheet's own colour shows through and not the web view's, which is lighter in the dark.
    page.web.isOpaque = false
    page.web.backgroundColor = .clear
    page.web.scrollView.backgroundColor = .clear
    let content = UIViewController()
    content.title = "Sources"
    content.view.addSubview(page)
    page.translatesAutoresizingMaskIntoConstraints = false
    // Up to the top of the sheet: the rows go under the bar.
    NSLayoutConstraint.activate([
      page.topAnchor.constraint(equalTo: content.view.topAnchor),
      page.bottomAnchor.constraint(equalTo: content.view.bottomAnchor),
      page.leadingAnchor.constraint(equalTo: content.view.leadingAnchor),
      page.trailingAnchor.constraint(equalTo: content.view.trailingAnchor),
    ])
    content.setContentScrollView(page.web.scrollView)
    super.init(nibName: nil, bundle: nil)
    viewControllers = [content]
    content.navigationItem.rightBarButtonItem = UIBarButtonItem(
      title: "Done", primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
    modalPresentationStyle = .pageSheet
    page.open(url)
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  /// D45, for the whole sheet: its bar and swiping it down too. VoiceOver still reads the pill.
  func block(_ on: Bool) {
    page.block(on)
    view.isUserInteractionEnabled = !on
    navigationBar.accessibilityElementsHidden = on
    isModalInPresentation = on
  }

  /// Plato's light or dark look for what the app draws here: the bar, the empty sheet and the pill, but not the page,
  /// which has its own (D52).
  var look = UIUserInterfaceStyle.unspecified {
    didSet {
      navigationBar.overrideUserInterfaceStyle = look
      viewControllers.first?.view.backgroundColor =
        UIColor(named: "Page")?.resolvedColor(with: UITraitCollection(userInterfaceStyle: look))
      page.look = look
    }
  }

  func showPill() { page.showPill(under: page.safeAreaInsets.top) }
}
