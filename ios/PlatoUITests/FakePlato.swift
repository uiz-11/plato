import Foundation
import Network

/// A Plato for the tests (v1.6 D53): a small HTTP server on 127.0.0.1, inside the test process. Each answer can be
/// late, missing or any status, the server can refuse connections, and every request is kept with its time.
final class FakePlato: @unchecked Sendable {
  struct Answer {
    var status = 200
    var type = "text/html; charset=utf-8"
    var headers: [String: String] = [:]
    var body = ""
    var after: TimeInterval = 0
    /// The request is taken and never answered.
    var never = false
    /// Only so many bytes of the body are sent, and then the connection is held, or cut when [cut] is set.
    var part: Int?
    var cut = false
    var cutAfter: TimeInterval = 0.5
    /// With [part] and a held connection: the same bytes of the body are sent again after each such time, as the signs
    /// of life of an event stream. The body must be long enough for them all.
    var again: TimeInterval?

    /// A page of Plato's, with the header Next sends for them, or a page loaded again could come from a cache. With
    /// [language] it carries `lang` and `data-language` as Plato's root layout does (v2.1 D55); [langOnly] gives it a
    /// `lang` alone, as a page in front of Plato that is not Plato's can have.
    static func page(_ title: String, _ body: String = "", language: String? = nil, langOnly: String? = nil) -> Answer {
      var html = ""
      if let language { html += " lang=\"\(language == "zh" ? "zh-Hans" : language)\" data-language=\"\(language)\"" }
      if let langOnly { html += " lang=\"\(langOnly)\"" }
      return Answer(
        headers: ["Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate"],
        body: """
          <!doctype html><html\(html)><head><meta charset="utf-8"><title>\(title)</title>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>body{margin:0;font:17px -apple-system;color-scheme:light dark;background:Canvas}
          header{position:sticky;top:0;height:60px;border-bottom:1px solid #ccc;background:Canvas}
          main{padding:16px}a,button{display:block;padding:12px 0}</style></head>
          <body><header>Plato</header><main><h1>\(title)</h1>\(body)</main></body></html>
          """)
    }
    static func status(_ status: Int) -> Answer {
      var answer = page("Answer \(status)")
      answer.status = status
      return answer
    }
    static let silent = Answer(never: true)
  }

  struct Request {
    let method: String
    let path: String
    let headers: [String: String]
    let at: Date
    /// When the app closed the connection before the answer was sent.
    var cutOff: Date?
    /// When the fake began to send its answer.
    var sent: Date?
  }

