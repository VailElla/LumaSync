public enum ExposureMath {
  public static func effective(_ metered: UInt8, fec: Int8, cameraApplied: Bool) -> UInt8 {
    UInt8(clamping: Int32(metered) + (cameraApplied ? 0 : Int32(fec)))
  }
  public enum Step: Sendable { case tenth, third }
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
  public enum Selection: Equatable, Sendable {
    case standard(UInt8)
    case directEV(UInt8)

    /// Standard already carries the compensated energy for this shot.
    public func effective(fec: Int8, cameraApplied: Bool) -> UInt8 {
      switch self {
      case .standard(let energy): return energy
      case .directEV(let metered):
        return ExposureMath.effective(metered, fec: fec, cameraApplied: cameraApplied)
      }
    }
  }
  public static func select(standard: UInt8?, directEV: UInt8?, settings: Settings) -> Selection? {
    select(standard: standard, directEV: directEV, standardOnly: settings.standardOnly)
  }
  public static func select(standard: UInt8?, directEV: UInt8?, standardOnly: Bool = false)
    -> Selection?
  {
    if !standardOnly, let directEV { return .directEV(directEV) }
    return standard.map(Selection.standard)
  }
}

public struct TcmConverter: Sendable {
  public enum Event: Sendable {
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
  public func manual(group: String, limits: RangeLimits, settings: Settings) -> UInt8? {
    manual(
      group: group, maximum: UInt8(limits.range(settings).upperBound),
      step: settings.useThirdStops ? .third : .tenth)
  }
}
