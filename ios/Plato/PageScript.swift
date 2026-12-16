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

  /// D52, in the sheet: only the sources show, and the page moves to the one tapped once its row is drawn, as the
  /// row comes after the page has looked for its `#`. Without `EventSource`, Plato opens no event stream, so a build's
  /// notice waits for a page of the main web view and is not taken as seen here.
  static let onlySources = """
    (() => {
      window.EventSource = undefined
      const style = document.createElement("style")
      const hidden = ["phone-header", "phone-tabs", "build-line", "course-header", "course-tabs",
        "connection-notice"].map((slot) => `[data-slot="${slot}"]`)
      hidden.push('a[href="#main"]')
      style.textContent = hidden.join() + "{display:none!important} main{padding-bottom:0!important}"
      document.documentElement.append(style)

      const id = decodeURIComponent(location.hash.slice(1))
      if (!id) return
      const end = Date.now() + 10000
      let moved = false
      const timer = setInterval(() => {
        if (Date.now() > end) return clearInterval(timer)
        const row = document.getElementById(id)
        // A row still hidden can be the target already, and stops being it when it is moved into the page.
        if (!row || row.getBoundingClientRect().height === 0) return
        if (moved && row.matches(":target")) {
          if (document.readyState === "complete") clearInterval(timer)
          return
        }
        moved = true
        location.replace(location.hash)
      }, 50)
    })()
    """
}
