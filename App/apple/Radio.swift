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

  init(emit: @escaping ([String: Any]) -> Void) { self.deliver = emit }

  private func emit(_ event: [String: Any]) {
    var message = event
    message["connection"] = connection
    deliver(message)
  }

  func close() {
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
    ready = true
    emit(["type": "ready", "detected": inspecting, "writeEvents": writer != nil])
  }

  private func receive(_ bytes: Data) {
    guard !bytes.isEmpty else { return }
    emit(["type": "data", "hex": bytes.map { String(format: "%02X", $0) }.joined(separator: " ")])
  }

  private func uuid(_ value: Any?) -> CBUUID? {
    guard let text = value as? String, text.utf8.count == 36,
          let uuid = UUID(uuidString: text) else { return nil }
    return CBUUID(nsuuid: uuid)
  }

  func handle(_ body: [String: Any]) {
    switch body["op"] as? String {
    case "close":
      // Only unsolicited loss emits closed.
      close()
    case "scan":
      close()
      connection = body["connection"] as? Int ?? 0
      inputOnly = body["profile"] as? String == "Panel"
      relay = body["profile"] as? String == "Direct"
      inspecting = body["profile"] as? String == "Nearby"
      if inspecting {
        central = CBCentralManager(delegate: self, queue: .main)
        return
      }
      serviceID = uuid(body["service"])
      writeID = uuid(body["write"])
      let notify = body["notify"] as? String ?? ""
      notifyID = uuid(notify)
      guard serviceID != nil, writeID != nil, notify.isEmpty || notifyID != nil,
            body["profile"] as? String != "E" else { return fail("Invalid GATT configuration") }
      central = CBCentralManager(delegate: self, queue: .main)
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
      guard ready, let hex = body["hex"] as? String, hex.utf8.count <= 59 else {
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
      if selected == nil {
        manager.scanForPeripherals(withServices: relay ? [serviceID].compactMap { $0 } : nil)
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
    if inspecting {
      device.discoverServices(["FEC0", "1828", "FEE9", "A002"].map { CBUUID(string: $0) })
    } else if let serviceID {
      device.discoverServices([serviceID])
    }
  }

  func centralManager(_ manager: CBCentralManager, didFailToConnect device: CBPeripheral, error: Error?) {
    guard manager === central, device === selected else { return }
    fail("Bluetooth connection failed")
  }

  func centralManager(_ manager: CBCentralManager, didDisconnectPeripheral device: CBPeripheral, error: Error?) {
    guard manager === central, device === selected else { return }
    close()
    emit(["type": "closed"])
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    guard peripheral === selected else { return }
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
    peripheral.setNotifyValue(true, for: rx)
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
    emit(["type": "written"])
  }

  func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral === selected, characteristic === writer else { return }
    waitingForAck = false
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
