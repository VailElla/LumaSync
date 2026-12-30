// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import "../App/web/engine.js";
import "../App/web/core.js";
import "../App/web/wire.js";

const messages = [];
globalThis.AndroidBridge = {
  postMessage: (text) => messages.push(JSON.parse(text)),
};
globalThis.window = { AndroidBridge };
await import("../App/web/transport.js");
await globalThis.lumaReady;

// Only the two B1 requests and the one-byte B6 query are hardware observations.
// The alternate CRCs and all remaining rows are synthetic framing fixtures.
const vectors = [
  ["F0B002074050", 0xf6],
  ["F0B106400A01052E0132", 0x92],
  ["F0B106400A0105410170", 0xd0],
  ["F0B2060001320102007E", 0xde],
  ["F0B30C00400A01052E00013264000336", 0x6a],
  ["F0B4010097", 0xe6],
  ["F0B50714006441052E011B", 0xb4],
  ["F0B60025", 0xa8],
  ["F0B60100D8", 0xa9],
  ["F0B8090201400A644114000140", 0xb6],
  ["F0B90C0207400001000001000A020345", 0x19],
  ["F0BA0CFF400A01052E000132010203FE", 0xa2],
];

for (const scope of ["include", "exclude"]) {
  test(scope + " · injected host writes, ACKs and fragmented telemetry", async () => {
    const link = new Lighting.Link(() => {});
    await link.connect({ kind: "ble", profile: "Bridge", scope,
      service: "fec0", write: "fec7", notify: "fec8" });
    link.event({ type: "ready" });
    const codec = link.codec;
    const other = new Wire.SerialBridgeV1(scope === "include" ? "exclude" : "include");
    const stream = new Wire.ResponseStream(codec);
    for (const [hex, alternate] of vectors) {
      const frame = Wire.parse(hex);
      if (scope === "exclude") frame[frame.length - 1] = alternate;
      const cmd = frame[1], body = frame.slice(3, -1);
      assert.deepEqual(codec.encode(cmd, body), frame);
      assert.throws(() => other.decode(frame));
      const packet = codec.decode(frame);
      assert.deepEqual(packet.payload, body);
      const prefix = frame.slice(0, 2);
      if (cmd <= 0xb6) {
        await link.send(frame);
        assert.equal(messages.at(-1).hex, Wire.hex(frame));
        assert.deepEqual(stream.push([240]), []);
        assert.deepEqual(stream.push([cmd]), [{ cmd, ack: true }]);
        await assert.rejects(link.send(prefix));
      } else {
        assert.throws(() => codec.decode(prefix));
        await assert.rejects(link.send(frame));
        assert.deepEqual(stream.push(prefix), []);
        assert.deepEqual(stream.push(frame.slice(2)), [packet]);
        if (cmd === 0xb8) assert.equal(packet.info.pulseMs, 100);
        if (cmd === 0xb9) assert.equal(packet.info.seq, 3);
        if (cmd === 0xba) assert.equal(packet.info.hue, 256);
      }
    }
    const raw = [255, 254, 253, 252, 251, 250];
    assert.deepEqual(codec.decode(codec.encode(177, raw)).info, {
      targetMask: 255, chGrp: 254, powerOn: 253, dim: 252, cct: 251, mode: 250,
    });
    link.close();
  });
}

test("injected profile routes use supplied characteristics and known envelopes only", async () => {
  const link = new Lighting.Link(() => {});
  const full = (prefix) => prefix + "-0000-1000-8000-00805f9b34fb";
  const short = (id) => full("0000" + id);
  // Test-only UUID suffixes exercise parsing, never device discovery.
  for (const [profile, service, write, notify] of [
    ["A", short("1828"), short("2add")],
    ["D", short("1828"), short("2add"), short("2ade")],
    ["B", short("fee9"), full("d44bc439")],
    ["C", short("a002"), short("c304")],
    ["C", short("a002"), short("c305")],
    ["Legacy", full("6e400001"), full("6e400002")],
  ]) {
    await link.connect({ kind: "ble", profile, service, write });
    const scan = messages.at(-1);
    assert.deepEqual([scan.op, scan.service, scan.write, scan.notify], ["scan", service, write, notify]);
    if (profile === "A" || profile === "D") {
      assert.throws(() => Lighting.validatedBody(profile, []));
    } else {
      link.event({ type: "ready" });
      const body = profile === "Legacy" ? "0102040810" : "313233343536373839";
      await link.send(Lighting.validatedBody(profile, Wire.parse(body)));
      const expected = { B: body + "C331", C: "55AA" + body + "374B", Legacy: body + "1F" };
      assert.equal(messages.at(-1).hex, Wire.hex(Wire.parse(expected[profile])));
    }
    link.close();
  }
  for (const profile of ["B", "C", "Legacy"])
    await assert.rejects(link.connect({ kind: "ble", profile, service: "0000", write: "0000" }));
  await link.connect({ kind: "ble", profile: "E" });
  link.event({ type: "ready" });
  const packet = Wire.profiles.E.manufacturer({
    seq: 7, uuid: [18, 52, 86], group: 1, cmd: 67, data: [0, 1, 0, 5, 0],
  });
  await link.send(packet);
  assert.equal(messages.at(-1).op, "advertise");
  assert.equal(messages.at(-1).hex, "13 FF 4E 00 7F 6D 3F 65 07 05 12 34 56 01 43 00 01 00 05 00");
  link.close();
});
