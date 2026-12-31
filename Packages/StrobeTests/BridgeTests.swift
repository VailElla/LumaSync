import StrobeBLE
import XCTest

final class BridgeTests: XCTestCase {
  private let scopes: [SerialBridgeV1.Scope] = [.includeSync, .excludeSync]

  func testChecksums() {
    let bytes = Array("123456789".utf8)
    XCTAssertEqual(CrcAlgorithms.maxim(bytes), 0xA1)
    XCTAssertEqual(CrcAlgorithms.xmodem(bytes), 0x31C3)
    XCTAssertEqual(CrcAlgorithms.modbus(bytes), 0x4B37)
  }
  func testBoundaries() throws {
    for scope in scopes {
      let c = SerialBridgeV1(scope: scope)
      for cmd in UInt8(0xB0)...0xB6 {
        XCTAssertEqual(try c.decode([0xF0, cmd]), .acknowledgement(cmd))
        XCTAssertEqual(try c.encode(.acknowledgement(cmd)), [0xF0, cmd])
      }
      for cmd: UInt8 in [0xB8, 0xB9, 0xBA] {
        XCTAssertThrowsError(try c.decode([0xF0, cmd]))
        XCTAssertThrowsError(try c.encode(.acknowledgement(cmd)))
      }
      for (cmd, range): (UInt8, ClosedRange<Int>) in [
        (0xB0, 2...4), (0xB1, 6...6), (0xB2, 6...6), (0xB3, 12...14), (0xB4, 1...4),
        (0xB5, 7...8), (0xB6, 0...1), (0xB8, 9...9), (0xB9, 12...12), (0xBA, 12...12),
      ] {
        for n in 0...255 {
          let body = [UInt8](repeating: 1, count: n)
          let f = SerialBridgeV1.Frame.message(command: cmd, payload: body)
          if range.contains(n) {
            var b = try c.encode(f)
            XCTAssertEqual(try c.decode(b), f)
            if cmd <= 0xB6 {
              XCTAssertEqual(try c.encodeRequest(command: cmd, payload: body), b)
            } else {
              XCTAssertThrowsError(try c.encodeRequest(command: cmd, payload: body))
            }
            XCTAssertThrowsError(try c.decode(Array(b.dropLast())))
            XCTAssertThrowsError(try c.decode(b + [0]))
            b[b.count - 1] ^= 1
            XCTAssertThrowsError(try c.decode(b))
          } else {
            XCTAssertThrowsError(try c.encode(f))
            // A complete packet with a valid CRC still needs a legal command length.
            var b: [UInt8] = [0xF0, cmd, UInt8(n)] + body
            b.append(CrcAlgorithms.maxim(scope == .includeSync ? b : Array(b.dropFirst())))
            XCTAssertThrowsError(try c.decode(b)) {
              XCTAssertEqual($0 as? SerialBridgeV1.Failure, .length)
            }
          }
        }
      }
      for bytes: [UInt8] in [[], [0xF0], [0, 0xB1], [0xF0, 0xB7], [0xF0, 0xB1, 6]] {
        XCTAssertThrowsError(try c.decode(bytes))
      }
    }
  }
  func testTimelineRequestLimitsPreserveRawFrames() throws {
    let codec = SerialBridgeV1(scope: .includeSync)
    let step = [UInt8](repeating: 0, count: 11)
    for (cmd, body): (UInt8, [UInt8]) in [
      (0xB3, [16] + step), (0xB4, [5]), (0xB4, [1, 0, 1, 17]),
    ] {
      let frame = SerialBridgeV1.Frame.message(command: cmd, payload: body)
      XCTAssertEqual(try codec.decode(codec.encode(frame)), frame)
      XCTAssertThrowsError(try codec.encodeRequest(command: cmd, payload: body))
    }
    for cmd: UInt8 in [0xB3, 0xB4] {
      XCTAssertThrowsError(try codec.encodeRequest(command: cmd, payload: []))
    }
    _ = try codec.encodeRequest(command: 0xB3, payload: [15] + step)
    _ = try codec.encodeRequest(command: 0xB4, payload: [4, 0, 1, 16])
  }

