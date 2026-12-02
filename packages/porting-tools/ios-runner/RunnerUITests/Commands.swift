import XCTest

/// What the runner can be asked. Points are shares (0...1) of the app's frame, in the app's orientation,
/// which is how flows store them; rectangles are [x, y, width, height] in points.
final class Commands {
  /// Bumped when a command or reply changes shape; the Mac-side client refuses a different one.
  static let protocolVersion = 2
  private(set) var finished = false
  private var app: XCUIApplication?

  func handle(_ request: Request) -> [String: Any] {
    let started = Date()
    var result: [String: Any]
    do {
      result = try route(request.path, request.body)
      result["ok"] = true
    } catch {
      result = ["ok": false, "error": String(describing: error)]
    }
    result["ms"] = Int(Date().timeIntervalSince(started) * 1000)
    return result
  }

  private func route(_ path: String, _ body: [String: Any]) throws -> [String: Any] {
    switch path {
    case "/health":
      return ["protocol": Commands.protocolVersion, "app": app?.state == .runningForeground]
    case "/app":
      guard let id = body["bundleId"] as? String else { throw Failure(description: "bundleId required") }
      let app = XCUIApplication(bundleIdentifier: id)
      if body["launch"] as? Bool ?? false {
        app.launchArguments = body["arguments"] as? [String] ?? []
        app.launchEnvironment = body["environment"] as? [String: String] ?? [:]
        app.launch()
      } else {
        app.activate()
      }
      self.app = app
      return ["state": state(app.state), "frame": rect(app.frame)]
    case "/look":
      // Some apps refuse the tree (agent-device notes kAXErrorIllegalArgument and main-thread timeouts).
      // Then the list is empty and says why; finding falls back to kept pictures.
      let app = try current()
      let frame = rect(app.frame)
      do {
        return ["frame": frame, "elements": try elements(app)]
      } catch {
        return ["frame": frame, "elements": [], "tree": "unavailable", "treeError": String(describing: error)]
      }
    case "/picture":
      // A grey picture of the screen or of one rectangle of it, at point resolution or shrunk.
      let app = try current()
      var grey = try screen(app)
      if let box = rectangle(body["rect"]) { grey = grey.crop(box) }
      if let side = (body["shortSide"] as? NSNumber)?.intValue { grey = grey.thumbnail(shortSide: side) }
      return ["picture": grey.png().base64EncodedString(), "size": [grey.width, grey.height]]
    case "/orientation":
      // The device's orientation, set first when asked (a flow replays in the orientation it was made in), and how
      // the app actually sits on the screen (`shown`), which need not follow it.
      if let wanted = body["set"] as? String {
        guard let orientation = Commands.orientations.first(where: { $0.value == wanted })?.key else { throw Failure(description: "unknown orientation \(wanted)") }
        XCUIDevice.shared.orientation = orientation
      }
      var reply: [String: Any] = ["orientation": Commands.orientations[XCUIDevice.shared.orientation] ?? "unknown"]
      if let app, app.state == .runningForeground { reply["shown"] = Commands.shown[placement(app)] }
      return reply
    case "/settle":
      let app = try current()
      let options = Settle(body)
      return try settle(app, from: try screen(app).thumbnail(shortSide: Settle.side), since: Date(), options)
    case "/find":
      return try find(try current(), body)
    case "/act":
      return try act(try current(), body)
    case "/quit":
      finished = true
      return [:]
    default:
      throw Failure(description: "unknown path \(path)")
    }
  }

  private func current() throws -> XCUIApplication {
    guard let app else { throw Failure(description: "no app: call /app first") }
    return app
  }

  // MARK: Acting

