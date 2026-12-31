public protocol BLECentralTransport {
  func write(_ packet: [UInt8]) throws
}

public protocol LightingTransport {
  /// B1 uses controller bytes. Zero brightness leaves the power bit independent.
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
    let payload: [UInt8] = [targetMask, group, on ? 1 : 0, dim, cct, mode]
    try transport.write(codec.encodeRequest(command: 0xB1, payload: payload))
  }
  public func setColor(hue: UInt16, saturation: UInt8, effect: UInt8, variant: UInt8, trigger: Bool)
    throws
  {
    // The typed editor accepts degrees. Raw frame construction preserves
    // both bytes for custom controllers.
    guard hue <= 360 else { throw SerialBridgeV1.Failure.malformed }
    let payload: [UInt8] = [
      UInt8(truncatingIfNeeded: hue), UInt8(hue >> 8), saturation, effect, variant,
      trigger ? 1 : 0,
    ]
    try transport.write(codec.encodeRequest(command: 0xB2, payload: payload))
  }
}

public final class MockBLETransport: BLECentralTransport {
  public private(set) var packets: [[UInt8]] = []
  public init() {}
  public func write(_ packet: [UInt8]) { packets.append(packet) }
}
