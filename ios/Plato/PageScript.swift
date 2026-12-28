/// What the app runs in Plato's pages.
enum PageScript {
  static let handler = "plato"

  /// v1.6 D44: the web view does not report a page's `fetch`, so this tells the app when one to Plato fails, gets
  /// a 502, 503 or 504, or has had no response for 3 s, and again every 3 s while it still has none.
  static let watchFetch = """
    (() => {
      const fetch = window.fetch
      const tell = (what) => window.webkit.messageHandlers.\(handler).postMessage(what)
      const toPlato = (input) => {
        try {
          const url = input instanceof Request ? input.url : String(input)
          return new URL(url, document.baseURI).origin === location.origin
        } catch {
          return false
        }
      }
      window.fetch = function (input, init) {
        const answer = fetch.call(this, input, init)
        if (!toPlato(input)) return answer
        const waiting = setInterval(() => tell("waiting"), 3000)
        answer.then(
          (response) => {
            clearInterval(waiting)
            if (response.status >= 502 && response.status <= 504) tell("failed")
          },
          () => {
            clearInterval(waiting)
            tell("failed")
          }
        )
        return answer
      }
    })()
    """

  /// v2.1 D50: the language of Plato's page, from `data-language` on `<html>` (never `lang`, which a page not Plato's
  /// can carry too), told once when the page is ready and again each time it changes in place, as Settings' Language
  /// select does. Told as it is, or null: the app keeps only `en` and `zh`, and the tests see what it dropped.
  static let language = """
    (() => {
      const html = document.documentElement
      const tell = () => {
        const language = html.dataset.language ?? null
        window.webkit.messageHandlers.\(handler).postMessage({ language })
      }
      tell()
      new MutationObserver(tell).observe(html, { attributes: true, attributeFilter: ["data-language"] })
    })()
    """

  /// v3.1 D61: tells the page that it is in an app that can record. A global: React removes what it does not know from
  /// `<html>`.
  static let platoApp = "window.platoApp = { voice: true }"

  /// v3.1 D120: the keyboard is about to cover [covered] points of the web view, and crosses [below] more under it; its
  /// animation takes [milliseconds] and it began to move [at] this time. The page moves itself.
  static func keyboardMoves(covered: Double, below: Double, milliseconds: Double, at: Double) -> String {
    "window.platoKeyboard?.(\(covered), \(below), \(milliseconds), \(at))"
  }

  /// v3.1 D93: the app says only that there was a swipe. What is back, and whether it is free, are the page's.
  static let swipeBack = "window.dispatchEvent(new Event('plato-swipe-back'))"

  /// v3 D100, D103: tells the page how far its message box is from its bottom, in points. In a style sheet of its own,
  /// after the page's: React removes what it does not know from `<html>` when it draws the whole page anew.
  static func boxBottom(_ points: Int) -> String {
    """
    (() => {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(":root { --app-box-bottom: \(points)px }")
      document.adoptedStyleSheets.push(sheet)
    })()
    """
  }

  /// D46: the bottom of the header at the top of the page, in points from the web view's top, or null.
  static let headerBottom = """
    (() => {
      const bottoms = [...document.querySelectorAll("header")]
        .map((header) => header.getBoundingClientRect())
        .filter((box) => box.height > 0 && box.top < 1 && box.bottom > 0)
        .map((box) => box.bottom)
      return bottoms.length ? Math.max(...bottoms) : null
    })()
    """
}
