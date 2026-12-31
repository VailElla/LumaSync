// SPDX-License-Identifier: Apache-2.0
import Foundation

// Exercise the same app-process runtime as a Bluetooth wake, without a web
// view, a CoreBluetooth manager, a simulator runtime or a physical radio.
@main enum FollowSimulation {
  static func main() {
    var retries = RelayRetries()
    precondition(retries.nextDelay() == 0.25)
    precondition(retries.nextDelay() == 0.5)
    precondition(retries.nextDelay() == 1)
    precondition(retries.nextDelay() == nil)
    retries.reset()
    precondition(retries.nextDelay() == 0.25)
    let resources = URL(fileURLWithPath: "App/web", isDirectory: true)
    let input: [UInt8] = [240, 190, 8, 1, 2, 1, 10, 1, 5, 46, 7, 18]
    let off: [UInt8] = [240, 190, 8, 1, 2, 3, 10, 0, 5, 65, 1, 108]
    let route: [String: Any] = [
      "panelGroup": 10, "direct": true, "seq": 255,
      "output": ["id": [18, 52, 86], "group": 1] as [String: Any]
    ]
    let first = FollowEngine(resources: resources)
    first.call("bind", route)
    first.call("panel", Array(input.prefix(5)), 100)
    precondition(first.call("next", 101)!.isUndefined)
    first.call("panel", Array(input.dropFirst(5)), 102)
    let job = first.call("next", 103)!.toDictionary()!
    let bytes = job["bytes"] as! [UInt8]
    precondition(bytes.count == 20 && bytes[8] == 255 && bytes[14] == 65)
    precondition(job["expires"] as? Double == 8102 && first.busy)
    first.call("lost")
    let temp = first.call("next", 104)!.toDictionary()!["bytes"] as! [UInt8]
    precondition(temp[8] == 0 && temp[14] == 70 && temp[17] == 50)
    let snapshot = first.call("snapshot")!.toString()!
    let restored = FollowEngine(resources: resources)
    restored.call("restore", snapshot)
    precondition(restored.route?["panelGroup"] as? Int == 10)
    restored.call("panel", input, 105)
    precondition(restored.call("next", 106)!.isUndefined)
    restored.call("panel", off, 107)
    let power = restored.call("next", 108)!.toDictionary()!["bytes"] as! [UInt8]
    precondition(power[14] == 66)
    precondition(restored.writeEvent() == nil && !restored.busy)
    restored.call("manual", power, true, "include", false, 8000, "relay", "")
    precondition(restored.call("next", 109)!.isObject)
    precondition(restored.writeEvent() == "published" && !restored.busy)
    let bridge = FollowEngine(resources: resources)
    let frame: [UInt8] = [240, 177, 6, 64, 10, 1, 5, 46, 1, 50]
    for replies in [true, false] {
      bridge.call("manual", frame, false, "include", replies, 8000, "", "")
      precondition(bridge.call("next", 110)!.isObject)
      if replies {
        let ack = bridge.call("response", [240, 177], "include")!.toArray() as! [UInt8]
        precondition(ack == [240, 177] && bridge.busy)
      }
      precondition(bridge.writeEvent() == "written" && !bridge.busy)
    }
    let query: [UInt8] = [240, 182, 1, 0, 216]
    let status: [UInt8] = [240, 185, 12, 2, 7, 64, 0, 1, 0, 0, 1, 0, 10, 2, 3, 69]
    bridge.call("response", Array(status.prefix(4)), "include")
    bridge.call("manual", query, false, "include", true, 8000, "", "")
    precondition(bridge.call("next", 111)!.isObject)
    precondition(bridge.writeEvent() == "written" && bridge.busy)
    let old = bridge.call("response", Array(status.dropFirst(4)), "include")!.toArray()!
    precondition(old.isEmpty && bridge.busy)
    bridge.call("response", [240, 182])
    precondition(bridge.busy)
    let head = bridge.call("response", Array(status.prefix(9)), "include")!.toArray()!
    precondition(head.isEmpty && bridge.busy)
    let reply = bridge.call("response", Array(status.dropFirst(9)), "include")!.toArray() as! [UInt8]
    precondition(reply == status && !bridge.busy)
    print("App-process follow simulation passed")
  }
}
