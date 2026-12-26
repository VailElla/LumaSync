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
  func testD2() {
    var s = Settings()
    s.low = true
    s.overdrive = true
    let limits = RangeLimits(standardFloor: 80, available: -10...130)!
    var c = GroupController(active: ["A", "B", "C"], limits: limits, settings: s)
    c.update("A", state: .init(enabled: true, manual: 100))
    c.update("B", state: .init(enabled: false, manual: -5))
    c.update("C", state: .init(enabled: true, manual: 40))
    c.update("D", state: .init(enabled: true, manual: 20))
    XCTAssertNil(c.groups["D"])
    XCTAssertEqual(c.output(for: "A", receiver: limits), 100)
    XCTAssertEqual(
      c.output(for: "A", receiver: RangeLimits(standardFloor: 70, available: 0...90)!), 90)
    s.low = false
    c.apply(s)
    XCTAssertEqual(c.groups["A"]?.manual, 80)
    XCTAssertEqual(c.groups["B"]?.manual, -5)
    s.overdrive = false
    c.apply(s)
    XCTAssertEqual(c.groups["B"], GroupState(enabled: false, manual: 0))
    XCTAssertNil(c.output(for: "B", receiver: limits))
    XCTAssertEqual(c.groups["C"]?.manual, 40)
  }
  func testD3() {
    var history = TcmConverter()
    history.record(.main(effective: 160), group: "A")
    for event in [TcmConverter.Event.cancelled, .invalid, .preflash] {
      history.record(event, group: "A")
    }
    XCTAssertEqual(history.manual(group: "A", maximum: 130), 40)
    XCTAssertNil(history.manual(group: "B", maximum: 130))
    history.record(.main(effective: 128), group: "A")
    XCTAssertEqual(history.manual(group: "A", maximum: 130), 80)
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
  func testUpgrade() throws {
    let d = JSONDecoder()
    var s = try d.decode(Settings.self, from: Data(#"{"overdrive":true,"channel":4}"#.utf8))
    XCTAssertTrue(s.overdrive)
    XCTAssertFalse(s.low)
    XCTAssertTrue(s.modelingEnhancements)
    XCTAssertFalse(s.continuousManagement)
    XCTAssertEqual(s.ttl, .standard)
    XCTAssertEqual(s.channel, 4)
    s.ttl = .directEV
    s.radioID = 9
    XCTAssertEqual(try d.decode(Settings.self, from: JSONEncoder().encode(s)), s)
    XCTAssertFalse(Settings().overdrive)
  }
  func testPresets() {
    var p = PresetStore<Int>(capacity: 4)
    p.request(.store(1), slot: 1)
    p.request(.store(1), slot: 1)
    XCTAssertNil(p.slots[1])
    p.confirm()
    XCTAssertEqual(p.slots[1], 1)
    p.request(.store(2), slot: 1)
    p.cancel()
    p.confirm()
    XCTAssertEqual(p.slots[1], 1)
    p.request(.delete, slot: 1)
    p.selectSlot(2)
    p.confirm()
    XCTAssertEqual(p.slots[1], 1)
    p.request(.delete, slot: 1)
    p.confirm()
    XCTAssertNil(p.slots[1])
    p.request(.store(2), slot: 5)
    p.confirm()
    XCTAssertTrue(p.slots.isEmpty)
  }
}
