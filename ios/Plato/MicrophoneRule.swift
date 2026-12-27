import Foundation

/// v3.1 D63: who gets the microphone. Foundation only, so `ios/microphone-rule-test.swift` runs it on the Mac.
enum MicrophoneRule {
  /// [scheme], [host] and [port] are those of the origin that asks; a port of 0 is the scheme's own.
  static func grants(microphoneAlone: Bool, mainFrame: Bool, scheme: String, host: String, port: Int, home: URL) -> Bool {
    var origin = URLComponents()
    origin.scheme = scheme
    origin.host = host
    if port != 0 { origin.port = port }
    guard microphoneAlone, mainFrame, let url = origin.url else { return false }
    return url.isSameOrigin(as: home)
  }
}