  func testOnlyMatchingReceiptsAndCheckedStatusAnswerRequests() throws {
    for scope in scopes {
      let codec = SerialBridgeV1(scope: scope)
      for command in UInt8(0xB0)...0xB6 {
        for ack in UInt8(0xB0)...0xB6 {
          let reply = try codec.decodeReply([0xF0, ack], for: command)
          XCTAssertEqual(reply, command == ack && command != 0xB6 ? .acknowledgement(ack) : nil)
        }
      }
      let status: [UInt8] = [
        0xF0, 0xB9, 12, 2, 7, 64, 0, 1, 0, 0, 1, 0, 10, 2, 3, scope == .includeSync ? 0x45 : 0x19,
      ]
      XCTAssertEqual(try codec.decodeReply(status, for: 0xB6), try codec.decode(status))
      XCTAssertNil(try codec.decodeReply(status, for: 0xB1))
      XCTAssertThrowsError(try codec.decodeReply(status, for: 0xB9))
      XCTAssertThrowsError(try codec.decodeReply([0xF0, 0xB9], for: 0xB6))
      XCTAssertThrowsError(try codec.decodeReply(Array(status.dropLast()) + [0], for: 0xB6))
      let echo = try codec.encode(.message(command: 0xBA, payload: Array(repeating: 0, count: 12)))
      XCTAssertNil(try codec.decodeReply(echo, for: 0xB6))
      let raw: [UInt8] = [255, 254, 253, 252, 251, 250]
      let light = try codec.encodeRequest(command: 0xB1, payload: raw)
      XCTAssertEqual(try codec.decode(light), .message(command: 0xB1, payload: raw))
      XCTAssertNil(try codec.decodeReply(light, for: 0xB1))
    }
  }
  func testTelemetryFieldLimitsAfterChecksumValidation() throws {
    for scope in scopes {
      let codec = SerialBridgeV1(scope: scope)
      for (command, length, field, limit): (UInt8, Int, Int, UInt8) in [
        (0xB8, 9, 1, 1), (0xB9, 12, 7, 16), (0xBA, 12, 0, 15),
      ] {
        for value in [limit, limit + 1, UInt8.max] {
          var payload = [UInt8](repeating: 0, count: length)
          payload[field] = value
          let frame = SerialBridgeV1.Frame.message(command: command, payload: payload)
          let bytes = try codec.encode(frame)
          if value <= limit || (command == 0xBA && value == 0xFF) {
            XCTAssertEqual(try codec.decode(bytes), frame)
          } else {
            XCTAssertThrowsError(try codec.decodeReply(bytes, for: 0xB6)) {
              XCTAssertEqual($0 as? SerialBridgeV1.Failure, .malformed)
            }
          }
        }
      }
    }
  }

  func testTelemetryChecksumScopes() throws {
    // Offline B9 example from the transport spec. An ACK alone cannot supply status.
    let status: [UInt8] = [2, 7, 64, 0, 1, 0, 0, 1, 0, 10, 2, 3]
    let body: [UInt8] = [0xF0, 0xB9, 12] + status
    let frame = SerialBridgeV1.Frame.message(command: 0xB9, payload: status)
    let included = SerialBridgeV1(scope: .includeSync)
    let excluded = SerialBridgeV1(scope: .excludeSync)
    XCTAssertEqual(try included.decode(body + [0x45]), frame)
    XCTAssertEqual(try excluded.decode(body + [0x19]), frame)
    XCTAssertThrowsError(try included.decode(body + [0x19]))
    XCTAssertThrowsError(try excluded.decode(body + [0x45]))
    XCTAssertThrowsError(try excluded.decode([0] + body.dropFirst() + [0x19]))
  }
  func testRawLightFieldsSurviveFraming() throws {
    // Raw B1 bytes can include unknown power and group codes, or another sync byte.
    let fields: [UInt8] = [0x80, 0xFF, 2, 0, 0xF0, 0xFE]
    let frame = SerialBridgeV1.Frame.message(command: 0xB1, payload: fields)
    for (scope, crc): (SerialBridgeV1.Scope, UInt8) in [(.includeSync, 0xD5), (.excludeSync, 0x75)] {
      let codec = SerialBridgeV1(scope: scope)
      let bytes: [UInt8] = [0xF0, 0xB1, 6] + fields + [crc]
      XCTAssertEqual(try codec.encode(frame), bytes)
      XCTAssertEqual(try codec.decode(bytes), frame)
      // An oversized payload must never wrap its length down to six.
      let oversized = Array(repeating: UInt8(0), count: 256) + fields
      XCTAssertThrowsError(try codec.encode(.message(command: 0xB1, payload: oversized)))
    }
  }
  func testCapturedControllerRequests() throws {
    let mock = MockBLETransport()
    let codec = SerialBridgeV1(scope: .includeSync)
    let adapter = BridgeAdapter(codec: codec, transport: mock)
    for cct: UInt8 in [46, 65] {
      try adapter.setLight(targetMask: 64, group: 10, on: true, dim: 5, cct: cct, mode: 1)
    }
    XCTAssertEqual(
      mock.packets,
      [
        [0xF0, 0xB1, 6, 64, 10, 1, 5, 46, 1, 0x32],
        [0xF0, 0xB1, 6, 64, 10, 1, 5, 65, 1, 0x70],
      ])
    let query: [UInt8] = [0xF0, 0xB6, 1, 0, 0xD8]
    XCTAssertEqual(try codec.decode(query), .message(command: 0xB6, payload: [0]))
    for bytes in mock.packets + [query] {
      XCTAssertThrowsError(try SerialBridgeV1(scope: .excludeSync).decode(bytes))
    }
  }
  func testWhiteLightPowerIsIndependentOfBrightnessAndAddress() throws {
    for scope in scopes {
      let mock = MockBLETransport()
      let codec = SerialBridgeV1(scope: scope)
      let adapter = BridgeAdapter(codec: codec, transport: mock)
      for on in [true, false] {
        for dim in UInt8(0)...100 {
          try adapter.setLight(targetMask: 64, group: 0x50, on: on, dim: dim, cct: 46, mode: 1)
          XCTAssertEqual(
            try codec.decode(XCTUnwrap(mock.packets.last)),
            .message(command: 0xB1, payload: [64, 0x50, on ? 1 : 0, dim, 46, 1]))
        }
      }
      XCTAssertEqual(mock.packets.count, 202)
    }
  }