  /// Performs one action and reports what the screen did: when it first changed (if it did within the
  /// reaction window) and whether it then settled. With `keep`, first keeps a picture of that rectangle.
  /// Any changed point counts as a reaction: a still Simulator screen pictures identically every time
  /// (12-01: 12 of 12 on three devices), so this needs no threshold and does not depend on screen size.
  private func act(_ app: XCUIApplication, _ body: [String: Any]) throws -> [String: Any] {
    let options = Settle(body)
    let reaction = (body["reaction"] as? NSNumber)?.doubleValue ?? 1
    var result: [String: Any] = [:]
    let before = try screen(app)
    if let box = rectangle(body["keep"]) {
      result["picture"] = before.crop(box).png().base64EncodedString()
    }
    let beforeThumb = before.thumbnail(shortSide: Settle.side)
    // XCTest waits for the app to go quiet before and after it touches; on a screen that keeps moving the
    // call can return a second after the touch (12-01, Fold War). The touch lies within the call.
    let calling = Date()
    switch body["do"] as? String {
    case "tap":
      coordinate(app, try share(body["point"], "point")).tap()
    case "longPress":
      coordinate(app, try share(body["point"], "point")).press(forDuration: (body["seconds"] as? NSNumber)?.doubleValue ?? 1)
    case "swipe":
      let from = coordinate(app, try share(body["point"], "point")), to = coordinate(app, try share(body["to"], "to"))
      from.press(forDuration: (body["seconds"] as? NSNumber)?.doubleValue ?? 0.05, thenDragTo: to)
    case "type":
      guard let text = body["text"] as? String else { throw Failure(description: "text required") }
      app.typeText(text)
    case "home":
      XCUIDevice.shared.press(.home)
    default:
      throw Failure(description: "do must be tap, longPress, swipe, type or home")
    }
    let acted = Date()
    result["acting"] = seconds(acted.timeIntervalSince(calling))
    // The first visible change after the action, within the reaction window.
    var reference = beforeThumb, reacted: Double?
    while Date().timeIntervalSince(acted) < reaction {
      let now = try screen(app)
      if now.pixels != before.pixels {
        reacted = seconds(Date().timeIntervalSince(acted))
        reference = now.thumbnail(shortSide: Settle.side)
        break
      }
    }
    result["reacted"] = reacted ?? NSNull()
    let settled = try settle(app, from: reference, since: reacted == nil ? acted : Date(), options)
    result.merge(settled) { _, new in new }
    result["waited"] = seconds(Date().timeIntervalSince(acted))
    return result
  }

  // MARK: Waiting for the screen

  struct Settle {
    /// Thumbnails are compared at this short side, as the keyframe tool compares recordings.
    static let side = 64
    let quiet: Double
    let timeout: Double
    let threshold: Double
    let tree: Bool

    init(_ body: [String: Any]) {
      quiet = (body["quiet"] as? NSNumber)?.doubleValue ?? 0.5
      timeout = (body["timeout"] as? NSNumber)?.doubleValue ?? 10
      threshold = (body["threshold"] as? NSNumber)?.doubleValue ?? 0.002
      tree = body["tree"] as? Bool ?? true
    }
  }

  /// Waits until the screen is at rest, and says how:
  /// - "still": no visible change from the last changed picture for `quiet` seconds, and the element tree
  ///   unchanged for as long. "Visible" is the keyframe tool's measure (mean difference of small grey
  ///   thumbnails), so the runner calls a screen at rest exactly when the recording's still picker would.
  /// - "moving": the element tree (roles, names, values and frames) unchanged for twice `quiet` while the
  ///   picture keeps changing. Moving to another screen changes the tree; looping decoration does not.
  /// Some apps refuse the tree; the runner then goes by pictures alone and says so. Gives up at `timeout`.
  private func settle(_ app: XCUIApplication, from start: Grey, since: Date, _ options: Settle) throws -> [String: Any] {
    let started = Date()
    var reference = start, lastChange = since, frames = 0, changes = 0
    var tree: String? = options.tree ? try? digest(app) : nil
    let treeKnown = tree != nil
    var lastTreeChange = since
    func reply(_ settled: Bool, _ how: String) -> [String: Any] {
      ["settled": settled, "rest": how, "settle": seconds(Date().timeIntervalSince(started)), "frames": frames, "changes": changes,
       "tree": options.tree ? (treeKnown ? "read" : "unavailable") : "unchecked"]
    }
    while true {
      let now = Date()
      let still = now.timeIntervalSince(lastChange) >= options.quiet
      let treeStill = now.timeIntervalSince(lastTreeChange)
      if treeKnown {
        if still && treeStill >= options.quiet { return reply(true, "still") }
        if treeStill >= 2 * options.quiet { return reply(true, "moving") }
      } else if still {
        return reply(true, "still")
      }
      if now.timeIntervalSince(started) >= options.timeout { return reply(false, "unsettled") }
      let thumb = try screen(app).thumbnail(shortSide: Settle.side)
      frames += 1
      if thumb.distance(to: reference) > options.threshold {
        reference = thumb
        lastChange = Date()
        changes += 1
      }
      if treeKnown {
        // A tree that cannot be read this time counts as changing, never as still.
        let next = try? digest(app)
        if next == nil || next != tree {
          tree = next ?? tree
          lastTreeChange = Date()
        }
      }
    }
  }

