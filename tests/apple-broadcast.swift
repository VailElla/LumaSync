// SPDX-License-Identifier: Apache-2.0
// Compile alongside LampPublisher.swift only. Stand-ins replace the two I/O
// boundaries while exercising real UUIDs, characteristic permissions and timers.
import CoreBluetooth
import Foundation

protocol CBPeripheralManagerDelegate {}

final class CBPeripheralManager {
  static var current: CBPeripheralManager!
  var delegate: LampPublisher?
  var state: CBManagerState = .unknown
  var isAdvertising = false
  var service: CBMutableService?
  var ads: [[CBUUID]] = []
  var responses: [CBATTError.Code] = []
  init(delegate: LampPublisher, queue: DispatchQueue) {
    self.delegate = delegate
    Self.current = self
  }
  func add(_ service: CBMutableService) { self.service = service }
  func removeAllServices() { service = nil }
  func startAdvertising(_ info: [String: Any]) {
    precondition(!isAdvertising && info.count == 1)
    ads.append(info[CBAdvertisementDataServiceUUIDsKey] as! [CBUUID])
    isAdvertising = true
  }
  func stopAdvertising() { isAdvertising = false }
  func respond(to: CBATTRequest, withResult result: CBATTError.Code) { responses.append(result) }
  func started() { delegate!.peripheralManagerDidStartAdvertising(self, error: nil) }
}

struct CBATTRequest {
  var characteristic: CBCharacteristic
  var value: Data?
  var offset = 0
}

final class WKWebView {
  var decode: ((Result<Any, Error>) -> Void)?
  func callAsyncJavaScript(_ code: String, arguments: [String: Any], in frame: Any?, in world: World,
                           completionHandler: @escaping (Result<Any, Error>) -> Void) {
    precondition(code.contains("mobileAdvertisement") && (arguments["packet"] as? [UInt8])?.count == 20)
    decode = completionHandler
  }
  enum World { case page }
}

@main
enum Simulation {
  static func main() {
    let publisher = LampPublisher()
    let view = WKWebView()
    var results: [String] = []
    func send(_ op: String, _ args: [String: Any] = [:]) {
      publisher.handle(args.merging(["op": op]) { _, rhs in rhs }, from: view) { _, error in
        results.append(error ?? op)
      }
    }
    send("start")
    let radio = CBPeripheralManager.current!
    radio.state = .poweredOn
    publisher.peripheralManagerDidUpdateState(radio)
    let service = radio.service!
    let write = service.characteristics!.first! as! CBMutableCharacteristic
    precondition(write.permissions.contains(.writeEncryptionRequired) && write.properties == .write)
    publisher.peripheralManager(radio, didAdd: service, error: nil)
    precondition(results.isEmpty && radio.ads == [[service.uuid]])
    radio.started()
    precondition(results == ["start"])

    func request(_ data: [UInt8], offset: Int = 0) {
      let request = CBATTRequest(characteristic: write, value: Data(data), offset: offset)
      publisher.peripheralManager(radio, didReceiveWrite: [request])
    }
    request([0])
    request([1])
    request([0], offset: 1)
    precondition(radio.ads.count == 1)
    precondition(radio.responses == [.success, .invalidAttributeValueLength, .invalidAttributeValueLength])
    request(Array(repeating: 0, count: 20))
    view.decode?(.failure(CocoaError(.coderInvalidValue)))
    precondition(radio.responses.last == .unlikelyError && radio.ads.count == 1)

    let packet: [UInt8] = [19,255,78,0,127,109,63,101,7,5,18,52,86,1,67,0,1,0,5,0]
    let words: [UInt16] = [78,0x807f,0x2000,0x0507,0x1412,0x2157,0x2041,0x2002,0x2001]
    request(packet)
    view.decode?(.success(words.map { NSNumber(value: $0) }))
    precondition(radio.ads.last!.map(\.uuidString) == words.map { String(format: "%04X", $0) })
    request(packet)
    precondition(radio.responses.last == .writeNotPermitted)
    radio.started()
    RunLoop.main.run(until: Date().addingTimeInterval(0.5))
    precondition(radio.ads.last == [service.uuid] && radio.responses.count == 5)
    radio.started()
    precondition(radio.responses.last == .success)
    request(packet)
    send("stop")
    view.decode?(.success(words))
    precondition(!radio.isAdvertising && radio.service == nil && radio.ads.count == 3)
    precondition(radio.responses.last == .unlikelyError && results.last == "stop")

    send("open")
    let local = CBPeripheralManager.current!
    local.state = .poweredOn
    publisher.peripheralManagerDidUpdateState(local)
    precondition(results.last == "open")
    send("publish", ["words": words, "pair": false, "expiresAt": 0.0])
    precondition(local.ads.isEmpty && results.last!.contains("expired"))
    send("publish", ["words": words, "pair": false, "expiresAt": Date().timeIntervalSince1970*1000 + 5000])
    local.started()
    publisher.detach(view)
    RunLoop.main.run(until: Date().addingTimeInterval(0.5))
    precondition(!local.isAdvertising && results.last == "Advertising closed" && local.ads.count == 1)
    print("Apple direct and encrypted relay simulation passed")
  }
}
