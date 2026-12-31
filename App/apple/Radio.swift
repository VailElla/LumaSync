// SPDX-License-Identifier: Apache-2.0
import CoreBluetooth
import Foundation

// WebKit, central callbacks and serial events share the main queue.
final class Radio: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  private let deliver: ([String: Any]) -> Void
  private var connection = 0
  weak var counterpart: Radio?
  private var central: CBCentralManager?
  private var devices: [CBPeripheral] = []
  private var selected: CBPeripheral?
  private var serviceID: CBUUID?
  private var writeID: CBUUID?
  private var notifyID: CBUUID?
  private var writer: CBCharacteristic?
  private var receiver: CBCharacteristic?
  private var inputOnly = false
  private var relay = false
  private var inspecting = false
  private var ready = false
  private var waitingForAck = false
  #if os(macOS)
  private var port: SerialPort?
  #endif

  #if os(iOS)
  var role = ""
  private var session: MobileSession { .shared }
  private var restoring: UUID?
  private var reconnecting = false
  private var retries = RelayRetries()
  private var retry: DispatchWorkItem?
  private var writeTicket = 0
  private var publication = ""
  private var bridge = false
  private var scope = "include"
  var isReady: Bool { ready }
  var isRelay: Bool { relay }
  var generation: Int { connection }

  var snapshot: [String: Any]? {
    guard let id = selected?.identifier ?? restoring, let serviceID, let writeID else { return nil }
    return ["id": id.uuidString, "service": serviceID.uuidString, "write": writeID.uuidString,
            "notify": notifyID?.uuidString ?? "", "relay": relay, "connection": connection,
            "scope": scope]
  }

  func restore(_ config: [String: Any]) {
    guard let id = config["id"] as? String, let identifier = UUID(uuidString: id),
          let service = config["service"] as? String, let write = config["write"] as? String,
          let notify = config["notify"] as? String else { return }
    restoring = identifier
    inputOnly = role == "panel"
    relay = config["relay"] as? Bool == true
    bridge = !inputOnly && !relay
    scope = config["scope"] as? String ?? "include"
    connection = config["connection"] as? Int ?? 0
    serviceID = CBUUID(string: service)
    writeID = CBUUID(string: write)
    notifyID = notify.isEmpty ? nil : CBUUID(string: notify)
    central = makeCentral()
  }

  func centralManager(_ manager: CBCentralManager, willRestoreState dict: [String: Any]) {
    guard manager === central, let restoring,
          let devices = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral],
          let device = devices.first(where: { $0.identifier == restoring }) else { return }
    selected = device
    device.delegate = self
    // iOS can deliver a buffered notification before poweredOn or discovery.
    receiver = device.services?.first(where: { $0.uuid == serviceID })?
      .characteristics?.first(where: { $0.uuid == notifyID })
  }

  private func resumeConnection(_ manager: CBCentralManager, id: UUID) {
    restoring = nil
    if selected == nil && relay {
      selected = manager.retrievePeripherals(withIdentifiers: [id]).first
    }
    guard let device = selected, session.following else {
      return fail("Bluetooth session ended")
    }
    device.delegate = self
    switch device.state {
    case .connected:
      reconnecting = relay
      if inputOnly, receiver?.isNotifying == true { connected() }
      else { centralManager(manager, didConnect: device) }
    case .connecting:
      reconnecting = relay
      if relay { watchConnection(device) }
    default:
      if relay { reconnect() }
      else { fail(inputOnly ? "Handheld disconnected" : "Bluetooth session ended") }
    }
  }

  func closeRestoredLink() {
    close()
    emit(["type": "closed"])
  }

  func stopRetry() {
    retry?.cancel()
    retry = nil
    if reconnecting || restoring != nil {
      reconnecting = false
      restoring = nil
      closeRestoredLink()
    }
  }

  private func reconnect() {
    guard session.following, relay, !inputOnly, let selected, let central else { return }
    ready = false
    waitingForAck = false
    writer = nil
    receiver = nil
    writeTicket += 1
    if !reconnecting { session.lostOutput() }
    reconnecting = true
    if selected.state == .disconnected {
      central.connect(selected)
      watchConnection(selected)
    } else if selected.state == .connecting {
      watchConnection(selected)
    } else {
      central.cancelPeripheralConnection(selected)
    }
  }

  // CoreBluetooth has no connection timeout. A vanished relay can leave
  // connect pending indefinitely, blocking every later dial change.
  private func watchConnection(_ device: CBPeripheral) {
    let ticket = writeTicket
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak device] in
      guard let self, let device, self.selected === device,
            self.writeTicket == ticket, self.reconnecting, !self.ready else { return }
      if device.state == .connecting {
        self.central?.cancelPeripheralConnection(device)
      } else if device.state == .disconnected {
        self.retryConnection()
      }
    }
  }

  func superseded(_ publication: String) {
    emit(["type": "superseded", "publication": publication])
  }

  func wake() {
    if ready { drain() }
    else if restoring == nil, reconnecting, retry == nil, selected?.state == .disconnected {
      retries.reset()
      reconnect()
    }
  }

  private func retryConnection() {
    guard retry == nil, let delay = retries.nextDelay() else { return }
    writeTicket += 1
    let ticket = writeTicket
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.writeTicket == ticket, self.reconnecting else { return }
      self.retry = nil
      guard self.selected?.state == .disconnected else { return }
      self.reconnect()
    }
    retry = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }

  func drain() {
    guard ready, !waitingForAck, let selected, selected.state == .connected,
          let writer, !session.busy else { return }
    let mode: CBCharacteristicWriteType = writer.properties.contains(.write) ? .withResponse : .withoutResponse
    guard mode == .withResponse || selected.canSendWriteWithoutResponse,
          let job = session.next() else { return }
    publication = job["publication"] as? String ?? ""
    guard let expires = job["expires"] as? Double,
          expires > Date().timeIntervalSince1970 * 1000 else {
      // Expiration belongs to one request. A newer dial event can still be live.
      session.discardUnsent()
      if !relay { return fail("Delivery expired") }
      if !publication.isEmpty { emit(["type": "deliveryExpired", "publication": publication]) }
      DispatchQueue.main.async { [weak self] in self?.drain() }
      return
    }
    guard let bytes = job["bytes"] as? [UInt8], (1...20).contains(bytes.count),
          bytes.count <= selected.maximumWriteValueLength(for: mode) else {
      return fail("Invalid GATT write")
    }
    waitingForAck = mode == .withResponse
    writeTicket += 1
    let ticket = writeTicket
    selected.writeValue(Data(bytes), for: writer, type: mode)
    if !waitingForAck { completeWrite() }
    DispatchQueue.main.asyncAfter(deadline: .now() + (relay ? 6 : 3)) { [weak self] in
      guard let self, self.writeTicket == ticket, self.session.busy else { return }
      if self.relay && self.session.following { self.reconnect() }
      else { self.fail("Bluetooth write timed out") }
    }
    if !session.busy { DispatchQueue.main.async { [weak self] in self?.drain() } }
  }

  private func completeWrite() {
    if let event = session.written() {
      emit(["type": event, "publication": publication])
    }
  }
  #endif

  private func makeCentral() -> CBCentralManager {
    #if os(iOS)
    let options = [CBCentralManagerOptionRestoreIdentifierKey: "io.github.vailella.lumasync." + role]
    return CBCentralManager(delegate: self, queue: .main, options: options)
    #else
    return CBCentralManager(delegate: self, queue: .main)
    #endif
  }

  init(emit: @escaping ([String: Any]) -> Void) { self.deliver = emit }

  private func emit(_ event: [String: Any]) {
    var message = event
    message["connection"] = connection
    deliver(message)
  }

  func close() {
    #if os(iOS)
    retry?.cancel()
    retry = nil
    retries.reset()
    restoring = nil
    reconnecting = false
    bridge = false
    writeTicket += 1
    session.stop(role == "panel" ? "disconnectInput" : "disconnectOutput")
    #endif
    serviceID = nil
    writeID = nil
    notifyID = nil
    #if os(macOS)
    port?.close()
    port = nil
    #endif
    central?.delegate = nil
    if central?.isScanning == true { central?.stopScan() }
    selected?.delegate = nil
    if let selected { central?.cancelPeripheralConnection(selected) }
    central = nil
    devices.removeAll()
    selected = nil
    writer = nil
    receiver = nil
    ready = false
    inspecting = false
    inputOnly = false
    relay = false
    waitingForAck = false
  }

  private func fail(_ text: String) {
    close()
    emit(["type": "error", "text": text])
  }

  private func connected() {
    guard !ready else { return }
    ready = true
    #if os(iOS)
    retry?.cancel()
    retry = nil
    retries.reset()
    reconnecting = false
    if session.following {
      session.resume()
      if !inputOnly { drain() }
      return
    }
    #endif
    emit(["type": "ready", "detected": inspecting, "writeEvents": writer != nil])
  }

  private func receive(_ data: Data) {
    guard !data.isEmpty else { return }
    var bytes = data
    #if os(iOS)
    if inputOnly { session.input(data) }
    else if bridge || inspecting {
      bytes = session.response(data, scope: scope)
      drain()
      if bytes.isEmpty { return }
    }
    #endif
    emit(["type": "data", "hex": bytes.map { String(format: "%02X", $0) }.joined(separator: " ")])
  }

  private func uuid(_ value: Any?) -> CBUUID? {
    guard let text = value as? String, text.utf8.count == 36,
          let uuid = UUID(uuidString: text) else { return nil }
    return CBUUID(nsuuid: uuid)
  }

  func handle(_ body: [String: Any]) {
    let operation = body["op"] as? String
    if operation != "scan" && operation != "serial" {
      guard body["connection"] as? Int == connection else { return }
    }
    switch operation {
    case "close":
      // Only unsolicited loss emits closed.
      close()
    case "scan":
      close()
      connection = body["connection"] as? Int ?? 0
      inputOnly = body["profile"] as? String == "Panel"
      relay = body["profile"] as? String == "Direct"
      inspecting = body["profile"] as? String == "Nearby"
      #if os(iOS)
      bridge = body["profile"] as? String == "Bridge"
      scope = body["scope"] as? String ?? "include"
      #endif
      if inspecting {
        central = makeCentral()
        return
      }
      serviceID = uuid(body["service"])
      writeID = uuid(body["write"])
      let notify = body["notify"] as? String ?? ""
      notifyID = uuid(notify)
      guard serviceID != nil, writeID != nil, notify.isEmpty || notifyID != nil,
            body["profile"] as? String != "E" else { return fail("Invalid GATT configuration") }
      central = makeCentral()
    case "select":
      guard let central, central.state == .poweredOn, selected == nil,
            let id = body["id"] as? Int, devices.indices.contains(id) else { return }
      central.stopScan()
      let device = devices[id]
      guard counterpart?.selected?.identifier != device.identifier else {
        return fail("Choose a separate device")
      }
      selected = device
      devices.removeAll()
      device.delegate = self
      central.connect(device)
    #if os(macOS)
    case "serial":
      close()
      connection = body["connection"] as? Int ?? 0
      guard let path = body["path"] as? String else { return fail("Missing serial port") }
      do {
        port = try SerialPort(path: path) { [weak self, connection] data in
          guard self?.connection == connection else { return }
          if let data { self?.receive(data) }
          else { self?.close(); self?.emit(["type": "closed"]) }
        }
        connected()
      } catch { fail(error.localizedDescription) }
    #endif
    case "write":
      #if os(iOS)
      let mayQueue = (reconnecting || restoring != nil) && relay && session.following
      #else
      let mayQueue = false
      #endif
      guard ready || mayQueue, !inputOnly, let hex = body["hex"] as? String, hex.utf8.count <= 59 else {
        return fail("Invalid write or disconnected")
      }
      let fields = hex.split(separator: " ")
      let bytes = Data(fields.compactMap { $0.count == 2 ? UInt8($0, radix: 16) : nil })
      guard (1...20).contains(bytes.count), bytes.count == fields.count else {
        return fail("Invalid hex frame")
      }
      #if os(macOS)
      if let port {
        if !port.send(bytes) { fail("Serial write failed") }
        return
      }
      #endif
      #if os(iOS)
      if relay || bridge || inspecting {
        let expiry = (body["expiresAt"] as? NSNumber)?.doubleValue ?? Date().timeIntervalSince1970 * 1000 + 3000
        session.manual(bytes, relay: relay, scope: scope, replies: notifyID != nil,
                       expiry: expiry, publication: body["publication"] as? String ?? "",
                       field: body["liveField"] as? String ?? "")
        if mayQueue { wake() }
        return
      }
      #endif
      guard let selected, let writer else { return fail("No writable characteristic") }
      let mode: CBCharacteristicWriteType = writer.properties.contains(.write) ? .withResponse : .withoutResponse
      guard !waitingForAck, mode == .withResponse || selected.canSendWriteWithoutResponse,
            bytes.count <= selected.maximumWriteValueLength(for: mode) else {
        return fail("GATT busy or packet too large")
      }
      if relay, let expires = body["expiresAt"] as? NSNumber,
         Date().timeIntervalSince1970 * 1000 >= expires.doubleValue {
        return fail("Delivery expired")
      }
      waitingForAck = mode == .withResponse
      selected.writeValue(bytes, for: writer, type: mode)
      if mode == .withoutResponse && selected.canSendWriteWithoutResponse {
        emit(["type": "written"])
      }
    default: fail("Unsupported transport operation")
    }
  }

  func centralManagerDidUpdateState(_ manager: CBCentralManager) {
    guard manager === central else { return }
    switch manager.state {
    case .poweredOn:
      #if os(iOS)
      if let restoring { return resumeConnection(manager, id: restoring) }
      #endif
      if selected == nil {
        #if os(iOS)
        let services = inspecting ? ["FEC0", "1828", "FEE9", "A002"].map { CBUUID(string: $0) }
                                  : [serviceID].compactMap { $0 }
        manager.scanForPeripherals(withServices: services)
        #else
        manager.scanForPeripherals(withServices: relay ? [serviceID].compactMap { $0 } : nil)
        #endif
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self, weak manager] in
          guard let self, let manager, manager === self.central, manager.isScanning else { return }
          manager.stopScan()
          self.emit(["type": "scanEnd"])
        }
      }
    case .unknown: break
    default: fail("Bluetooth unavailable. Check power and permission.")
    }
  }

  func centralManager(_ manager: CBCentralManager, didDiscover device: CBPeripheral,
                      advertisementData: [String: Any], rssi RSSI: NSNumber) {
    guard manager === central, manager.isScanning, selected == nil,
          !devices.contains(device), devices.count < 256 else { return }
    devices.append(device)
    let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? device.name ?? ""
    let connectable = advertisementData[CBAdvertisementDataIsConnectable] as? Bool ?? true
    emit(["type": "found", "id": devices.count - 1, "rssi": RSSI, "name": name, "connectable": connectable])
  }

  func centralManager(_ manager: CBCentralManager, didConnect device: CBPeripheral) {
    guard manager === central, device === selected else { return }
    #if os(iOS)
    retry?.cancel()
    retry = nil
    // Give discovery and the encrypted handshake a bounded portion of
    // the delivery window. A later attempt cannot cancel a newer link.
    if relay && session.following {
      writeTicket += 1
      let ticket = writeTicket
      DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
        guard let self, self.writeTicket == ticket, !self.ready else { return }
        self.reconnect()
      }
    }
    #endif
    if inspecting {
      device.discoverServices(["FEC0", "1828", "FEE9", "A002"].map { CBUUID(string: $0) })
    } else if let serviceID {
      device.discoverServices([serviceID])
    }
  }

  func centralManager(_ manager: CBCentralManager, didFailToConnect device: CBPeripheral, error: Error?) {
    guard manager === central, device === selected else { return }
    #if os(iOS)
    if reconnecting && session.following { return retryConnection() }
    #endif
    fail("Bluetooth connection failed")
  }

  func centralManager(_ manager: CBCentralManager, didDisconnectPeripheral device: CBPeripheral, error: Error?) {
    guard manager === central, device === selected else { return }
    #if os(iOS)
    if relay && session.following {
      if reconnecting {
        guard retry == nil else { return }
        writeTicket += 1
        writer = nil
        waitingForAck = false
        return retryConnection()
      }
      return reconnect()
    }
    #endif
    close()
    emit(["type": "closed"])
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    guard peripheral === selected else { return }
    #if os(iOS)
    if error != nil && relay && session.following { return reconnect() }
    #endif
    if inspecting {
      guard error == nil else { return fail("Service discovery failed") }
      if let bridge = peripheral.services?.first(where: { $0.uuid == CBUUID(string: "FEC0") }) {
        serviceID = bridge.uuid
        writeID = CBUUID(string: "FEC7")
        notifyID = CBUUID(string: "FEC8")
        peripheral.discoverCharacteristics([writeID, notifyID].compactMap { $0 }, for: bridge)
        return
      }
      let services = (peripheral.services ?? []).map { $0.uuid.uuidString }
      close()
      emit(["type": "inspected", "services": services])
      return
    }
    guard error == nil, let service = peripheral.services?.first(where: { $0.uuid == serviceID }) else {
      return fail("Service unavailable")
    }
    peripheral.discoverCharacteristics([writeID, notifyID].compactMap { $0 }, for: service)
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    guard peripheral === selected, service.uuid == serviceID else { return }
    #if os(iOS)
    if error != nil && relay && session.following { return reconnect() }
    #endif
    guard error == nil, let chars = service.characteristics else { return fail("Service discovery failed") }
    if !inputOnly {
      guard let tx = chars.first(where: { $0.uuid == writeID }),
            !tx.properties.intersection([.write, .writeWithoutResponse]).isEmpty else {
        return fail("Writable characteristic unavailable")
      }
      writer = tx
      if relay {
        // Request link encryption before the first user action. The relay
        // treats this single zero as a handshake and sends no advertisement.
        guard tx.properties.contains(.write) else { return fail("Relay unavailable") }
        waitingForAck = true
        peripheral.writeValue(Data([0]), for: tx, type: .withResponse)
        return
      }
    }
    guard let notifyID else { return connected() }
    guard let rx = chars.first(where: { $0.uuid == notifyID }),
          !rx.properties.intersection([.notify, .indicate]).isEmpty else {
      return fail("Notification characteristic unavailable")
    }
    receiver = rx
    if rx.isNotifying { connected() }
    else { peripheral.setNotifyValue(true, for: rx) }
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic,
                  error: Error?) {
    guard peripheral === selected, characteristic === receiver else { return }
    guard error == nil, characteristic.isNotifying else { return fail("Notifications unavailable") }
    connected()
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral === selected, characteristic === receiver else { return }
    guard error == nil, let data = characteristic.value else { return fail("GATT receive failed") }
    receive(data)
  }

  func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
    guard peripheral === selected, writer?.properties.contains(.write) == false else { return }
    #if os(iOS)
    if bridge || inspecting { return drain() }
    #endif
    emit(["type": "written"])
  }

  func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral === selected, characteristic === writer, waitingForAck else { return }
    waitingForAck = false
    #if os(iOS)
    if error != nil && relay && session.following { return reconnect() }
    if error == nil && ready && (relay || bridge || inspecting) {
      completeWrite()
      return drain()
    }
    #endif
    if error != nil { return fail("GATT write failed") }
    if relay {
      if ready { emit(["type": "published"]) }
      else { connected() }
    } else {
      emit(["type": "written"])
    }
  }
}

