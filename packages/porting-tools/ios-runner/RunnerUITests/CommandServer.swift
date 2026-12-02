import Foundation
import Network

struct Failure: Error, CustomStringConvertible { let description: String }

/// One HTTP request with a JSON body. Only what the runner's own client sends is understood.
struct Request {
  let path: String
  let token: String
  let body: [String: Any]

  /// nil until the whole request (headers and Content-Length body) has arrived.
  init?(_ data: Data) {
    guard let end = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
    let lines = String(decoding: data[data.startIndex..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
    let parts = lines.first?.split(separator: " ") ?? []
    guard parts.count >= 2 else { return nil }
    var length = 0, token = ""
    for line in lines.dropFirst() {
      let pair = line.split(separator: ":", maxSplits: 1)
      guard pair.count == 2 else { continue }
      let value = pair[1].trimmingCharacters(in: .whitespaces)
      switch pair[0].lowercased() {
      case "content-length": length = Int(value) ?? 0
      case "x-runner-token": token = value
      default: break
      }
    }
    guard data.distance(from: end.upperBound, to: data.endIndex) >= length else { return nil }
    path = String(parts[1])
    self.token = token
    let bytes = data[end.upperBound..<data.index(end.upperBound, offsetBy: length)]
    body = (length > 0 ? (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any] : nil) ?? [:]
  }
}

/// Serves commands on the Mac's loopback interface only (a Simulator shares the Mac's network).
/// Every request must carry the token the Mac-side client passed in when it started the runner.
final class CommandServer {
  private let listener: NWListener
  private let token: String
  private let queue = DispatchQueue(label: "runner.net")
  private let handle: (Request) -> [String: Any]

  init(port: UInt16, token: String, handle: @escaping (Request) -> [String: Any]) throws {
    guard let port = NWEndpoint.Port(rawValue: port), !token.isEmpty else { throw Failure(description: "port and token required") }
    let parameters = NWParameters.tcp
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: port)
    listener = try NWListener(using: parameters)
    self.token = token
    self.handle = handle
  }

  func start() {
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return }
      connection.start(queue: self.queue)
      self.receive(connection, buffer: Data())
    }
    listener.start(queue: queue)
  }

  private func receive(_ connection: NWConnection, buffer: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, complete, error in
      guard let self else { return }
      var buffer = buffer
      if let data { buffer.append(data) }
      if let request = Request(buffer) {
        guard request.token == self.token else { return self.send(connection, ["ok": false, "error": "unauthorised"]) }
        // XCUI calls belong on the main thread, which the test keeps spinning.
        DispatchQueue.main.async { self.send(connection, self.handle(request)) }
      } else if complete || error != nil || buffer.count > 8 << 20 {
        connection.cancel()
      } else {
        self.receive(connection, buffer: buffer)
      }
    }
  }

  private func send(_ connection: NWConnection, _ body: [String: Any]) {
    let json = (try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])) ?? Data("{}".utf8)
    var out = Data("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(json.count)\r\nConnection: close\r\n\r\n".utf8)
    out.append(json)
    connection.send(content: out, completion: .contentProcessed { _ in connection.cancel() })
  }
}