  // MARK: Finding a kept picture again

  /// The best places for a kept picture on the screen now, compared by edges so pressed, dark or
  /// recoloured versions of the same shape still match. The Mac-side client decides if the best is clear.
  private func find(_ app: XCUIApplication, _ body: [String: Any]) throws -> [String: Any] {
    guard let text = body["picture"] as? String, let data = Data(base64Encoded: text), let picture = Grey(png: data) else {
      throw Failure(description: "picture required")
    }
    let started = Date()
    let grey = try screen(app).edges()
    let captured = Date()
    let found = grey.matches(picture.edges(), count: (body["count"] as? NSNumber)?.intValue ?? 3)
    let frame = app.frame
    return [
      "matches": found.map { match -> [String: Any] in
        ["point": [Double(match.x) / Double(frame.width), Double(match.y) / Double(frame.height)].map { ($0 * 10000).rounded() / 10000 },
         "score": seconds(match.score)]
      },
      "captureMs": Int(captured.timeIntervalSince(started) * 1000), "matchMs": Int(Date().timeIntervalSince(captured) * 1000),
    ]
  }

  // MARK: The element tree

  /// Every element with a frame, in tree order, each with its parent's index in the list.
  private func elements(_ app: XCUIApplication) throws -> [[String: Any]] {
    var list: [[String: Any]] = []
    func walk(_ node: XCUIElementSnapshot, parent: Int) {
      var index = parent
      if !node.frame.isEmpty {
        var item: [String: Any] = ["type": name(node.elementType), "frame": rect(node.frame)]
        if parent >= 0 { item["parent"] = parent }
        if !node.identifier.isEmpty { item["id"] = node.identifier }
        if !node.label.isEmpty { item["label"] = node.label }
        if !node.title.isEmpty { item["title"] = node.title }
        if let value = node.value.map({ "\($0)" }), !value.isEmpty { item["value"] = value }
        if let placeholder = node.placeholderValue, !placeholder.isEmpty { item["placeholder"] = placeholder }
        if !node.isEnabled { item["enabled"] = false }
        if node.isSelected { item["selected"] = true }
        index = list.count
        list.append(item)
      }
      for child in node.children { walk(child, parent: index) }
    }
    walk(try app.snapshot(), parent: -1)
    return list
  }

  /// Roles a person acts on; with names, identifiers and values they make up what the app says is there.
  private static let actionable: Set<XCUIElement.ElementType> = [
    .button, .cell, .textField, .secureTextField, .searchField, .textView, .switch, .toggle, .slider, .stepper,
    .picker, .pickerWheel, .segmentedControl, .link, .tab, .menuItem, .datePicker,
  ]

  /// A fingerprint of what the app says is on screen: elements with a name, identifier, value or an
  /// actionable role, with their frames. Moving to another screen or scrolling moves these; looping
  /// decoration the app leaves unnamed (12-01, Fold War's bobbing soldiers) does not.
  private func digest(_ app: XCUIApplication) throws -> String {
    var text = ""
    func walk(_ node: XCUIElementSnapshot) {
      let value = node.value.map { "\($0)" } ?? ""
      if !node.identifier.isEmpty || !node.label.isEmpty || !value.isEmpty || Commands.actionable.contains(node.elementType) {
        text += "\(node.elementType.rawValue)|\(node.identifier)|\(node.label)|\(value)|\(rect(node.frame))\n"
      }
      for child in node.children { walk(child) }
    }
    walk(try app.snapshot())
    return text
  }

  // MARK: Pictures of the screen

  /// The screen as grey, one byte per point, upright in the app's orientation. The screenshot is the
  /// device's portrait framebuffer, turned as the app sits on it.
  private func screen(_ app: XCUIApplication) throws -> Grey {
    guard let image = XCUIScreen.main.screenshot().image.cgImage else { throw Failure(description: "no screenshot") }
    let frame = app.frame
    return Grey(image: image, width: Int(frame.width.rounded()), height: Int(frame.height.rounded()), turn: placement(app))
  }

