import Foundation

/// Where Plato is (v1.6 D41): the private-network name the build put in, over HTTPS.
enum PlatoAddress {
  static var home: URL {
    #if DEBUG
      if let test = ProcessInfo.processInfo.environment["PLATO_TEST_ADDRESS"], let url = URL(string: test) {
        return url
      }
    #endif
    // The build fails without a host name in this file (copy-host.sh), so a missing one is a broken app.
    guard let file = Bundle.main.url(forResource: "plato-host", withExtension: "txt"),
      let host = try? String(contentsOf: file, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
      let url = URL(string: "https://\(host)/")
    else { fatalError("plato-host.txt is missing from the app") }
    return url
  }
}

extension URL {
  /// Whether this address is Plato's own: the same scheme, host and port (D49).
  func isSameOrigin(as other: URL) -> Bool {
    func port(_ url: URL) -> Int? { url.port ?? ["http": 80, "https": 443][url.scheme?.lowercased() ?? ""] }
    return scheme?.lowercased() == other.scheme?.lowercased() && host()?.lowercased() == other.host()?.lowercased()
      && port(self) == port(other)
  }
}
