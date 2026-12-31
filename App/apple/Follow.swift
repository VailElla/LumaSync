// SPDX-License-Identifier: Apache-2.0
#if os(iOS)
import UIKit

// Web content may be suspended or evicted at any point. The app owns the
// session, even on a Bluetooth launch before a scene has been created.
final class BluetoothAppDelegate: NSObject, UIApplicationDelegate {
  func application(_ application: UIApplication,
                   didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    MobileSession.shared.restore()
    return true
  }
}

final class MobileSession {
  static let shared = MobileSession()
  weak var controller: Controller?
  lazy var output = Radio { [weak self] event in self?.controller?.emit(event) }
  lazy var panel = Radio { [weak self] event in
    var message = event
    message["channel"] = "panel"
    self?.controller?.emit(message)
  }
  private let key = "bluetooth.follow.v1"
  private let defaults = UserDefaults.standard
  private lazy var engine = FollowEngine()
  private(set) var following = false
  private var restoring = false

  private init() {
    panel.counterpart = output
    output.counterpart = panel
    panel.role = "panel"
    output.role = "output"
  }

  func restore() {
    guard let saved = defaults.dictionary(forKey: key),
          let source = saved["panel"] as? [String: Any],
          let destination = saved["output"] as? [String: Any],
          let state = saved["state"] as? String,
          source["id"] as? String != destination["id"] as? String,
          engine.call("restore", state)?.isObject == true else { return }
    following = true
    restoring = true
    // Only the system-restored input can authorize resumption. A normal
    // fresh launch without that peripheral will discard the saved binding.
    panel.restore(source)
    output.restore(destination)
  }

  private func save() {
    guard following, let state = engine.call("snapshot")?.toString(),
          let source = panel.snapshot, let destination = output.snapshot else { return }
    defaults.set(["panel": source, "output": destination, "state": state], forKey: key)
  }

  func handle(_ body: [String: Any], from owner: Controller) {
    let op = body["op"] as? String
    if op == "resume" {
      if !following && controller != nil {
        panel.close()
        output.close()
      }
      controller = owner
      resume()
      return
    }
    guard controller === owner else { return }
    switch op {
    case "follow":
      guard panel.isReady, output.isReady, let route = body["route"] as? [String: Any],
            let group = route["panelGroup"] as? Int, (0...15).contains(group),
            route["direct"] as? Bool == output.isRelay,
            body["connection"] as? Int == output.generation,
            body["panelConnection"] as? Int == panel.generation else {
        owner.emit(["type": "followStopped"])
        return
      }
      engine.call("bind", route)
      following = true
      save()
    case "stop": stop()
    case "cancel":
      if let publication = body["publication"] as? String {
        engine.call("cancel", publication)
      }
    default:
      let radio = body["channel"] as? String == "panel" ? panel : output
      radio.handle(body)
    }
  }

  func resume() {
    guard following, panel.isReady, output.isReady || output.isRelay,
          let route = engine.route else { return }
    if output.isReady { restoring = false }
    controller?.emit(["type": "resumed", "route": route,
                      "panelConnection": panel.generation, "connection": output.generation])
  }

  func stop(_ reason: String = "stop") {
    engine.call(reason)
    if following {
      defaults.removeObject(forKey: key)
      following = false
      if restoring {
        restoring = false
        if reason != "disconnectInput" { panel.closeRestoredLink() }
        if reason != "disconnectOutput" { output.closeRestoredLink() }
      } else {
        output.stopRetry()
      }
    }
  }

  func input(_ bytes: Data) {
    let changed = engine.call("panel", Array(bytes))?.toBool() == true
    guard following else { return }
    save()
    if changed {
      if let value = engine.call("takeSuperseded"), value.isString {
        output.superseded(value.toString())
      }
      output.wake()
    }
  }

  func lostOutput() {
    engine.call("lost")
    controller?.emit(["type": "interrupted", "connection": output.generation])
  }

  func manual(_ bytes: Data, relay: Bool, scope: String, replies: Bool,
              expiry: Double, publication: String, field: String) {
    engine.call("manual", Array(bytes), relay, scope, replies, expiry, publication, field)
    output.drain()
  }

