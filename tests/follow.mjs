// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import "../App/web/engine.js";
import "../App/web/core.js";
import "../App/web/wire.js";
import "../App/web/follow.js";
await globalThis.lumaReady;

const { Follow, Wire } = globalThis;
const direct = {
  panelGroup: 10, direct: true, output: { id: [18, 52, 86], group: 1 }, seq: 255,
};
const temp = Wire.parse("F0BE080102010A01282B048B");
const dim = Wire.parse("F0BE080102020A01342A023A");
const off = Wire.parse("F0BE080102030A000541016C");
const all = Wire.parse("F0BE080102010A01052E0712");

test("preview, group, stop, restore and disconnect fence the native route", () => {
  const f = new Follow();
  f.panel(temp, 1);
  f.bind(direct);
  f.panel([...temp, ...dim.slice(0, 5)], 2);
  f.stop();
  f.bind(direct);
  f.panel(dim.slice(5), 3);
  assert.equal(f.next(4), undefined);
  f.panel(dim, 5);
  const saved = f.snapshot();
  const fresh = new Follow();
  fresh.restore(saved);
  fresh.panel(dim, 6);
  assert.equal(fresh.next(7), undefined);
  fresh.bind({ ...direct, panelGroup: 11 });
  fresh.panel(off, 8);
  fresh.bind(direct);
  fresh.panel(off, 9);
  assert.equal(fresh.next(10), undefined);
  fresh.disconnectInput();
  fresh.bind(direct);
  fresh.panel([...temp, ...dim, ...off], 11);
  assert.equal(fresh.next(12).bytes[14], 66);
  fresh.written();
  assert.equal(fresh.next(13), undefined);
});

test("relay reconnect drains only unsubmitted live fields, with independent deadlines", () => {
  const f = new Follow();
  f.bind(direct);
  f.panel(all, 100);
  assert.equal(f.next(101).bytes[14], 65);
  f.panel(dim, 1100);
  assert.equal(f.next(1101), undefined);
  f.lost();
  const remaining = f.next(8100);
  assert.equal(remaining.expires, 9100);
  assert.equal(remaining.bytes[8], 0);
  assert.deepEqual(remaining.bytes.slice(14), [67, 0, 1, 0, 52, 0]);
  f.written();
  f.panel(off, 8101);
  assert.equal(f.next(16101), undefined);
});

test("manual relay writes share sequence but never accept a dial receipt", () => {
  const f = new Follow();
  f.bind(direct);
  f.panel(temp, 1);
  const packet = f.next(2).bytes;
  f.manual([...packet], true, null, false, 8003);
  f.panel(dim, 4);
  assert.equal(f.written(), false);
  assert.equal(f.next(5).bytes[8], 0);
  f.stop();
  assert.equal(f.written(), true);
  assert.equal(f.next(6), undefined);
});

test("an expired or revoked manual relay write cannot discard a newer off", () => {
  for (const cancel of [false, true]) {
    const f = new Follow();
    f.bind(direct);
    f.panel(temp, 1);
    const packet = f.next(2).bytes;
    f.lost();
    f.manual(packet, true, null, false, 8003, "old");
    f.panel(off, 7900);
    if (cancel) f.cancel("old");
    else assert.deepEqual(f.next(8003), { expired: true, publication: "old" });
    const fresh = f.next(cancel ? 7901 : 8004);
    assert.equal(fresh.bytes[14], 66);
    assert.equal(fresh.bytes[8], 0);
    assert.equal(f.written(), false);
    assert.equal(f.next(8005), undefined);
  }
});

test("bridge writes use the chosen scope and wait for both GATT and controller ACKs", () => {
  for (const scope of ["include", "exclude"]) {
    const f = new Follow();
    const output = { mask: 64, gid: 10, mode: 1 };
    f.bind({ direct: false, output, scope, panelGroup: 10, replies: true });
    f.panel(temp, 1);
    const codec = new Wire.SerialBridgeV1(scope);
    assert.deepEqual(f.next(2).bytes, codec.light({ ...output, on: true, dim: 40, cct: 43 }));
    f.manual(codec.encode(182, []), false, scope, true, 3004);
    assert.equal(f.response([240]), false);
    assert.equal(f.response([177]), false);
    assert.equal(f.next(3), undefined);
    f.written();
    assert.equal(f.takeReceipt().dim, 40);
    assert.equal(f.takeReceipt(), null);
    assert.equal(f.next(4).bytes[1], 182);
    f.written();
    f.panel(dim, 5);
    assert.equal(f.next(6), undefined);
    assert.equal(f.response(codec.encode(185, Array(12).fill(0))), true);
    assert.equal(f.next(7).bytes[6], 52);
    f.disconnectOutput();
    assert.equal(f.next(8), undefined);
  }
});

test("iOS coalesces live edits in both directions while the relay reconnects", () => {
  const f = new Follow();
  f.bind(direct);
  f.panel(all, 1);
  const packet = f.next(2).bytes;
  f.lost();
  f.manual(packet, true, "include", false, 8003, "slider", "dim");
  assert.equal(f.next(4).bytes[14], 70);
  f.written();
  assert.equal(f.next(5).publication, "slider");
  f.written();
  f.manual(packet, true, "include", false, 8006, "older", "dim");
  f.panel(off, 7);
  assert.equal(f.takeSuperseded(), "older");
  assert.equal(f.takeSuperseded(), undefined);
  assert.equal(f.next(8).bytes[14], 66);
  f.written();
  assert.equal(f.next(9), undefined);
});

test("a new controller snapshot drops a queued slider without consuming its ACK", () => {
  const f = new Follow();
  const output = { mask: 64, gid: 10, mode: 1 };
  f.bind({ direct: false, output, scope: "include", panelGroup: 10, replies: true });
  f.panel(temp, 1);
  const frame = f.next(2).bytes;
  f.manual(frame, false, "include", true, 3003, "", "snapshot");
  f.panel(dim, 4);
  assert.equal(f.takeSuperseded(), "");
  f.written();
  assert.equal(f.response([240, 177]), false);
  assert.equal(f.next(5).bytes[6], 52);
});

test("foreground UUID and background relay commands share a wrapping sequence", () => {
  const f = new Follow();
  assert.equal(f.reserve(255), 255);
  f.bind(direct);
  f.panel(dim, 1);
  assert.equal(f.next(2).bytes[8], 0);
  f.written();
  f.stop();
  assert.equal(f.reserve(255), 1);
});
