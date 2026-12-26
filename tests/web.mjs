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
  p.request("A", "save", s);
  p.request("A", "save", s);
  assert.deepEqual(s.scenes, []);
  p.confirm(s);
  assert.equal(s.scenes.length, 1);
  p.request("A", "delete", s);
  p.cancel();
  assert.equal(p.confirm(s), false);
  assert.equal(s.scenes.length, 1);
  p.request("A", "delete", s);
  p.confirm(s);
  assert.deepEqual(s.scenes, []);
});

test("desktop step echoes preserve pending scenes and the original light state", () => {
  const original = Luma.restore({ light: { on: true, dim: 70 } });
  const values = { fade: true, wait: false, ms: 500, dim: 32 };
  const edited = Luma.withStep(original, 0, values);
  assert.equal(original.steps.length, 0);
  assert.equal(edited.steps[0].on, true);
  const preset = new Luma.Presets();
  preset.request("Studio", "save", edited);
  const echo = Luma.restore(edited);
  assert.equal(JSON.stringify(edited), JSON.stringify(echo));
  assert(preset.confirm(echo));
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
