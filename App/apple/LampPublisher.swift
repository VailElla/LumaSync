// SPDX-License-Identifier: Apache-2.0
import CoreBluetooth
import WebKit

// One main-queue advertising slot across all windows. Never queue an operation
// behind another lamp command: the caller's group or binding may change.
final class LampPublisher: NSObject, CBPeripheralManagerDelegate {
  static let shared = LampPublisher()
  typealias Reply = (Any?, String?) -> Void

  private enum Phase { case idle, powering, adding, discovering, listening, encoding, starting, sending }
  private var phase = Phase.idle
  private var manager: CBPeripheralManager?
  private weak var host: WKWebView?
  private weak var owner: WKWebView?
  // A powered manager can outlive a single request and serve several windows.
  private let clients = NSMapTable<WKWebView, NSNumber>.weakToStrongObjects()
  private let observers = NSHashTable<WKWebView>.weakObjects()
  private var relayActive = false {
    didSet {
      guard oldValue != relayActive else { return }
      for view in observers.allObjects {
        view.evaluateJavaScript("window.lumaRelayChanged?.(\(relayActive))")
      }
    }
  }
  private var completion: Reply?
  private var remote = false
  private var generation = 0
  private var duration = 0
  private var deadline = 0.0
  private let serviceID = CBUUID(string: "a0788c80-c6fd-4c57-8d63-482fa2f3b913")
  private let writeID = CBUUID(string: "a0788c81-c6fd-4c57-8d63-482fa2f3b913")

