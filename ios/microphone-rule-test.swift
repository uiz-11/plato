import Foundation

/// v3.1 D63, each condition by itself: `ios/test.sh` runs it on the Mac before the Simulator's tests.
@main
struct MicrophoneRuleTest {
  static func main() {
    var failed = 0
    func expect(
      _ name: String, _ granted: Bool, alone: Bool = true, main: Bool = true, scheme: String = "https",
      host: String = "plato.example", port: Int = 0, home: String = "https://plato.example/"
    ) {
      let got = MicrophoneRule.grants(
        microphoneAlone: alone, mainFrame: main, scheme: scheme, host: host, port: port, home: URL(string: home)!)
      if got != granted {
        print("microphone rule: \(name): got \(got), want \(granted)")
        failed += 1
      }
    }
    expect("Plato's own page", true)
    expect("Plato's own page, the port written out", true, port: 443)
    expect("a test address with a port", true, scheme: "http", host: "127.0.0.1", port: 50000, home: "http://127.0.0.1:50000/")
    expect("the camera, alone or with it", false, alone: false)
    expect("a frame", false, main: false)
    expect("another scheme", false, scheme: "http", port: 443)
    expect("another host", false, host: "other.example")
    expect("another port", false, port: 8443)
    if failed > 0 { exit(1) }
    print("microphone rule: 8 cases pass")
  }
}
