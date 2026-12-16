import Foundation

/// The numbers of wireframes A and v1.6 D42–D44.
enum Reach {
  /// The check and a page's response each get this long, tries included.
  static let timeout: TimeInterval = 6
  /// A load the app starts, until the page begins to draw.
  static let loadLimit: TimeInterval = 8
  /// The web view's own start, before its first request of all (D43). Nothing has been asked of Plato by then, so this
  /// is no sign that it is away: it only ends a wait for a web view that never starts.
  static let startLimit: TimeInterval = 30
  static let retryAfter: TimeInterval = 0.5
  static let pillAfter: TimeInterval = 1
  /// The answers that what sits in front of Plato gives while Plato is down.
  static func isDown(_ status: Int) -> Bool { (502...504).contains(status) }
}

/// One check that Plato answers (D42): a small file that needs no passcode, on a new connection, past every cache.
@MainActor
final class Check: NSObject, URLSessionTaskDelegate {
  private let url: URL
  private let done: (Bool) -> Void
  private var session: URLSession?
  private var deadline: Timer?
  private var retry: Timer?

  init(home: URL, done: @escaping (Bool) -> Void) {
    url = home.appending(path: "favicon.ico")
    self.done = done
    super.init()
    deadline = Timer.scheduledTimer(withTimeInterval: Reach.timeout, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.finish(false) }
    }
    ask()
  }

  func cancel() {
    deadline?.invalidate()
    retry?.invalidate()
    session?.invalidateAndCancel()
    session = nil
  }

  private func ask() {
    session?.invalidateAndCancel()
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpShouldSetCookies = false
    configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
    self.session = session
    session.dataTask(with: url) { [weak self, weak session] _, response, _ in
      MainActor.assumeIsolated {
        guard let self, let session, self.session === session else { return }  // cancelled, or an older try
        if let status = (response as? HTTPURLResponse)?.statusCode, !Reach.isDown(status) {
          self.finish(true)
        } else {
          self.retry = Timer.scheduledTimer(withTimeInterval: Reach.retryAfter, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.ask() }
          }
        }
      }
    }.resume()
  }

  private func finish(_ answered: Bool) {
    cancel()
    done(answered)
  }

  /// A redirect is an answer: it is not followed.
  nonisolated func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
