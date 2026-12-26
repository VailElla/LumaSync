public enum CrcAlgorithms {
  public static func maxim(_ bytes: [UInt8]) -> UInt8 {
    var crc: UInt8 = 0
    for byte in bytes {
      crc ^= byte
      for _ in 0..<8 { crc = (crc >> 1) ^ (crc & 1 == 1 ? 0x8C : 0) }
    }
    return crc
  }
  public static func xmodem(_ bytes: [UInt8]) -> UInt16 {
    var crc: UInt16 = 0
    for byte in bytes {
      crc ^= UInt16(byte) << 8
      for _ in 0..<8 { crc = (crc << 1) ^ (crc & 0x8000 != 0 ? 0x1021 : 0) }
    }
    return crc
  }
  public static func modbus(_ bytes: [UInt8]) -> UInt16 {
    var crc: UInt16 = 0xFFFF
    for byte in bytes {
      crc ^= UInt16(byte)
      for _ in 0..<8 { crc = (crc >> 1) ^ (crc & 1 == 1 ? 0xA001 : 0) }
    }
    return crc
  }
}

public struct SerialBridgeV1 {
  public enum Failure: Error { case malformed, unknownCommand, length, checksum }
  public enum Frame: Equatable {
    case acknowledgement(UInt8)
    case message(command: UInt8, payload: [UInt8])
  }
  // Spec gap #2. Never assume a checksum scope for a physical device.
  public enum Scope { case includeSync, excludeSync }
  private let scope: Scope
  public init(scope: Scope) { self.scope = scope }
  private static let lengths: [UInt8: ClosedRange<Int>] = [
    0xB0: 2...4, 0xB1: 6...6, 0xB2: 6...6, 0xB3: 12...14, 0xB4: 1...4,
    0xB5: 7...8, 0xB6: 0...1, 0xB8: 9...9, 0xB9: 12...12, 0xBA: 12...12,
  ]
  private func checksum(_ bytes: [UInt8]) -> UInt8 {
    CrcAlgorithms.maxim(scope == .includeSync ? bytes : Array(bytes.dropFirst()))
  }
  public func encode(_ frame: Frame) throws -> [UInt8] {
    switch frame {
    case .acknowledgement(let cmd):
      guard Self.lengths[cmd] != nil else { throw Failure.unknownCommand }
      return [0xF0, cmd]
    case .message(let cmd, let payload):
      guard let range = Self.lengths[cmd] else { throw Failure.unknownCommand }
      guard payload.count <= 16, range.contains(payload.count) else { throw Failure.length }
      let bytes: [UInt8] = [0xF0, cmd, UInt8(payload.count)] + payload
      return bytes + [checksum(bytes)]
    }
  }
  /// Decode one complete packet. A two-byte packet is a short acknowledgement.
  public func decode(_ bytes: [UInt8]) throws -> Frame {
    guard bytes.count >= 2, bytes[0] == 0xF0 else { throw Failure.malformed }
    let cmd = bytes[1]
    guard let range = Self.lengths[cmd] else { throw Failure.unknownCommand }
    if bytes.count == 2 { return .acknowledgement(cmd) }
    let size = Int(bytes[2])
    guard size <= 16, bytes.count == size + 4, range.contains(size) else { throw Failure.length }
    guard checksum(Array(bytes.dropLast())) == bytes.last else { throw Failure.checksum }
    return .message(command: cmd, payload: Array(bytes.dropFirst(3).dropLast()))
  }
}
