public struct Settings: Codable, Equatable, Sendable {
  public enum TTL: String, Codable, Sendable { case standard, directEV }
  public var low = false
  public var overdrive = false
  public var ttl = TTL.standard
  /// Receiver preference, independent of the transmit protocol.
  public var standardOnly = false
  public var useThirdStops = false
  public var modelingEnhancements = true
  public var continuousManagement = false
  public var radioID: Int?
  public var channel: Int?
  public init() {}
  private enum CodingKeys: String, CodingKey {
    case low, overdrive, ttl, standardOnly
    case useThirdStops = "third"
    case modelingEnhancements, continuousManagement, radioID, channel
  }
  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    low = try c.decodeIfPresent(Bool.self, forKey: .low) ?? low
    overdrive = try c.decodeIfPresent(Bool.self, forKey: .overdrive) ?? overdrive
    ttl = try c.decodeIfPresent(TTL.self, forKey: .ttl) ?? ttl
    standardOnly = try c.decodeIfPresent(Bool.self, forKey: .standardOnly) ?? standardOnly
    useThirdStops = try c.decodeIfPresent(Bool.self, forKey: .useThirdStops) ?? useThirdStops
    modelingEnhancements =
      try c.decodeIfPresent(Bool.self, forKey: .modelingEnhancements) ?? modelingEnhancements
    continuousManagement =
      try c.decodeIfPresent(Bool.self, forKey: .continuousManagement) ?? continuousManagement
    radioID = try c.decodeIfPresent(Int.self, forKey: .radioID)
    channel = try c.decodeIfPresent(Int.self, forKey: .channel)
  }
}

/// Signed tenths below full power. Negative values represent overdrive.
public struct RangeLimits: Sendable {
  public let standardFloor: UInt8
  public let available: ClosedRange<Int>
  public init?(standardFloor: UInt8, available: ClosedRange<Int>) {
    guard available.contains(0), available.contains(Int(standardFloor)),
      available.upperBound <= Int(UInt8.max)
    else { return nil }
    self.standardFloor = standardFloor
    self.available = available
  }
  public func range(_ settings: Settings) -> ClosedRange<Int> {
    (settings.overdrive ? available.lowerBound : 0)...(settings.low
      ? available.upperBound : Int(standardFloor))
  }
  public func clamp(_ level: Int, settings: Settings) -> Int {
    let bounds = range(settings)
    return min(bounds.upperBound, max(bounds.lowerBound, level))
  }
}

public struct GroupState: Equatable, Codable, Sendable {
  public var enabled: Bool
  public var manual: Int?
  public init(enabled: Bool, manual: Int?) {
    self.enabled = enabled
    self.manual = manual
  }
}

public struct GroupController: Sendable {
  public private(set) var groups: [String: GroupState] = [:]
  public private(set) var settings: Settings
  public let active: Set<String>
  public let limits: RangeLimits
  public init(active: Set<String>, limits: RangeLimits, settings: Settings = Settings()) {
    self.active = active
    self.limits = limits
    self.settings = settings
  }
  private func clamped(_ state: GroupState) -> GroupState {
    var next = state
    next.manual = state.manual.map { limits.clamp($0, settings: settings) }
    return next
  }
  public mutating func update(_ group: String, state: GroupState) {
    guard active.contains(group) else { return }
    groups[group] = clamped(state)
  }
  public mutating func apply(_ settings: Settings) {
    let previous = self.settings
    self.settings = settings
    guard previous.low != settings.low || previous.overdrive != settings.overdrive else { return }
    groups = groups.mapValues(clamped)
  }
  public func output(for group: String, receiver: RangeLimits) -> Int? {
    guard let state = groups[group], state.enabled, let level = state.manual else { return nil }
    return receiver.clamp(level, settings: settings)
  }
}

public struct PresetStore<Value> {
  public enum Action {
    case store(Value)
    case delete
  }
  /// Identity ties a confirmation control to exactly one request, even for repeated taps.
  public final class Confirmation: Sendable {
    fileprivate init() {}
  }
  public private(set) var slots: [Int: Value] = [:]
  private var pending: (slot: Int, action: Action, confirmation: Confirmation)?
  private let capacity: Int?
  public init(capacity: Int? = nil) { self.capacity = capacity }
  /// Capture the returned identity when presenting the separate confirmation control.
  public mutating func request(_ action: Action, slot: Int) -> Confirmation? {
    cancel()
    guard slot > 0, slot <= (capacity ?? Int.max) else { return nil }
    let confirmation = Confirmation()
    pending = (slot, action, confirmation)
    return confirmation
  }
  public mutating func cancel() { pending = nil }
  public mutating func selectSlot(_ slot: Int) { if pending?.slot != slot { cancel() } }
  /// Stale confirmations leave any newer request pending.
  @discardableResult
  public mutating func confirm(_ confirmation: Confirmation) -> Bool {
    guard let pending, pending.confirmation === confirmation else { return false }
    cancel()
    switch pending.action {
    case .store(let value): slots[pending.slot] = value
    case .delete: slots.removeValue(forKey: pending.slot)
    }
    return true
  }
}

extension PresetStore.Action: Sendable where Value: Sendable {}
extension PresetStore: Sendable where Value: Sendable {}
