import StrobeCore
import XCTest

final class CoreTests: XCTestCase {
  func testD1() {
    typealias S = AutoReceiveSelector
    XCTAssertEqual(S.select(standard: 1, directEV: 2), .directEV(2))
    XCTAssertEqual(S.select(standard: 1, directEV: 2, standardOnly: true), .standard(1))
    XCTAssertNil(S.select(standard: nil, directEV: 2, standardOnly: true))
    XCTAssertEqual(S.select(standard: nil, directEV: 2), .directEV(2))
    XCTAssertEqual(S.select(standard: 1, directEV: nil), .standard(1))
    XCTAssertNil(S.select(standard: nil, directEV: nil))
  }

  func testReceiverPreferenceSurvivesUpgradeIndependentlyOfTransmitProtocol() throws {
    typealias S = AutoReceiveSelector
    let decoder = JSONDecoder()
    let legacy = try decoder.decode(Settings.self, from: Data(#"{"ttl":"standard"}"#.utf8))
    XCTAssertFalse(legacy.standardOnly)
    XCTAssertFalse(legacy.useThirdStops)
    XCTAssertEqual(S.select(standard: 1, directEV: 0, settings: legacy), .directEV(0))

    let data = Data(#"{"ttl":"directEV","standardOnly":true,"radioID":9,"channel":4}"#.utf8)
    let strict = try decoder.decode(Settings.self, from: data)
    XCTAssertEqual(strict.ttl, .directEV)
    XCTAssertTrue(strict.standardOnly)
    XCTAssertEqual(strict.radioID, 9)
    XCTAssertEqual(strict.channel, 4)
    let restored = try decoder.decode(Settings.self, from: JSONEncoder().encode(strict))
    XCTAssertEqual(restored, strict)
    XCTAssertEqual(S.select(standard: 0, directEV: 1, settings: restored), .standard(0))
    XCTAssertNil(S.select(standard: nil, directEV: 1, settings: restored))
    XCTAssertNil(S.select(standard: nil, directEV: nil, settings: restored))
  }

  func testSelectionAppliesCompensationOnlyToUnadjustedDirectReadings() throws {
    let selected = try XCTUnwrap(AutoReceiveSelector.select(standard: 130, directEV: 168))
    XCTAssertEqual(selected.effective(fec: -8, cameraApplied: false), 160)
    XCTAssertEqual(selected.effective(fec: -8, cameraApplied: true), 168)
    let strict = try XCTUnwrap(
      AutoReceiveSelector.select(standard: 130, directEV: 168, standardOnly: true))
    XCTAssertEqual(strict.effective(fec: -8, cameraApplied: false), 130)
    XCTAssertEqual(strict.effective(fec: 127, cameraApplied: true), 130)
  }

  func testD2() throws {
    var s = Settings()
    s.low = true
    s.overdrive = true
    let limits = try XCTUnwrap(RangeLimits(standardFloor: 80, available: -10...130))
    let limited = try XCTUnwrap(RangeLimits(standardFloor: 70, available: 0...90))
    var c = GroupController(active: ["A", "B", "C"], limits: limits, settings: s)
    c.update("A", state: .init(enabled: true, manual: 100))
    c.update("B", state: .init(enabled: false, manual: -5))
    c.update("C", state: .init(enabled: true, manual: 40))
    c.update("D", state: .init(enabled: true, manual: 20))
    XCTAssertNil(c.groups["D"])
    XCTAssertEqual(c.output(for: "A", receiver: limits), 100)
    XCTAssertEqual(c.output(for: "A", receiver: limited), 90)
    XCTAssertEqual(c.output(for: "A", receiver: limits), 100)
    s.low = false
    c.apply(s)
    XCTAssertEqual(c.groups["A"]?.manual, 80)
    XCTAssertEqual(c.output(for: "A", receiver: limited), 70)
    XCTAssertEqual(c.output(for: "A", receiver: limits), 80)
    XCTAssertEqual(c.groups["B"]?.manual, -5)
    s.overdrive = false
    c.apply(s)
    XCTAssertEqual(c.groups["B"], GroupState(enabled: false, manual: 0))
    XCTAssertNil(c.output(for: "B", receiver: limits))
    XCTAssertEqual(c.groups["C"]?.manual, 40)
  }

  func testRangeTransitionsClampOnceAndPreserveGroupModes() throws {
    XCTAssertNil(RangeLimits(standardFloor: 80, available: 1...130))
    XCTAssertNil(RangeLimits(standardFloor: 80, available: -10...79))
    XCTAssertNil(RangeLimits(standardFloor: 80, available: -10...256))
    XCTAssertNotNil(RangeLimits(standardFloor: 255, available: 0...255))
    let limits = try XCTUnwrap(RangeLimits(standardFloor: 80, available: -10...130))
    let receiver = try XCTUnwrap(RangeLimits(standardFloor: 70, available: -2...90))
    var expanded = Settings()
    expanded.low = true
    expanded.overdrive = true
    var controller = GroupController(
      active: ["A", "B", "C", "D"], limits: limits, settings: expanded)
    controller.update("A", state: .init(enabled: true, manual: .min))
    controller.update("B", state: .init(enabled: true, manual: .max))
    controller.update("C", state: .init(enabled: true, manual: nil))
    controller.update("D", state: .init(enabled: false, manual: 100))
    XCTAssertEqual(controller.output(for: "A", receiver: receiver), -2)
    XCTAssertEqual(controller.output(for: "B", receiver: receiver), 90)
    XCTAssertEqual(controller.output(for: "A", receiver: limits), -10)
    XCTAssertEqual(controller.output(for: "B", receiver: limits), 130)

    controller.apply(Settings())
    XCTAssertEqual(controller.groups["A"], GroupState(enabled: true, manual: 0))
    XCTAssertEqual(controller.groups["B"], GroupState(enabled: true, manual: 80))
    XCTAssertEqual(controller.groups["C"], GroupState(enabled: true, manual: nil))
    XCTAssertEqual(controller.groups["D"], GroupState(enabled: false, manual: 80))
    XCTAssertEqual(controller.output(for: "B", receiver: receiver), 70)
    XCTAssertNil(controller.output(for: "C", receiver: limits))
    XCTAssertNil(controller.output(for: "D", receiver: limits))

    let clamped = controller.groups
    controller.apply(expanded)
    expanded.standardOnly = true
    controller.apply(expanded)
    XCTAssertEqual(controller.settings, expanded)
    XCTAssertEqual(controller.groups, clamped)
    XCTAssertEqual(controller.output(for: "B", receiver: limits), 80)
  }

  func testD3() {
    var history = TcmConverter()
    history.record(.main(effective: 160), group: "A")
    for event in [TcmConverter.Event.cancelled, .invalid, .preflash] {
      history.record(event, group: "A")
    }
    XCTAssertEqual(history.manual(group: "A", maximum: 130), 40)
    XCTAssertNil(history.manual(group: "B", maximum: 130))
    history.record(.main(effective: 112), group: "B")
    XCTAssertEqual(history.manual(group: "A", maximum: 130), 40)
    history.record(.main(effective: 128), group: "A")
    XCTAssertEqual(history.manual(group: "A", maximum: 130), 80)
    XCTAssertEqual(history.manual(group: "B", maximum: 80), 80)
    XCTAssertEqual(history.manual(group: "B", maximum: 130), 100)
  }
  func testOverdriveClampsEachReceiverWithoutChangingTheGroup() throws {
    var settings = Settings()
    settings.overdrive = true
    let extended = try XCTUnwrap(RangeLimits(standardFloor: 80, available: -10...130))
    let standard = try XCTUnwrap(RangeLimits(standardFloor: 80, available: 0...80))
    var controller = GroupController(active: ["A"], limits: extended, settings: settings)
    controller.update("A", state: .init(enabled: true, manual: -5))
    XCTAssertEqual(controller.output(for: "A", receiver: standard), 0)
    XCTAssertEqual(controller.output(for: "A", receiver: extended), -5)
    XCTAssertEqual(controller.groups["A"]?.manual, -5)
    settings.overdrive = false
    controller.apply(settings)
    XCTAssertEqual(controller.output(for: "A", receiver: extended), 0)
    settings.overdrive = true
    controller.apply(settings)
    XCTAssertEqual(controller.groups["A"], GroupState(enabled: true, manual: 0))
    XCTAssertEqual(controller.output(for: "A", receiver: extended), 0)
  }

  func testTCMUsesOnlyEffectiveMainEnergyAndCurrentProfile() {
    var history = TcmConverter()
    history.record(.preflash, group: "A")
    XCTAssertNil(history.manual(group: "A", maximum: 130))
    let effective = ExposureMath.effective(180, fec: 8, cameraApplied: false)
    history.record(.main(effective: effective), group: "A")
    history.record(.main(effective: 0), group: "B")
    history.record(.cancelled, group: "A")
    XCTAssertEqual(history.manual(group: "A", maximum: 4, step: .third), 4)
    XCTAssertEqual(history.manual(group: "A", maximum: 80, step: .third), 7)
    XCTAssertEqual(history.manual(group: "A", maximum: 80), 5)
    XCTAssertEqual(history.manual(group: "B", maximum: 130), 130)
    XCTAssertNil(AutoReceiveSelector.select(standard: nil, directEV: nil))
  }

  func testTCMUsesRestoredStepAndCurrentRangeWithoutChangingHistory() throws {
    let decoder = JSONDecoder()
    let saved = try decoder.decode(Settings.self, from: Data(#"{"third":true}"#.utf8))
    var settings = try decoder.decode(Settings.self, from: JSONEncoder().encode(saved))
    XCTAssertTrue(settings.useThirdStops)
    let limits = try XCTUnwrap(RangeLimits(standardFloor: 80, available: -10...130))
    var history = TcmConverter()
    XCTAssertNil(history.manual(group: "A", limits: limits, settings: settings))
    history.record(.main(effective: 124), group: "A")
    XCTAssertEqual(history.manual(group: "A", limits: limits, settings: settings), 80)
    settings.low = true
    XCTAssertEqual(history.manual(group: "A", limits: limits, settings: settings), 87)
    settings.useThirdStops = false
    XCTAssertEqual(history.manual(group: "A", limits: limits, settings: settings), 85)
  }

  func testExposure() {
    for m in UInt8.min...UInt8.max {
      for f in Int8.min...Int8.max {
        XCTAssertEqual(
          ExposureMath.effective(m, fec: f, cameraApplied: false), UInt8(clamping: Int(m) + Int(f)))
        XCTAssertEqual(ExposureMath.effective(m, fec: f, cameraApplied: true), m)
      }
    }
    for (b, m): (UInt8, UInt8) in [
      (255, 0), (192, 0), (160, 40), (128, 80), (112, 100), (88, 130), (0, 130),
    ] {
      XCTAssertEqual(ExposureMath.manual(b, maximum: 130), m)
    }
    XCTAssertEqual(ExposureMath.manual(190, maximum: 80, step: .third), 3)
    XCTAssertEqual(ExposureMath.manual(188, maximum: 80, step: .third), 7)
    XCTAssertEqual(ExposureMath.manual(188, maximum: 6, step: .third), 6)
  }

  func testEveryManualInputAndProfileCeilingAgainstNearestGrid() {
    // Search the legal grid in eighths of a tenth. On a tie, prefer lower power.
    let levels = (0...240).reversed()
    let grid = levels.filter { [0, 3, 7].contains($0 % 10) }
    for energy in UInt8.min...UInt8.max {
      let target = (192 - Int(energy)) * 10
      let tenths = levels.min { abs($0 * 8 - target) < abs($1 * 8 - target) }!
      let thirds = grid.min { abs($0 - tenths) < abs($1 - tenths) }!
      for maximum in UInt8.min...UInt8.max {
        XCTAssertEqual(
          ExposureMath.manual(energy, maximum: maximum), min(UInt8(tenths), maximum),
          "energy=\(energy) maximum=\(maximum)")
        XCTAssertEqual(
          ExposureMath.manual(energy, maximum: maximum, step: .third), min(UInt8(thirds), maximum),
          "energy=\(energy) maximum=\(maximum)")
      }
    }
  }

  func testUpgrade() throws {
    let d = JSONDecoder()
    XCTAssertThrowsError(try d.decode(Settings.self, from: Data(#"{"standardOnly":1}"#.utf8)))
    let defaults = Settings()
    XCTAssertFalse(defaults.low)
    XCTAssertFalse(defaults.overdrive)
    XCTAssertEqual(defaults.ttl, .standard)
    XCTAssertEqual(try d.decode(Settings.self, from: Data("{}".utf8)), defaults)
    var s = try d.decode(Settings.self, from: Data(#"{"overdrive":true,"channel":4}"#.utf8))
    XCTAssertTrue(s.overdrive)
    XCTAssertFalse(s.low)
    XCTAssertTrue(s.modelingEnhancements)
    XCTAssertFalse(s.continuousManagement)
    XCTAssertEqual(s.ttl, .standard)
    XCTAssertEqual(s.channel, 4)
    s.ttl = .directEV
    s.radioID = 9
    s.low = true
    s.modelingEnhancements = false
    s.continuousManagement = true
    XCTAssertEqual(try d.decode(Settings.self, from: JSONEncoder().encode(s)), s)
  }

  func testPresetConfirmationIsBoundToOneRequest() throws {
    var store = PresetStore<Int>(capacity: 4)
    let first = try XCTUnwrap(store.request(.store(1), slot: 1))
    let repeated = try XCTUnwrap(store.request(.store(1), slot: 1))
    XCTAssertTrue(store.slots.isEmpty)
    XCTAssertFalse(store.confirm(first))
    XCTAssertTrue(store.slots.isEmpty)
    XCTAssertTrue(store.confirm(repeated))
    XCTAssertFalse(store.confirm(repeated))
    XCTAssertEqual(store.slots[1], 1)

    var other = PresetStore<Int>(capacity: 4)
    let unrelated = try XCTUnwrap(other.request(.store(2), slot: 1))
    let overwrite = try XCTUnwrap(store.request(.store(2), slot: 1))
    XCTAssertFalse(store.confirm(unrelated))
    XCTAssertEqual(store.slots[1], 1)
    XCTAssertTrue(store.confirm(overwrite))
    XCTAssertEqual(store.slots[1], 2)

    let replaced = try XCTUnwrap(store.request(.store(3), slot: 1))
    let deletion = try XCTUnwrap(store.request(.delete, slot: 1))
    XCTAssertFalse(store.confirm(replaced))
    XCTAssertEqual(store.slots[1], 2)
    store.selectSlot(1)
    XCTAssertTrue(store.confirm(deletion))
    XCTAssertTrue(store.slots.isEmpty)
  }

  func testCancelledAndInvalidPresetRequestsCannotAffectLaterWrites() throws {
    var store = PresetStore<Int>(capacity: 4)
    let initial = try XCTUnwrap(store.request(.store(1), slot: 1))
    XCTAssertTrue(store.confirm(initial))
    let cancelled = try XCTUnwrap(store.request(.store(2), slot: 1))
    store.cancel()
    XCTAssertFalse(store.confirm(cancelled))
    let deletion = try XCTUnwrap(store.request(.delete, slot: 1))
    store.selectSlot(2)
    XCTAssertFalse(store.confirm(deletion))
    let next = try XCTUnwrap(store.request(.store(3), slot: 2))
    XCTAssertFalse(store.confirm(deletion))
    XCTAssertEqual(store.slots, [1: 1])
    XCTAssertTrue(store.confirm(next))
    for invalid in [Int.min, 0, 5, Int.max] {
      let pending = try XCTUnwrap(store.request(.delete, slot: 1))
      XCTAssertNil(store.request(.store(4), slot: invalid))
      XCTAssertFalse(store.confirm(pending))
    }
    XCTAssertEqual(store.slots, [1: 1, 2: 3])
  }

  func testConcurrentSnapshotsKeepIndependentGroupsHistoryAndPresets() async throws {
    let limits = try XCTUnwrap(RangeLimits(standardFloor: 80, available: -10...130))
    var controller = GroupController(active: ["A"], limits: limits)
    controller.update("A", state: .init(enabled: true, manual: 40))
    var history = TcmConverter()
    history.record(.main(effective: 160), group: "A")
    var presets = PresetStore<GroupState>()
    let original = try XCTUnwrap(presets.request(.delete, slot: 1))

    typealias Snapshot = (Int, GroupController, TcmConverter, PresetStore<GroupState>)
    await withTaskGroup(of: Snapshot.self) { tasks in
      for level in 0..<16 {
        tasks.addTask { [controller, history, presets] in
          var groups = controller
          var shots = history
          var store = presets
          let state = GroupState(enabled: true, manual: level)
          groups.update("A", state: state)
          shots.record(.main(effective: UInt8(192 - level * 8)), group: "A")
          if let confirmation = store.request(.store(state), slot: 1) {
            store.confirm(confirmation)
          }
          return (level, groups, shots, store)
        }
      }
      for await (level, groups, shots, store) in tasks {
        XCTAssertEqual(groups.output(for: "A", receiver: limits), level)
        XCTAssertEqual(shots.manual(group: "A", maximum: 160), UInt8(level * 10))
        XCTAssertEqual(store.slots[1]?.manual, level)
      }
    }
    XCTAssertEqual(controller.groups["A"]?.manual, 40)
    XCTAssertEqual(history.manual(group: "A", maximum: 160), 40)
    XCTAssertTrue(presets.confirm(original))
    XCTAssertTrue(presets.slots.isEmpty)
  }
}