  func reserveLocal(_ seed: Int) -> Int {
    let seq = Int(engine.call("reserve", seed)!.toInt32())
    defaults.set((seq + 1) & 255, forKey: FollowEngine.sequenceKey)
    return seq
  }

  func next() -> [String: Any]? {
    guard let result = engine.call("next"), result.isObject else { return nil }
    let job = result.toDictionary() as? [String: Any]
    if let seq = job?["seq"] as? Int { defaults.set(seq, forKey: FollowEngine.sequenceKey) }
    return job
  }

  var busy: Bool { engine.busy }
  func discardUnsent() { engine.call("discardUnsent") }
  func written() -> String? {
    defer { reportReceipt() }
    return engine.writeEvent()
  }
  func response(_ data: Data, scope: String) -> Data {
    defer { reportReceipt() }
    let packets = engine.call("response", Array(data), scope)?.toArray() as? [UInt8]
    return Data(packets ?? [])
  }
  private func reportReceipt() {
    guard let receipt = engine.call("takeReceipt"), receipt.isObject,
          let value = receipt.toDictionary() else { return }
    let generation = output.generation
    // Even a write without response must reach the page after its input.
    DispatchQueue.main.async { [weak self] in
      self?.controller?.emit(["type": "followed", "connection": generation, "value": value])
    }
  }
}

#endif

#if os(iOS) || FOLLOW_SIMULATION
import JavaScriptCore

struct RelayRetries {
  private var failures = 0

  mutating func nextDelay() -> TimeInterval? {
    guard failures < 3 else { return nil }
    defer { failures += 1 }
    return 0.25 * Double(1 << failures)
  }

  mutating func reset() { failures = 0 }
}

// JavaScriptCore is local to the app process. Share the stream decoder with
// the UI and link the same Rust JSON operations used by the WebAssembly build.
final class FollowEngine {
  static let sequenceKey = "bluetooth.nextSequence"
  private let context = JSContext()!
  private let instance: JSValue

  init(resources: URL = Bundle.main.resourceURL!.appendingPathComponent("web")) {
    let evaluate: @convention(block) (String) -> String = { request in
      let data = Data(request.utf8)
      guard let buffer = lumasync_reserve(data.count) else { return "{}" }
      data.copyBytes(to: buffer, count: data.count)
      let count = lumasync_run()
      return String(decoding: UnsafeBufferPointer(start: lumasync_output(), count: count), as: UTF8.self)
    }
    context.setObject(evaluate, forKeyedSubscript: "evaluate" as NSString)
    context.evaluateScript("""
      globalThis.Luma = {
        integer(n, min = 0, max = 255) {
          if (!Number.isInteger(n) || n < min || n > max) throw Error("Invalid byte");
          return n;
        },
        rust(op, fields) {
          const response = JSON.parse(evaluate(JSON.stringify({ ...fields, op })));
          if (response.error) throw Error(response.error);
          return response.result;
        }
      };
      """)
    for name in ["wire", "follow"] {
      let url = resources.appendingPathComponent(name + ".js")
      context.evaluateScript(try! String(contentsOf: url, encoding: .utf8), withSourceURL: url)
    }
    instance = context.evaluateScript("new Follow()")
    if let seq = UserDefaults.standard.object(forKey: Self.sequenceKey) as? Int {
      instance.setValue(seq, forProperty: "seq")
    }
  }

  @discardableResult func call(_ method: String, _ args: Any...) -> JSValue? {
    instance.invokeMethod(method, withArguments: args)
  }
  // The page waits for its own GATT completion in addition to any controller ACK.
  func writeEvent() -> String? {
    let manual = instance.forProperty("flight")?.forProperty("manual")?.toBool() == true
    let published = call("written")?.toBool() == true
    return manual ? (published ? "published" : "written") : nil
  }
  var route: [String: Any]? { instance.forProperty("route")?.toDictionary() as? [String: Any] }
  var busy: Bool { instance.forProperty("flight")?.isObject == true }
}
#endif
