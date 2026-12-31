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

const bridge = {
  kind: "ble", profile: "Bridge", scope: "include",
  service: "fec0", write: "fec7", notify: "fec8",
};

test("a damaged telemetry payload cannot supply a short receipt", () => {
  for (const scope of ["include", "exclude"]) {
    const codec = new Wire.SerialBridgeV1(scope);
    const damaged = codec.encode(185, [1, 240, 177, 0, 240, 185, 255, 240, 177, 0, 0, 1]);
    damaged[damaged.length - 1] ^= 1;
    const good = codec.encode(185, Array(12).fill(0));
    for (let i = 0; i <= damaged.length; i++) {
      const stream = new Wire.ResponseStream(codec);
      const results = [
        ...stream.push(damaged.slice(0, i)),
        ...stream.push([...damaged.slice(i), ...good]),
      ];
      assert.deepEqual(results, [{ error: "CRC mismatch" }, codec.decode(good)]);
    }
  }
});

test("a damaged checksum can start a checked report but never a short ACK", () => {
  for (const scope of ["include", "exclude"]) {
    const codec = new Wire.SerialBridgeV1(scope);
    const status = codec.encode(0xb9, Array(12).fill(0));
    for (const cmd of [0xb8, 0xb9, 0xba]) {
      const damaged = codec.encode(cmd, Array(cmd === 0xb8 ? 9 : 12).fill(0));
      assert.notEqual(damaged.at(-1), 0xf0);
      damaged[damaged.length - 1] = 0xf0;
      for (const suffix of [[0xb1], status.slice(1)]) {
        const bytes = [...damaged, ...suffix];
        for (let split = 0; split <= bytes.length; ++split) {
          const stream = new Wire.ResponseStream(codec);
          const items = [...stream.push(bytes.slice(0, split)), ...stream.push(bytes.slice(split))];
          assert.deepEqual(items, [{ error: "CRC mismatch" }, ...(suffix.length > 1 ? [codec.decode(status)] : [])]);
          assert.ok(stream.read([0xf0, 0xb1], 0xb1).reply?.ack);
        }
      }
    }
  }
});

test("a query cannot promote a status prefix inside an earlier broadcast", () => {
  for (const scope of ["include", "exclude"]) {
    const codec = new Wire.SerialBridgeV1(scope);
    const prefix = [0xf0, 0xb9, 12, ...Array(9).fill(0)];
    const echo = codec.encode(0xba, prefix);
    const overlap = codec.encode(0xb9, [...prefix.slice(3), echo.at(-1), 2, 3]);
    const status = codec.encode(0xb9, Array(12).fill(1));
    const stream = new Wire.ResponseStream(codec);
    stream.push(echo.slice(0, 3));
    stream.begin(0xb6);
    const bytes = [...echo.slice(3), ...overlap.slice(13)];
    for (const byte of bytes) assert.equal(stream.read([byte], 0xb6).reply, undefined);
    assert.deepEqual(stream.read(status, 0xb6).reply, codec.decode(status));
  }
});

test("a broken length cannot turn a split broadcast into a white-light receipt", async () => {
  for (const scope of ["include", "exclude"]) {
    const link = new Lighting.Link(() => {});
    await link.connect({ ...bridge, scope });
    link.event({ type: "ready" });
    const echo = link.codec.encode(0xba, [255, 64, 10, 1, 0, 46, 240, 177, 0, 0, 0, 0]);
    echo[2] = 11;
    const write = link.request(link.codec.light({ on: true, dim: 0 }));
    await Promise.resolve();
    link.receive(echo.slice(0, 10));
    link.receive(echo.slice(10));
    const stillWaiting = !!link.pending;
    link.receive([240, 177]);
    await write;
    await link.close();
    assert.ok(stillWaiting);
  }
});

test("a reply must start in the current transaction, including short ACKs", async () => {
  const link = new Lighting.Link(() => {});
  await link.connect(bridge);
  link.event({ type: "ready" });
  link.receive([240]);
  const write = link.request(link.codec.light({ dim: 0 }));
  await Promise.resolve();
  link.receive([177]);
  const stillWaiting = !!link.pending;
  link.receive([240, 177]);
  await write;
  await link.close();
  assert.ok(stillWaiting);
});

test("a timeout retires the unlabelled ACK channel before another write", async () => {
  const link = new Lighting.Link(() => {});
  await link.connect(bridge);
  link.event({ type: "ready" });
  const connection = link.connection;
  const frame = link.codec.light({ dim: 100 });
  await assert.rejects(link.request(frame, 5), /No controller reply/);
  assert.equal(link.ready, false);
  await link.connect(bridge);
  link.event({ type: "ready" });
  const next = link.request(frame);
  await Promise.resolve();
  link.event({ type: "data", connection, hex: "F0 B1" });
  assert.ok(link.pending);
  link.receive([240, 177]);
  await next;
  await link.close();
});