  func testWriteFailurePropagatesWithoutRetryingAnotherScope() {
    final class RejectingTransport: BLECentralTransport {
      enum Failure: Error { case disconnected }
      var writes = 0
      func write(_ packet: [UInt8]) throws {
        writes += 1
        throw Failure.disconnected
      }
    }
    let transport = RejectingTransport()
    let adapter = BridgeAdapter(codec: .init(scope: .includeSync), transport: transport)
    XCTAssertThrowsError(
      try adapter.setLight(targetMask: 64, group: 10, on: false, dim: 5, cct: 46, mode: 1)
    ) { XCTAssertEqual($0 as? RejectingTransport.Failure, .disconnected) }
    XCTAssertEqual(transport.writes, 1)
  }
  func testColorBoundsBeforeWriting() throws {
    for scope in scopes {
      let mock = MockBLETransport()
      let codec = SerialBridgeV1(scope: scope)
      let adapter = BridgeAdapter(codec: codec, transport: mock)
      for hue: UInt16 in [0, 255, 256, 360] {
        try adapter.setColor(hue: hue, saturation: 255, effect: 0, variant: 0, trigger: false)
        XCTAssertEqual(
          try codec.decode(XCTUnwrap(mock.packets.last)),
          .message(command: 0xB2, payload: [UInt8(hue & 255), UInt8(hue >> 8), 255, 0, 0, 0]))
      }
      try adapter.setColor(hue: 256, saturation: 50, effect: 1, variant: 2, trigger: true)
      XCTAssertEqual(
        try codec.decode(XCTUnwrap(mock.packets.last)),
        .message(command: 0xB2, payload: [0, 1, 50, 1, 2, 1]))
      for hue: UInt16 in [361, .max] {
        XCTAssertThrowsError(
          try adapter.setColor(hue: hue, saturation: 50, effect: 1, variant: 0, trigger: true))
      }
      XCTAssertEqual(mock.packets.count, 5)
    }
  }
  func testAdapterUsesSelectedChecksumScope() throws {
    // Synthetic B2 fixture from the transport spec. The hue is little-endian.
    for (scope, crc): (SerialBridgeV1.Scope, UInt8) in [(.includeSync, 0x7E), (.excludeSync, 0xDE)] {
      let mock = MockBLETransport()
      let adapter = BridgeAdapter(codec: SerialBridgeV1(scope: scope), transport: mock)
      try adapter.setColor(hue: 256, saturation: 50, effect: 1, variant: 2, trigger: false)
      XCTAssertEqual(mock.packets, [[0xF0, 0xB2, 6, 0, 1, 50, 1, 2, 0, crc]])
    }
  }
}
