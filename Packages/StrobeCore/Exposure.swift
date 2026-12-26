public enum ExposureMath {
  public static func effective(_ metered: UInt8, fec: Int8, cameraApplied: Bool) -> UInt8 {
    UInt8(clamping: Int32(metered) + (cameraApplied ? 0 : Int32(fec)))
  }
  public enum Step { case tenth, third }
  public static func manual(_ effective: UInt8, maximum: UInt8, step: Step = .tenth) -> UInt8 {
    let m = max(0, ((192 - Int32(effective)) * 10 + 4) / 8)
    var rounded = m
    if step == .third {
      // Resolve the midpoint (5) toward lower power, then apply the profile floor.
      let positions: [Int32] = [0, 0, 3, 3, 3, 7, 7, 7, 7, 10]
      rounded = m / 10 * 10 + positions[Int(m % 10)]
    }
    return UInt8(min(Int32(maximum), rounded))
  }
}

/// Select once per shot and group, without consulting conversion history.
public enum AutoReceiveSelector {
  public enum Selection: Equatable { case standard(UInt8), directEV(UInt8) }
  public static func select(standard: UInt8?, directEV: UInt8?, standardOnly: Bool = false)
    -> Selection?
  {
    if !standardOnly, let directEV { return .directEV(directEV) }
    return standard.map(Selection.standard)
  }
}

public struct TcmConverter {
  public enum Event {
    case cancelled, preflash, invalid
    case main(effective: UInt8)
  }
  private var lastMain: [String: UInt8] = [:]
  public init() {}
  public mutating func record(_ event: Event, group: String) {
    if case .main(let value) = event { lastMain[group] = value }
  }
  /// Nil leaves fallback policy to the profile.
  public func manual(group: String, maximum: UInt8, step: ExposureMath.Step = .tenth) -> UInt8? {
    lastMain[group].map { ExposureMath.manual($0, maximum: maximum, step: step) }
  }
}
