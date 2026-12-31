// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import "../App/web/engine.js";
import "../App/web/core.js";
import "../App/web/wire.js";
await globalThis.lumaReady;
const { Luma, Wire } = globalThis;

test("the packaged WebAssembly module implements shot-local selection and TCM", () => {
  const receiver = new Luma.Receiver();
  assert.equal(receiver.tcm("A", 80), null);
  assert.deepEqual(
    receiver.receive("A", {
      standard: 32,
      direct: 160,
      fec: 127,
      cameraApplied: true,
      phase: "main",
    }),
    { path: "directEV", energy: 160 },
  );
  for (const phase of ["preflash", "cancel", "invalid"])
    receiver.receive("A", { direct: 5, phase });
  assert.equal(receiver.tcm("A", 80), 40);
  assert.equal(receiver.tcm("B", 80), null);
  assert.equal(receiver.receive("A", { phase: "main" }), null);
  assert.equal(receiver.receive("A", { direct: 4, phase: "main" }, true), null);
  assert.equal(receiver.tcm("A", 80), 40);
  receiver.receive("B", { direct: 168, fec: -8 });
  assert.equal(receiver.tcm("B", 80), 40);
  assert.equal(Luma.effective(254, 126, false), 255);
  assert.equal(Luma.effective(4, -127, false), 0);
  assert.equal(Luma.manual(188, 80, true), 7);
  assert.deepEqual(Luma.property(10, 228, -1), [169, 10, 228, 255]);
});

test("upgrades, per-receiver bounds and preset confirmation", () => {
  const s = Luma.restore({
    settings: { overdrive: true, low: true, channel: "4", radioID: "02" },
  });
  assert.equal(s.settings.ttl, "standard");
  assert.equal(s.settings.modeling, true);
  assert.equal(s.settings.continuous, false);
  Object.assign(s.groups.A, { manual: 100 });
  Object.assign(s.groups.B, { manual: -8, enabled: false });
  assert.equal(
    Luma.target(s.groups.A, s.settings, { ceiling: 0, standard: 70, floor: 90 })
      .manual,
    90,
  );
  assert.equal(Luma.target(s.groups.A, s.settings).manual, 100);
  s.settings.overdrive = false;
  s.settings.low = false;
  Luma.applyLimits(s);
  assert.equal(s.groups.A.manual, 80);
  assert.equal(s.groups.B.manual, 0);
  assert.equal(s.groups.B.enabled, false);
  const p = new Luma.Presets();
  const first = p.request("A", "save", s);
  const second = p.request("A", "save", s);
  assert.equal(p.confirm(s, first), false);
  assert.deepEqual(s.scenes, []);
  assert.equal(p.confirm(s, second), true);
  assert.equal(p.confirm(s, second), false);
  assert.equal(s.scenes.length, 1);
  const cancelled = p.request("A", "delete", s);
  p.cancel();
  assert.equal(p.confirm(s, cancelled), false);
  assert.equal(s.scenes.length, 1);
  const deletion = p.request("A", "delete", s);
  assert.equal(p.confirm(s, cancelled), false);
  assert.equal(p.confirm(s, deletion), true);
  assert.deepEqual(s.scenes, []);
});

test("only the presented scene request can commit its captured snapshot", () => {
  const s = Luma.restore({ light: { dim: 16 } });
  const p = new Luma.Presets();
  const initial = p.request("A", "save", s);
  assert(p.confirm(s, initial));
  const stale = p.request("A", "delete", s);
  s.light.dim = 40;
  const overwrite = p.request("A", "save", s);
  s.light.dim = 80;
  const unrelated = new Luma.Presets().request("A", "save", s);
  for (const invalid of [undefined, stale, unrelated]) {
    assert.equal(p.confirm(s, invalid), false);
    assert.equal(s.scenes[0].light.dim, 16);
  }
  assert(p.confirm(s, overwrite));
  assert.equal(s.scenes[0].light.dim, 40);
  assert.equal(s.light.dim, 80);
  const deletion = p.request("A", "delete", s);
  assert.throws(() => p.request(" ", "save", s));
  assert.equal(p.confirm(s, deletion), false);
});

test("desktop step echoes preserve pending scenes and the original light state", () => {
  const original = Luma.restore({ light: { on: true, dim: 70 } });
  const values = { fade: true, wait: false, ms: 500, dim: 32 };
  const edited = Luma.withStep(original, 0, values);
  assert.equal(original.steps.length, 0);
  assert.equal(edited.steps[0].on, true);
  const preset = new Luma.Presets();
  const confirmation = preset.request("Studio", "save", edited);
  const echo = Luma.restore(edited);
  assert.equal(JSON.stringify(edited), JSON.stringify(echo));
  assert(preset.confirm(echo, confirmation));
  assert.equal(echo.scenes[0].steps[0].dim, 32);
  assert.throws(() => Luma.withStep(edited, 0, { ms: 7 }));
  assert.equal(edited.steps[0].ms, 500);
});

