import StrobeBLE
import XCTest

final class BridgeTests: XCTestCase {
  func testChecksums() {
    let bytes = Array("123456789".utf8)
    XCTAssertEqual(CrcAlgorithms.maxim(bytes), 0xA1)
    XCTAssertEqual(CrcAlgorithms.xmodem(bytes), 0x31C3)
    XCTAssertEqual(CrcAlgorithms.modbus(bytes), 0x4B37)
  }
  func testBoundaries() throws {
    for scope in [SerialBridgeV1.Scope.includeSync, .excludeSync] {
      let c = SerialBridgeV1(scope: scope)
      for cmd in UInt8(0xB0)...0xB6 {
        XCTAssertEqual(try c.decode([240, cmd]), .acknowledgement(cmd))
        XCTAssertEqual(try c.encode(.acknowledgement(cmd)), [240, cmd])
      }
      for cmd: UInt8 in [0xB8, 0xB9, 0xBA] {
        XCTAssertThrowsError(try c.decode([240, cmd]))
        XCTAssertThrowsError(try c.encode(.acknowledgement(cmd)))
      }
      for (cmd, range): (UInt8, ClosedRange<Int>) in [
        (176, 2...4), (177, 6...6), (178, 6...6), (179, 12...14), (180, 1...4), (181, 7...8),
        (182, 0...1), (184, 9...9), (185, 12...12), (186, 12...12),
      ] {
        for n in 0...17 {
          let f = SerialBridgeV1.Frame.message(
            command: cmd, payload: Array(repeating: 42, count: n))
          if range.contains(n) {
            var b = try c.encode(f)
            XCTAssertEqual(try c.decode(b), f)
            b[b.count - 1] ^= 1
            XCTAssertThrowsError(try c.decode(b))
          } else {
            XCTAssertThrowsError(try c.encode(f))
          }
        }
      }
      for n in 0...255 { XCTAssertThrowsError(try c.decode([240, 177, UInt8(n)])) }
      XCTAssertThrowsError(try c.decode([]))
      XCTAssertThrowsError(try c.decode([240, 183]))
    }
  }
  func testCapturedControllerRequests() throws {
    let mock = MockBLETransport()
    let codec = SerialBridgeV1(scope: .includeSync)
    let adapter = BridgeAdapter(codec: codec, transport: mock)
    for cct: UInt8 in [46, 65] {
      try adapter.setLight(targetMask: 64, group: 10, on: true, dim: 5, cct: cct, mode: 1)
    }
    XCTAssertEqual(mock.packets, [
      [0xF0, 0xB1, 6, 64, 10, 1, 5, 46, 1, 0x32],
      [0xF0, 0xB1, 6, 64, 10, 1, 5, 65, 1, 0x70],
    ])
    let query: [UInt8] = [0xF0, 0xB6, 1, 0, 0xD8]
    XCTAssertEqual(try codec.decode(query), .message(command: 0xB6, payload: [0]))
    for bytes in mock.packets + [query] {
      XCTAssertThrowsError(try SerialBridgeV1(scope: .excludeSync).decode(bytes))
    }
  }
  func testAdapter() throws {
    let mock = MockBLETransport()
    let c = SerialBridgeV1(scope: .includeSync)
    let a = BridgeAdapter(codec: c, transport: mock)
    try a.setLight(targetMask: 1, group: 2, on: true, dim: 40, cct: 30, mode: 0)
    try a.setColor(hue: 256, saturation: 50, effect: 1, variant: 2, trigger: false)
    XCTAssertEqual(
      try c.decode(mock.packets[0]), .message(command: 177, payload: [1, 2, 1, 40, 30, 0]))
    XCTAssertEqual(
      try c.decode(mock.packets[1]), .message(command: 178, payload: [0, 1, 50, 1, 2, 0]))
  }
}