#if os(macOS)
import Darwin

private final class SerialPort {
  private let reader: DispatchSourceRead

  init(path: String, onRead: @escaping (Data?) -> Void) throws {
    guard path.range(of: #"^/dev/(cu|tty)\.[a-zA-Z0-9._-]+\z"#, options: .regularExpression) != nil else {
      throw CocoaError(.fileReadInvalidFileName)
    }
    let fd = open(path, O_RDWR | O_NONBLOCK | O_NOCTTY | O_NOFOLLOW | O_CLOEXEC)
    guard fd >= 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
    var original = termios()
    guard tcgetattr(fd, &original) == 0 else {
      let error = errno
      Darwin.close(fd)
      throw NSError(domain: NSPOSIXErrorDomain, code: Int(error))
    }
    var settings = original
    cfmakeraw(&settings)
    settings.c_cflag = tcflag_t(CS8 | CLOCAL | CREAD)
    guard cfsetspeed(&settings, speed_t(B115200)) == 0, tcsetattr(fd, TCSANOW, &settings) == 0 else {
      let error = errno
      Darwin.close(fd)
      throw NSError(domain: NSPOSIXErrorDomain, code: Int(error))
    }
    reader = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .main)
    reader.setEventHandler {
      var buffer = [UInt8](repeating: 0, count: 1024)
      let count = Darwin.read(fd, &buffer, buffer.count)
      if count < 0 && (errno == EAGAIN || errno == EINTR) { return }
      onRead(count > 0 ? Data(buffer.prefix(count)) : nil)
    }
    reader.setCancelHandler {
      tcsetattr(fd, TCSANOW, &original)
      Darwin.close(fd)
    }
    reader.resume()
  }

  func send(_ bytes: Data) -> Bool {
    bytes.withUnsafeBytes { raw in
      var sent = 0
      while sent < raw.count {
        let n = Darwin.write(Int32(reader.handle), raw.baseAddress!.advanced(by: sent), raw.count - sent)
        if n < 0 && errno == EINTR { continue }
        guard n > 0 else { return false }
        sent += n
      }
      return true
    }
  }

  func close() { reader.cancel() }
  deinit { close() }
}
#endif