test("serial stream resynchronizes through noise, fragmented ACK, corrupt and valid frames", () => {
  for (const scope of ["include", "exclude"]) {
    const codec = new Wire.SerialBridgeV1(scope),
      mock = new Wire.MockTransport(codec);
    const stream = new Wire.ResponseStream(codec);
    const frame = mock.write(codec.encode(182, []));
    const invalid = frame.slice();
    invalid[invalid.length - 1] ^= 1;
    const streamBytes = [0, 255, 240, 177, 240, 185, 33, ...invalid, ...frame];
    const r = streamBytes.flatMap((b) => stream.push([b]));
    assert.deepEqual(r[0], { cmd: 177, ack: true });
    assert.equal(r[1].error, "CRC mismatch");
    assert.equal(r[2].info.seq, 1);
    assert.equal(stream.queue.length, 0);
    const step = {
      ...Luma.lightDefaults,
      ms: 500,
      hue: 256,
      fade: true,
      wait: true,
    };
    assert.deepEqual(
      codec.decode(codec.step(step, 15)).payload,
      [15, 1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 3, 0, 0],
    );
    assert.throws(() => codec.step(step, 16));
    assert.throws(() => codec.step({ ...step, ms: 7 }, 0));
  }
});

test("separate profile envelopes and ephemeral imported key material", () => {
  const { A, B, C, D, E } = Wire.profiles;
  assert.equal(A.integrity(Array.from(Buffer.from("123456789"))), 161);
  assert.deepEqual(B.seal([1, 2]), [1, 2, 115, 19]);
  assert.deepEqual(C.hue(256), [1, 0]);
  assert.equal(C.frequency(24), 24);
  assert.throws(() => C.frequency(25));
  assert.throws(() => D.color(2299, 0, 0));
  assert.equal(D.sum(Array(10).fill(255)), 246);
  assert.equal(
    E.manufacturer({
      seq: 0,
      uuid: [0, 0, 0],
      group: 0,
      cmd: 67,
      data: [0, 0, 0, 0, 0],
    }).length,
    20,
  );
  assert.equal(E.observe([78, 0x807f, 0, 0, 0, 0, 0, 0, 0]).readOnly, true);
  assert.throws(() => E.observe([78]));
  const keys = new Wire.MeshKeys();
  assert.throws(() => keys.import({ netKey: "invalid" }));
  keys.import({ netKey: "00".repeat(16), appKey: "01".repeat(16) });
  assert.equal(keys.ready, true);
  assert.equal(JSON.stringify(keys), "{}");
  keys.clear();
  assert.equal(keys.ready, false);
});

test("handheld uses bound groups and independent events, including firmware replay vectors", () => {
  const stream = new Wire.PanelInput();
  // The first two vectors were measured at the firmware UART call in a replay.
  const a = Wire.parse("F0BE080102010A01282B048B");
  const b = Wire.parse("F0BE080102020A01342A023A");
  const c = Wire.parse("F0BE080102030A000541016C");
  assert.deepEqual(stream.push(a), []);
  stream.reset(10);
  const echo = new Wire.SerialBridgeV1("include").encode(186, a);
  assert.deepEqual(stream.push([240, 190, ...echo, ...a.slice(0, 7)]), []);
  assert.deepEqual(stream.push([...a.slice(7), ...a, ...b, ...c]), [
    { model: 2, seq: 1, group: 10, on: true, dim: 40, cct: 43, changed: 4 },
    { model: 2, seq: 2, group: 10, on: true, dim: 52, cct: 42, changed: 2 },
    { model: 2, seq: 3, group: 10, on: false, dim: 5, cct: 65, changed: 1 },
  ]);
  stream.reset(11);
  assert.deepEqual(stream.push([...a, ...b]), []);
  stream.reset(10);
  stream.push(a.slice(0, 5));
  stream.reset(10);
  assert.deepEqual(stream.push(a.slice(5)), []);
  const frame = (seq) => {
    const packet = a.slice(0, 11);
    packet[5] = seq;
    return [...packet, Wire.maxim(packet)];
  };
  assert.deepEqual(
    stream.push([...frame(255), ...frame(0)]).map((x) => x.seq),
    [255, 0],
  );
  const corrupt = a.slice();
  corrupt[7] ^= 1;
  assert.deepEqual(
    stream.push([...corrupt, ...a]).map((x) => x.seq),
    [1],
  );
});