  /// How the app sits on the device's portrait framebuffer, measured from where its own top edge lands on the
  /// screen (XCUICoordinate.screenPoint) — not taken from the device orientation, which an app need not follow
  /// (12-02, Fold War: with no Simulator window it launched the same way up whatever XCUIDevice.shared.orientation
  /// was set to). The top edge runs left to right on an upright app; downwards when the app's top is the screen's
  /// right edge, which a quarter turn stands up; upwards for three quarters; right to left when upside down.
  private func placement(_ app: XCUIApplication) -> Grey.Turn {
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).screenPoint
    let end = app.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0)).screenPoint
    let (dx, dy) = (end.x - start.x, end.y - start.y)
    if abs(dx) >= abs(dy) { return dx >= 0 ? .none : .half }
    return dy > 0 ? .quarter : .threeQuarters
  }

  // MARK: Values

  static let orientations: [UIDeviceOrientation: String] = [.portrait: "portrait", .landscapeLeft: "landscapeLeft", .landscapeRight: "landscapeRight"]
  /// How the app sits, named as the device orientation that shows it so when the device follows (12-01, with a
  /// Simulator window: landscapeLeft a quarter turn, landscapeRight three quarters).
  static let shown: [Grey.Turn: String] = [.none: "portrait", .quarter: "landscapeLeft", .threeQuarters: "landscapeRight", .half: "portraitUpsideDown"]

  private func coordinate(_ app: XCUIApplication, _ share: [Double]) -> XCUICoordinate {
    let frame = app.frame
    return app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: share[0] * frame.width, dy: share[1] * frame.height))
  }

  private func share(_ value: Any?, _ name: String) throws -> [Double] {
    guard let list = value as? [NSNumber], list.count == 2 else { throw Failure(description: "\(name) must be [x, y] shares of the app frame") }
    return list.map(\.doubleValue)
  }

  private func rectangle(_ value: Any?) -> CGRect? {
    guard let list = value as? [NSNumber], list.count == 4 else { return nil }
    return CGRect(x: list[0].doubleValue, y: list[1].doubleValue, width: list[2].doubleValue, height: list[3].doubleValue)
  }

  private func seconds(_ value: Double) -> Double { (value * 1000).rounded() / 1000 }

  private func rect(_ frame: CGRect) -> [Double] {
    [frame.minX, frame.minY, frame.width, frame.height].map { (value: CGFloat) -> Double in Double((value * 10).rounded()) / 10 }
  }

  private func state(_ state: XCUIApplication.State) -> String {
    switch state {
    case .notRunning: return "notRunning"
    case .runningBackgroundSuspended: return "suspended"
    case .runningBackground: return "background"
    case .runningForeground: return "foreground"
    default: return "unknown"
    }
  }

  private func name(_ type: XCUIElement.ElementType) -> String {
    let names: [XCUIElement.ElementType: String] = [
      .application: "application", .window: "window", .other: "other", .group: "group", .alert: "alert", .sheet: "sheet",
      .button: "button", .staticText: "text", .textField: "textField", .secureTextField: "secureTextField",
      .searchField: "searchField", .textView: "textView", .image: "image", .icon: "icon", .cell: "cell", .table: "table",
      .collectionView: "collectionView", .scrollView: "scrollView", .switch: "switch", .toggle: "toggle", .slider: "slider",
      .stepper: "stepper", .picker: "picker", .pickerWheel: "pickerWheel", .segmentedControl: "segmentedControl",
      .link: "link", .tab: "tab", .tabBar: "tabBar", .tabGroup: "tabGroup", .toolbar: "toolbar", .navigationBar: "navigationBar",
      .menu: "menu", .menuItem: "menuItem", .keyboard: "keyboard", .key: "key", .webView: "webView", .map: "map",
      .progressIndicator: "progressIndicator", .activityIndicator: "activityIndicator", .pageIndicator: "pageIndicator",
      .statusBar: "statusBar", .scrollBar: "scrollBar", .datePicker: "datePicker",
    ]
    return names[type] ?? "type\(type.rawValue)"
  }
}
