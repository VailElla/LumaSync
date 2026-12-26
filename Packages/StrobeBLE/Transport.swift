public protocol BLECentralTransport {
  func write(_ packet: [UInt8]) throws
}

public protocol LightingTransport {
  func setLight(targetMask: UInt8, group: UInt8, on: Bool, dim: UInt8, cct: UInt8, mode: UInt8)
    throws
  func setColor(hue: UInt16, saturation: UInt8, effect: UInt8, variant: UInt8, trigger: Bool) throws
}

public struct BridgeAdapter: LightingTransport {
  private let codec: SerialBridgeV1
  private let transport: any BLECentralTransport
  public init(codec: SerialBridgeV1, transport: any BLECentralTransport) {
    self.codec = codec
    self.transport = transport
  }
  public func setLight(
    targetMask: UInt8, group: UInt8, on: Bool, dim: UInt8, cct: UInt8, mode: UInt8
  ) throws {
    try transport.write(
      codec.encode(
        .message(command: 0xB1, payload: [targetMask, group, on ? 1 : 0, dim, cct, mode])))
  }
  public func setColor(hue: UInt16, saturation: UInt8, effect: UInt8, variant: UInt8, trigger: Bool)
    throws
  {
    try transport.write(
      codec.encode(
        .message(
          command: 0xB2,
          payload: [
            UInt8(truncatingIfNeeded: hue), UInt8(hue >> 8), saturation, effect, variant,
            trigger ? 1 : 0,
          ])))
  }
}

public final class MockBLETransport: BLECentralTransport {
  public private(set) var packets: [[UInt8]] = []
  public init() {}
  public func write(_ packet: [UInt8]) { packets.append(packet) }
}