test("a panel shares its sequence across groups, including wrap and missing notifications", () => {
  const frame = (seq, group, on = 1) => {
    const data = [240, 190, 8, 1, 2, seq & 255, group, on, 5, 46, 1];
    return [...data, Wire.maxim(data)];
  };
  const input = new Wire.PanelInput();
  for (const first of [0, 1, 127, 128, 254, 255]) {
    input.reset(10);
    const start = frame(first, 10);
    assert.equal(input.push(start).length, 1);
    assert.deepEqual(input.push(frame(first + 1, 11)), []);
    assert.deepEqual(input.push(start), []);
    for (let i = 2; i < 256; i += 2) {
      const other = frame(first + i, 11);
      assert.deepEqual(input.push([...other, ...other]), []);
    }
    const off = frame(first, 10, 0);
    assert.deepEqual(
      input.push([...off, ...off]).map((e) => e.on),
      [false],
    );
    input.reset(10);
    assert.equal(input.push(off).length, 1);
    for (let i = 1; i < 256; i++) {
      assert.deepEqual(input.push(frame(first + i, 11)), []);
      if (i === 129 || i === 254) assert.deepEqual(input.push(off), []);
    }
    assert.equal(input.push([...off, ...off]).length, 1);
  }
});

test("native scan, status, trigger input and bridge output stay separate; disconnect never selects a test device", async () => {
  const native = [],
    events = [],
    input = [];
  globalThis.window = {
    AndroidBridge: { postMessage: (value) => native.push(JSON.parse(value)) },
  };
  globalThis.AndroidBridge = window.AndroidBridge;
  if (!globalThis.navigator) globalThis.navigator = {};
  await import("../App/web/transport.js");
  await globalThis.lumaReady;
  const output = new Lighting.Link((e) => events.push(e));
  const panel = new Lighting.Link((e) => input.push(e), "panel");
  assert.equal(output.kind, "idle");
  assert.equal(output.ready, false);
  await assert.rejects(output.send([1]));
  await output.connect({ kind: "ble", profile: "Nearby" });
  window.lumaEvent({ type: "found", id: 4, name: "Desk" });
  output.choose(4);
  window.lumaEvent({ type: "inspected", services: [] });
  assert.equal(output.ready, false);
  assert.equal(
    native.some((x) => x.op === "write"),
    false,
  );
  await output.connect({ kind: "ble", profile: "Nearby" });
  window.lumaEvent({ type: "found", id: 3, name: "Controller" });
  output.choose(3);
  window.lumaEvent({ type: "ready", detected: true });
  assert.equal(output.output, false);
  const frame = output.codec.light({
    ...Luma.lightDefaults,
    on: true,
    dim: 5,
    cct: 46,
    mask: 64,
    gid: 10,
    mode: 1,
  });
  assert.equal(Wire.hex(frame).replaceAll(" ", ""), "F0B106400A01052E0132");
  await assert.rejects(output.send(frame), /status/);
  const query = output.request(output.codec.encode(182, [0]), 1000);
  assert.equal(native.at(-1).hex, "F0 B6 01 00 D8");
  const reply = output.codec.encode(185, [2, 7, 15, 0, 0, 0, 0, 2, 0, 0, 0, 0]);
  window.lumaEvent({ type: "data", hex: "F0 B6" });
  assert.equal(output.output, false);
  window.lumaEvent({ type: "data", hex: Wire.hex(reply) });
  assert.equal((await query).info.version, 2);
  assert.equal(output.output, true);
  await panel.connect({
    kind: "ble",
    profile: "Panel",
    service: "fec0",
    write: "fec7",
    notify: "fec8",
  });
  window.lumaEvent({ channel: "panel", type: "found", id: 0, name: "Panel" });
  panel.choose(0);
  window.lumaEvent({ channel: "panel", type: "ready" });
  window.lumaEvent({
    channel: "panel",
    type: "data",
    hex: "F0BE080102010A01282B048B",
  });
  assert.equal(input.at(-1).type, "input");
  assert.equal(events.at(-1).type, "rx");
  await assert.rejects(panel.send(frame));
  const transaction = output.request(frame, 1000);
  await assert.rejects(output.request(frame), /busy/);
  window.lumaEvent({ channel: "panel", type: "data", hex: "F0 B1" });
  assert.ok(output.pending);
  window.lumaEvent({ type: "data", hex: "F0 B1" });
  assert.equal((await transaction).ack, true);
  await assert.rejects(output.request(frame, 10), /No controller reply/);
  assert.equal(output.kind, "idle");
  await output.connect({
    kind: "ble", profile: "Bridge", scope: "include",
    service: "fec0", write: "fec7", notify: "fec8",
  });
  window.lumaEvent({ type: "ready" });
  const last = output.request(frame);
  window.lumaEvent({ type: "closed" });
  await assert.rejects(last, /Disconnected/);
  assert.equal(output.kind, "idle");
  assert.equal(output.status, null);
  assert.equal(panel.ready, true);
  assert.equal(
    native.filter((m) => m.channel === "panel" && m.op === "write").length,
    0,
  );
  // Native adapters report when the channel can accept another write.
  // The protocol reply can arrive first, and a send-only link has no reply.
  const connect = async (notify) => {
    await output.connect({
      kind: "ble",
      profile: "Bridge",
      scope: "include",
      service: "fec0",
      write: "fec7",
      notify,
    });
    window.lumaEvent({ type: "ready", writeEvents: true });
  };
  await connect("fec8");
  const early = output.request(frame);
  window.lumaEvent({ type: "data", hex: "F0 B1" });
  await assert.rejects(output.request(frame), /busy/);
  window.lumaEvent({ type: "written" });
  assert.equal((await early).ack, true);
  // A discarded panel command must free both the protocol ACK and the
  // native callback slot without closing the independent light connection.
  const discarded = output.request(frame, 1000, undefined, { panelGeneration: 3 });
  assert.equal(native.at(-1).panelGeneration, 3);
  window.lumaEvent({ type: "discarded" });
  await assert.rejects(discarded, /Connection changed/);
  assert.equal(output.nativeWrite, null);
  assert.ok(output.ready);
  const lost = output.request(frame);
  window.lumaEvent({ type: "data", hex: "F0 B1" });
  window.lumaEvent({ type: "reconnecting" });
  await assert.rejects(lost, /Disconnected/);
  assert.equal(output.nativeWrite, null);
  assert.equal(output.ready, false);
  window.lumaEvent({ type: "ready", generation: 7, writeEvents: true });
  const fresh = output.request(frame);
  assert.equal(native.at(-1).generation, 7);
  window.lumaEvent({ type: "written" });
  await Promise.resolve();
  assert.ok(output.pending);
  window.lumaEvent({ type: "data", hex: "F0 B1" });
  assert.ok((await fresh).ack);
  await output.close();
  await connect();
  const sending = output.send(frame);
  await assert.rejects(output.send(frame), /busy/);
  window.lumaEvent({ type: "written" });
  await sending;
  const interrupted = output.send(frame);
  await output.close();
  await assert.rejects(interrupted, /Disconnected/);
  await panel.close();
  window.lumaEvent({ channel: "panel", type: "ready" });
  assert.equal(panel.ready, false);
  delete globalThis.window;
  delete globalThis.AndroidBridge;
});