test("Android delivery from a retired subscription cannot settle a new request", async () => {
  const link = new Lighting.Link(() => {});
  await link.connect(bridge);
  const event = (generation, type, extra) =>
    link.event({ type, generation, connection: link.connection, ...extra });
  event(4, "ready", { writeEvents: true });
  const frame = link.codec.light({ dim: 8 });
  const first = link.request(frame);
  event(4, "reconnecting");
  await assert.rejects(first, /Disconnected/);
  event(4, "ready", { writeEvents: true });
  const staleReady = link.ready;
  event(5, "ready", { writeEvents: true });
  const second = link.request(frame);
  event(4, "written");
  event(4, "data", { hex: "F0 B1" });
  await Promise.resolve();
  await Promise.resolve();
  const waiting = !!link.pending && !!link.nativeWrite;
  event(5, "written");
  event(5, "data", { hex: "F0 B1" });
  await second;
  event(4, "reconnecting");
  assert.equal(link.ready, true);
  assert.equal(staleReady, false);
  assert.ok(waiting);
  await link.close();
});

test("a split telemetry body cannot answer a write or release the write slot", async () => {
  const link = new Lighting.Link(() => {});
  await link.connect(bridge);
  link.event({ type: "ready" });
  const report = link.codec.encode(185, [1, 240, 177, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  link.receive(report.slice(0, 4));
  const frame = link.codec.light({ dim: 1 });
  const written = link.request(frame);
  await Promise.resolve();
  await assert.rejects(link.send(frame), /busy/);
  link.receive(report.slice(4));
  assert.ok(link.pending);
  link.receive([240, 177]);
  await written;
  await link.close();
});

test("reentrant consumers cannot claim replies from the previous notification batch", async () => {
  let next;
  const link = new Lighting.Link((e) => {
    if (e.type === "rx" && !next) next = link.request(link.codec.light({ dim: 2 }));
  });
  await link.connect(bridge);
  link.event({ type: "ready" });
  link.receive([240, 177, 240, 177]);
  await Promise.resolve();
  assert.ok(link.pending);
  link.receive([240, 177]);
  await next;
  await link.close();
});

test("the native and web bridge reject invalid host operations before posting a write", async () => {
  const link = new Lighting.Link(() => {});
  await link.connect(bridge);
  link.event({ type: "ready" });
  const count = messages.length;
  for (const data of [
    link.codec.encode(179, [16, ...Array(11).fill(0)]),
    link.codec.encode(180, [5]),
    link.codec.encode(180, [1, 0, 1, 17]),
    link.codec.encode(185, Array(12).fill(0)),
    [240, 177],
  ]) {
    await assert.rejects(link.send(data));
    assert.equal(messages.length, count);
  }
  await link.close();
});

test("a reconnected panel drops old and malformed notifications independently of the output", async () => {
  const events = [];
  const link = new Lighting.Link((e) => events.push(e), "panel");
  await link.connect({ ...bridge, profile: "Panel" });
  link.event({ type: "ready", generation: 24 });
  link.event({ type: "reconnecting", generation: 24 });
  link.event({ type: "ready", generation: 25 });
  const hex = "F0BE080102010A01282B048B";
  link.event({ type: "data", generation: 24, hex });
  for (const malformed of ["", null, "00x", "0"])
    link.event({ type: "data", generation: 25, hex: malformed });
  link.event({ type: "data", generation: 25, hex });
  assert.deepEqual(events.filter((e) => e.type === "input"), [
    { type: "input", bytes: Wire.parse(hex) },
  ]);
  await link.close();
});

test("six inputs isolate four sequence turns in a fragmented stream of reports and duplicates", () => {
  // Deterministic notification sizes and group interleaving, independent of wall time.
  let seed = 4278;
  const draw = (limit) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % limit;
  };
  const inputs = Array.from({ length: 6 }, (_, i) => {
    const input = new Wire.PanelInput();
    input.reset(i + 1);
    return input;
  });
  const codec = new Wire.SerialBridgeV1("include");
  const output = new Wire.ResponseStream(codec);
  const expected = inputs.map(() => []);
  const actual = inputs.map(() => []);
  const count = 1024;
  let acks = 0, reports = 0, errors = 0, invalidSteps = 0;
  for (let i = 0; i < count; ++i) {
    const group = draw(16);
    const bytes = [
      240, 190, 8, 1, 1 + draw(5), i & 255, group, draw(2),
      draw(101), 18 + draw(83), 1 + draw(7),
    ];
    bytes.push(Wire.maxim(bytes));
    if (group >= 1 && group <= 6) expected[group - 1].push(bytes[8]);
    const fields = [0, 240, 177, ...Array.from({ length: 9 }, () => draw(256))];
    fields[7] %= 17;
    const status = codec.encode(185, fields);
    // A whole panel event starts with F0, an invalid BA step. Its valid
    // checksum still protects the envelope from nested panel interpretation.
    const echo = codec.encode(186, bytes);
    const damaged = [...echo];
    damaged[15] ^= 3;
    const batch = [0, ...bytes, ...bytes, ...status, ...echo, ...damaged, 240, 177];
    for (let j = 0; j < batch.length;) {
      const chunk = batch.slice(j, j + 1 + draw(42));
      j += chunk.length;
      for (const [g, input] of inputs.entries()) {
        for (const event of input.push(chunk)) actual[g].push(event.dim);
        assert.ok(input.queue.length < 16);
      }
      for (const item of output.push(chunk)) {
        if (item.ack) acks++;
        else if (item.error === "Invalid broadcast step") invalidSteps++;
        else if (item.error) errors++;
        else reports++;
      }
      assert.ok(output.queue.length < 16);
    }
  }
  assert.deepEqual(actual, expected);
  assert.deepEqual([acks, reports, errors, invalidSteps], [count, count, count, count]);
  for (const input of inputs) assert.ok(input.recent.size <= 256);
});