  private let queue = DispatchQueue(label: "fake-plato")
  private var listener: NWListener?
  private var connections: [Int: NWConnection] = [:]
  private var serial = 0
  private var log: [Request] = []
  private var rules: [String: (Int) -> Answer] = [:]
  private var everything: ((Request) -> Answer?)?
  private(set) var port: UInt16 = 0
  /// v2.1 D57: a real Plato that gets every request no rule answers, and whose answer goes back as it is.
  var forward: URL? {
    get { queue.sync { forwardTo } }
    set { queue.sync { forwardTo = newValue } }
  }
  private var forwardTo: URL?
  private lazy var session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.timeoutIntervalForRequest = 120
    return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
  }()

  var url: String { "http://127.0.0.1:\(port)/" }
  var requests: [Request] { queue.sync { log } }
  func requests(to path: String) -> [Request] { requests.filter { $0.path == path } }
  /// When the first answer for [path] was sent, for a rule: rules run on the fake's own queue.
  func sentInside(_ path: String) -> Date? { log.first { $0.path == path }?.sent }

  /// The answer for [path]: the same each time, or by how many requests for it came before.
  func on(_ path: String, _ answer: Answer) { on(path) { _ in answer } }
  func on(_ path: String, _ answer: @escaping (Int) -> Answer) { queue.sync { rules[path] = answer } }

  /// No rules: with [forward], every request goes to the real Plato.
  func forgetRules() { queue.sync { rules = [:] } }

  /// What goes before every rule, the check's file included: nil leaves the request to them.
  func first(_ answer: ((Request) -> Answer?)?) { queue.sync { everything = answer } }

  /// Gives [answer] to everything for [seconds] from the next request, and then what it gave before.
  func awayAtFirst(for seconds: TimeInterval, _ answer: Answer) {
    var since: Date?
    first { request in
      if since == nil { since = request.at }
      return request.at.timeIntervalSince(since!) < seconds ? answer : nil
    }
  }

  /// Takes connections, on the port it had before when there is one.
  func start() throws {
    let parameters = NWParameters.tcp
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
    let listener = try NWListener(using: parameters)
    let ready = DispatchSemaphore(value: 0)
    listener.stateUpdateHandler = { state in
      if case .ready = state { ready.signal() }
    }
    listener.newConnectionHandler = { [weak self] in self?.take($0) }
    listener.start(queue: queue)
    guard ready.wait(timeout: .now() + 5) == .success, let port = listener.port?.rawValue else {
      throw CocoaError(.fileReadUnknown)
    }
    self.port = port
    queue.sync { self.listener = listener }
  }

  /// Refuses connections from now on, and drops those under way.
  func stop() {
    let stopped = DispatchSemaphore(value: 0)
    queue.sync {
      guard let listener else {
        stopped.signal()
        return
      }
      listener.stateUpdateHandler = { state in
        if case .cancelled = state { stopped.signal() }
      }
      listener.cancel()
      self.listener = nil
      connections.values.forEach { $0.forceCancel() }
      connections = [:]
    }
    _ = stopped.wait(timeout: .now() + 5)
  }

  private func take(_ connection: NWConnection) {
    serial += 1
    let id = serial
    connections[id] = connection
    connection.start(queue: queue)
    read(connection, id, Data())
  }

  private func read(_ connection: NWConnection, _ id: Int, _ before: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, error in
      guard let self else { return }
      let all = before + (data ?? Data())
      if let end = all.range(of: Data("\r\n\r\n".utf8)) {
        answer(connection, id, String(decoding: all[..<end.lowerBound], as: UTF8.self), Data(all[end.upperBound...]))
      } else if done || error != nil {
        connection.cancel()
        connections[id] = nil
      } else {
        read(connection, id, all)
      }
    }
  }

  private func answer(_ connection: NWConnection, _ id: Int, _ head: String, _ start: Data) {
    let lines = head.components(separatedBy: "\r\n")
    let parts = lines[0].split(separator: " ").map(String.init)
    guard parts.count >= 2 else { return connection.cancel() }
    var headers: [String: String] = [:]
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":") else { continue }
      headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }
    let request = Request(method: parts[0], path: parts[1], headers: headers, at: Date())
    let before = log.filter { $0.path == request.path }.count
    let index = log.count
    log.append(request)
    var answer = everything?(request) ?? rules[request.path]?(before)
    // An event stream never ends, and the forwarding waits for the whole answer: it would hold one of the session's
    // few connections. These tests need no events, so the stream is held open here, as one with none yet.
    if answer == nil, forwardTo != nil, headers["accept"]?.contains("text/event-stream") == true { answer = .silent }
    if answer == nil, let forwardTo {
      let length = Int(headers["content-length"] ?? "") ?? 0
      return readBody(connection, start, length) { [weak self] body in
        self?.pass(request, body, to: forwardTo, connection, id, index)
      }
    }
    if answer == nil { answer = request.path == "/favicon.ico" ? Answer(type: "image/x-icon", body: "icon") : .status(404) }
    guard let answer else { return }

    var sent = false
    // Nothing more is expected from the app: an end here, before the answer, is a request cut off.
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] _, _, done, error in
      guard let self, done || error != nil, !sent else { return }
      log[index].cutOff = Date()
      connections[id] = nil
      connection.cancel()
    }
    guard !answer.never else { return }
    queue.asyncAfter(deadline: .now() + answer.after) { [weak self] in
      guard let self, connections[id] != nil else { return }
      sent = true
      log[index].sent = Date()
      let body = Data(answer.body.utf8)
      var head = "HTTP/1.1 \(answer.status) Fake\r\nContent-Type: \(answer.type)\r\nContent-Length: \(body.count)\r\n"
      for (name, value) in answer.headers { head += "\(name): \(value)\r\n" }
      head += "Connection: close\r\n\r\n"
      if let part = answer.part {
        sent = answer.cut
        return connection.send(
          content: Data(head.utf8) + body.prefix(part),
          completion: .contentProcessed { [weak self] _ in
            if !answer.cut, let every = answer.again {
              self?.repeatPart(body.prefix(part), every, connection, id)
            }
            guard answer.cut else { return }
            self?.queue.asyncAfter(deadline: .now() + answer.cutAfter) {
              connection.forceCancel()
              self?.connections[id] = nil
            }
          })
      }
      connection.send(
        content: Data(head.utf8) + body, isComplete: true,
        completion: .contentProcessed { [weak self] _ in
          connection.cancel()
          self?.connections[id] = nil
        })
    }
  }

  private func repeatPart(_ part: Data, _ every: TimeInterval, _ connection: NWConnection, _ id: Int) {
    queue.asyncAfter(deadline: .now() + every) { [weak self] in
      guard let self, connections[id] != nil else { return }
      connection.send(
        content: part,
        completion: .contentProcessed { [weak self] error in
          if error == nil { self?.repeatPart(part, every, connection, id) }
        })
    }
  }

  // MARK: Forwarding (v2.1 D57)

  private func readBody(_ connection: NWConnection, _ data: Data, _ length: Int, then: @escaping (Data) -> Void) {
    if data.count >= length { return then(data.prefix(length)) }
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] more, _, done, error in
      guard let more, !done || !more.isEmpty, error == nil else { return connection.cancel() }
      self?.readBody(connection, data + more, length, then: then)
    }
  }

  private func pass(
    _ request: Request, _ body: Data, to plato: URL, _ connection: NWConnection, _ id: Int, _ index: Int
  ) {
    var outgoing = URLRequest(url: URL(string: request.path, relativeTo: plato)!.absoluteURL)
    outgoing.httpMethod = request.method
    for (name, value) in request.headers where !["host", "connection", "content-length", "accept-encoding"].contains(name) {
      // Plato's actions refuse a request whose origin is not its own host, as the fake's would be.
      let own = "127.0.0.1:\(port)", real = "\(plato.host() ?? ""):\(plato.port ?? 80)"
      let value = ["origin", "referer"].contains(name) ? value.replacingOccurrences(of: own, with: real) : value
      outgoing.setValue(value, forHTTPHeaderField: name)
    }
    if !body.isEmpty { outgoing.httpBody = body }
    session.dataTask(with: outgoing) { [weak self] data, response, _ in
      guard let self else { return }
      queue.async {
        guard self.connections[id] != nil else { return }
        self.log[index].sent = Date()
        guard let response = response as? HTTPURLResponse else { return connection.forceCancel() }
        let data = data ?? Data()
        var head = "HTTP/1.1 \(response.statusCode) Forwarded\r\nContent-Length: \(data.count)\r\n"
        let skipped: Set = [
          "content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive", "set-cookie",
        ]
        if response.value(forHTTPHeaderField: "Content-Type") == nil { head += "Content-Type: text/plain\r\n" }
        for case let (name as String, value as String) in response.allHeaderFields
        where !skipped.contains(name.lowercased()) {
          // Plato's redirects name its own address: the app must come back to the fake.
          let base = plato.absoluteString.hasSuffix("/") ? plato.absoluteString : plato.absoluteString + "/"
          let value = name.lowercased() == "location" ? value.replacingOccurrences(of: base, with: self.url) : value
          head += "\(name): \(value)\r\n"
        }
        // allHeaderFields joins several cookies with commas, which cannot be split back safely.
        if let url = response.url {
          for cookie in HTTPCookie.cookies(withResponseHeaderFields: response.allHeaderFields as? [String: String] ?? [:], for: url) {
            // Without its age the cookie would go when the app ends, and Plato would ask for the passcode again.
            let age = cookie.expiresDate.map { "; Max-Age=\(Int($0.timeIntervalSinceNow))" } ?? ""
            head += "Set-Cookie: \(cookie.name)=\(cookie.value); Path=\(cookie.path)\(age)\(cookie.isHTTPOnly ? "; HttpOnly" : "")\r\n"
          }
        }
        head += "Connection: close\r\n\r\n"
        connection.send(
          content: Data(head.utf8) + data, isComplete: true,
          completion: .contentProcessed { [weak self] _ in
            connection.cancel()
            self?.connections[id] = nil
          })
      }
    }.resume()
  }
}

/// The app follows Plato's redirects itself, as it would without the fake in between.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}