test("reusing a sequence after a gap does not erase an earlier power change", () => {
  const input = new Wire.PanelInput();
  const frame = (seq, group, on) => {
    const data = [240, 190, 8, 1, 2, seq, group, on, 48, 43, 1];
    return [...data, Wire.maxim(data)];
  };
  const on = frame(255, 10, 1);
  for (const group of [10, 11]) {
    input.reset(10);
    assert.equal(input.push(on).length, 1);
    assert.equal(input.push(frame(0, 10, 0)).length, 1);
    // Missing notifications leave less than 255 steps of independent progress.
    input.push(frame(127, 11, 0));
    input.push(frame(255, group, 0));
    input.push(frame(1, 10, 0));
    assert.deepEqual(input.push(on), []);
  }
});

test("deduplication follows each group's history across pauses, gaps and a full turn", () => {
  const frame = (model, seq, group, on = 1) => {
    const data = [240, 190, 8, 1, model, seq & 255, group, on, 48, 43, 1];
    return [...data, Wire.maxim(data)];
  };
  const input = new Wire.PanelInput();
  for (let model = 1; model <= 5; model++) {
    for (let group = 0; group < 16; group++) {
      const other = (group + 1) % 16;
      input.reset(group);
      const on = frame(model, 200, group);
      const off = frame(model, 201, group, 0);
      input.push(frame(model, 1, group));
      assert.deepEqual(
        input.push([...on, ...off, ...on]).map((e) => e.on),
        [true, false],
      );
      input.select(other);
      assert.deepEqual(input.push([...on, ...off]), []);
      // The jump from 1 to 200 cannot prove a turn, but 201..199 can.
      for (let i = 2; i < 256; i++) {
        const change = frame(model, 200 + i, other);
        assert.equal(input.push(change).length, 1);
        if (i === 129 || i === 254) {
          input.select(group);
          assert.deepEqual(input.push(on), []);
          input.select(other);
        }
      }
      input.select(group);
      assert.deepEqual(
        input.push([...on, ...on, ...off, ...off]).map((e) => e.on),
        [true, false],
      );
      input.reset(group);
      assert.equal(input.push(off).length, 1);
    }
  }
});