  override init() {
    super.init()
    #if os(iOS)
    NotificationCenter.default.addObserver(self, selector: #selector(background),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
    #endif
  }

  #if os(iOS)
  @objc private func background() { reset("Advertising requires the foreground") }
  #endif

  private var now: Double { Date().timeIntervalSince1970 * 1000 }

  private func later(_ ms: Int, _ action: @escaping () -> Void) {
    let token = generation
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms)) { [weak self] in
      if self?.generation == token { action() }
    }
  }

  private func finish(_ error: String? = nil) {
    generation += 1
    let reply = completion
    completion = nil
    owner = nil
    remote = false
    reply?(error == nil ? ["relay": relayActive] : nil, error)
  }

  private func reset(_ reason: String) {
    host = nil
    relayActive = false
    // Do not close a newer connection if WebKit delivers this event late.
    for case let view as WKWebView in clients.keyEnumerator() {
      if let connection = clients.object(forKey: view) {
        view.evaluateJavaScript("window.lumaEvent?.({type:'closed',connection:\(connection.intValue)})")
      }
    }
    clients.removeAllObjects()
    phase = .idle
    finish(reason)
    manager?.delegate = nil
    if manager?.state == .poweredOn {
      manager?.stopAdvertising()
      manager?.removeAllServices()
    }
    manager = nil
  }

  func detach(_ view: WKWebView) {
    clients.removeObject(forKey: view)
    observers.remove(view)
    if host === view || owner === view { reset("Advertising closed") }
  }

  func handle(_ body: [String: Any], from view: WKWebView, reply: @escaping Reply) {
    let op = body["op"] as? String
    switch op {
    case "status":
      observers.add(view)
      return reply(["relay": relayActive], nil)
    case "close":
      guard let connection = body["connection"] as? NSNumber,
            clients.object(forKey: view) == connection else { return reply([:], nil) }
      clients.removeObject(forKey: view)
      if owner === view && !remote && (phase == .starting || phase == .sending ||
                                       (phase == .powering && host == nil)) {
        reset("Advertising closed")
      }
      return reply([:], nil)
    #if os(macOS)
    case "stop":
      if host != nil {
        if phase == .listening {
          manager?.stopAdvertising()
          manager?.removeAllServices()
          host = nil
          relayActive = false
          phase = .idle
        } else { reset("Relay stopped") }
      }
      return reply(["relay": false], nil)
    case "start":
      observers.add(view)
      if relayActive { return reply(["relay": true], nil) }
    #endif
    case "open", "publish": break
    default: return reply(nil, "Unsupported advertising operation")
    }
    #if os(iOS)
    guard UIApplication.shared.applicationState == .active else {
      return reply(nil, "Advertising requires the foreground")
    }
    #endif
    guard phase == .idle || phase == .listening else { return reply(nil, "Advertising busy") }
    if op == "publish" {
      guard let connection = body["connection"] as? NSNumber,
            clients.object(forKey: view) == connection,
            let words = body["words"] as? [UInt16],
            let expires = body["expiresAt"] as? Double, expires > now,
            let pair = body["pair"] as? Bool, manager?.state == .poweredOn else {
        return reply(nil, "Advertising unavailable or delivery expired")
      }
      begin(view, reply)
      advertise(words, pair: pair, expires: expires)
      return
    }
    if op == "open" {
      guard let connection = body["connection"] as? NSNumber else {
        return reply(nil, "Missing advertising connection")
      }
      clients.setObject(connection, forKey: view)
    }
    begin(view, reply)
    if op == "start" { host = view }
    if manager == nil {
      phase = .powering
      manager = CBPeripheralManager(delegate: self, queue: .main)
    } else if op == "start" {
      addRelay()
    } else {
      finish()
    }
  }

  private func begin(_ view: WKWebView, _ reply: @escaping Reply) {
    owner = view
    completion = reply
    later(4000) { self.reset("Advertising timed out") }
  }

  func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
    guard peripheral === manager, peripheral.state != .unknown else { return }
    guard peripheral.state == .poweredOn else {
      return reset("Bluetooth unavailable. Check power and permission.")
    }
    guard phase == .powering else { return }
    if host != nil { addRelay() }
    else { phase = .idle; finish() }
  }

  private func advertise(_ words: [UInt16], pair: Bool, expires: Double) {
    guard let manager, words.count == 9, words.prefix(2).elementsEqual([0x004e, 0x807f]),
          Set(words).count == 9, expires > now else {
      phase = host == nil ? .idle : .listening
      return finish("Invalid or expired advertisement")
    }
    if manager.isAdvertising { manager.stopAdvertising() }
    phase = .starting
    duration = pair ? 1200 : 350
    deadline = expires
    let ids = words.map { CBUUID(string: String(format: "%04X", $0)) }
    manager.startAdvertising([CBAdvertisementDataServiceUUIDsKey: ids])
  }

  func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
    guard peripheral === manager else { return }
    guard error == nil, peripheral.isAdvertising else { return reset("Advertising failed") }
    if phase == .discovering {
      phase = .listening
      relayActive = true
      finish()
      return
    }
    guard phase == .starting, now < deadline else { return reset("Delivery expired") }
    phase = .sending
    later(duration) {
      guard peripheral.isAdvertising else { return self.reset("Advertising interrupted") }
      peripheral.stopAdvertising()
      if self.host != nil { self.discover() }
      else { self.phase = .idle; self.finish() }
    }
  }

  private func addRelay() {
    let service = CBMutableService(type: serviceID, primary: true)
    service.characteristics = [CBMutableCharacteristic(type: writeID, properties: .write,
      value: nil, permissions: [.writeable, .writeEncryptionRequired])]
    phase = .adding
    manager?.add(service)
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
    guard peripheral === manager, phase == .adding, service.uuid == serviceID else { return }
    guard error == nil else { return reset("Relay unavailable") }
    discover()
  }

  private func discover() {
    phase = .discovering
    manager?.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [serviceID]])
  }

  func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
    guard let request = requests.first else { return }
    func respond(_ result: CBATTError.Code) { peripheral.respond(to: request, withResult: result) }
    guard peripheral === manager, let host, phase == .listening,
          request.characteristic.uuid == writeID else { return respond(.writeNotPermitted) }
    guard requests.count == 1, request.offset == 0, let data = request.value else {
      return respond(.invalidAttributeValueLength)
    }
    if data == Data([0]) { return respond(.success) }
    guard data.count == 20 else { return respond(.invalidAttributeValueLength) }
    // Use exactly the same Rust validator and codec as the direct UI. No raw
    // sender-provided UUID, script or manufacturer bytes reach CoreBluetooth.
    let expires = now + 4000
    remote = true
    phase = .encoding
    begin(host) { _, error in respond(error == nil ? .success : .unlikelyError) }
    let token = generation
    host.callAsyncJavaScript("return Luma.rust('mobileAdvertisement', {data: packet})",
      arguments: ["packet": Array(data)], in: nil, in: .page) { result in
      guard token == self.generation, self.phase == .encoding else { return }
      guard case .success(let value) = result, let words = value as? [UInt16] else {
        self.phase = .listening
        return self.finish("Unsupported relay packet")
      }
      self.advertise(words, pair: data[data.startIndex + 14] == 0x10, expires: expires)
    }
  }
}
