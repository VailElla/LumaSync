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

test("changing bindings mid-report never exposes a panel event in its payload", () => {
  const codec = new Wire.SerialBridgeV1("include");
  for (const cmd of [0xb9, 0xba]) {
    const report = codec.encode(cmd, temp);
    for (const size of [12, 255]) {
      report[2] = size;
      for (let split = 1; split < report.length; ++split) {
        const f = new Follow();
        f.bind({ ...direct, panelGroup: 11 });
        f.panel(report.slice(0, split), 1);
        f.stop();
        f.bind(direct);
        for (const byte of report.slice(split)) f.panel([byte], 2);
        assert.equal(f.next(3), undefined);
        assert.equal(f.panel(temp, 4), true);
        assert.equal(f.next(5).bytes[14], 0x46);
      }
    }
  }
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
    assert.deepEqual(f.response([240]), []);
    assert.deepEqual(f.response([177]), []);
    assert.equal(f.next(3), undefined);
    f.written();
    assert.equal(f.takeReceipt().dim, 40);
    assert.equal(f.takeReceipt(), null);
    assert.equal(f.next(4).bytes[1], 182);
    f.written();
    f.panel(dim, 5);
    assert.equal(f.next(6), undefined);
    const status = codec.encode(185, Array(12).fill(0));
    assert.deepEqual(f.response(status), status);
    assert.equal(f.next(7).bytes[6], 52);
    f.disconnectOutput();
    assert.equal(f.next(8), undefined);
  }
});

test("telemetry started before binding cannot acknowledge the first followed write", () => {
  for (const scope of ["include", "exclude"]) {
    const f = new Follow();
    const codec = new Wire.SerialBridgeV1(scope);
    const status = codec.encode(0xb9, [1, 240, 177, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    f.response(status.slice(0, 4), scope);
    f.bind({ direct: false, output: { mask: 64, gid: 10, mode: 1 }, scope, panelGroup: 10, replies: true });
    f.panel(temp, 1);
    assert.equal(f.next(2).bytes[1], 0xb1);
    f.written();
    f.response(status.slice(4));
    assert.equal(f.takeReceipt(), null);
    f.response([240, 177]);
    assert.equal(f.takeReceipt().dim, 40);
  }
});

test("a report split across a dial and a manual write stays framed on the page", () => {
  for (const scope of ["include", "exclude"]) {
    const codec = new Wire.SerialBridgeV1(scope);
    const status = codec.encode(0xb9, [1, 240, 177, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    for (let split = 1; split < status.length; split++) {
      const f = new Follow();
      const page = new Wire.ResponseStream(codec);
      f.bind({ direct: false, output: { mask: 64, gid: 10, mode: 1 }, scope, panelGroup: 10, replies: true });
      f.panel(temp, 1);
      f.next(2);
      f.written();
      f.manual(codec.light({ dim: 0 }), false, scope, true, 3003);
      const head = f.response([240, 177, ...status.slice(0, split)]);
      assert.deepEqual(head, []);
      assert.equal(f.next(3).bytes[1], 0xb1);
      f.written();
      const result = page.read(f.response([...status.slice(split), 240]), 0xb1);
      assert.deepEqual(result.items, [codec.decode(status)]);
      assert.equal(result.reply, undefined);
      assert.ok(f.flight);
      assert.deepEqual(page.read(f.response([177]), 0xb1).reply, { cmd: 177, ack: true });
      assert.equal(f.flight, null);
    }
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
  assert.deepEqual(f.response([240, 177]), []);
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

function event(seq, group, on = true, dim = 10, cct = 46, changed = 7, model = 1) {
  const data = [240, 190, 8, 1, model, seq & 255, group, Number(on), dim, cct, changed];
  return [...data, Wire.maxim(data)];
}

test("a delayed missing change cannot undo a newer off across group changes and rollover", () => {
  for (const start of [3, 254, 255]) {
    const f = new Follow();
    f.bind(direct);
    f.panel(event(start, 11), 1);
    f.panel(event(start + 2, 10, false), 2);
    const restored = new Follow();
    restored.restore(f.snapshot());
    for (const session of [f, restored]) {
      session.stop();
      session.bind(direct);
      session.panel(event(start + 1, 10), 3);
      assert.equal(session.next(4), undefined);
      session.panel(event(start + 3, 10), 5);
      assert.equal(session.next(6).bytes[14], 65);
    }
  }
});

test("a single shared counter cannot grow history indefinitely with conflicting half-turns", () => {
  const input = new Wire.PanelInput();
  input.reset(10);
  for (let i = 0; i < 5000; ++i)
    input.push(event(i * 128, 10, true, i % 101, 18 + (i % 83)));
  assert.ok(input.recent.size <= 256);
});

test("six independent bindings coalesce without sharing sequence, address, fields or expiry", () => {
  const routes = Array.from({ length: 6 }, (_, n) => ({
    ...direct, panelGroup: n, output: { ...direct.output, group: 16 - n },
  }));
  for (let model = 1; model <= 5; ++model) {
    const followers = routes.map((route) => {
      const f = new Follow();
      f.bind(route);
      return f;
    });
    let counter = 250;
    for (let level = 0; level <= 100; level++) {
      const batch = routes.flatMap(({ panelGroup: n }) =>
        event(counter++, n, true, (level + n) % 101, 18 + n, 2, model));
      for (const f of followers) {
        const split = level % batch.length;
        f.panel(batch.slice(0, split), level);
        f.panel(batch.slice(split), level);
      }
    }
    for (const [n, f] of followers.entries()) {
      const job = f.next(8099);
      assert.equal(job.expires, 8100);
      assert.equal(job.bytes[8], 255);
      assert.equal(job.bytes[13], 16 - n);
      assert.deepEqual(job.bytes.slice(14), [67, 0, 1, 0, (100 + n) % 101, 0]);
      f.written();
      assert.equal(f.next(8100), undefined);
    }
  }
});

test("restoration drops manual work, partial input and incomplete controller receipts", () => {
  const f = new Follow();
  const codec = new Wire.SerialBridgeV1("include");
  const route = { direct: false, scope: "include", panelGroup: 10, replies: true,
    output: { mask: 64, gid: 10, mode: 1 } };
  f.bind(route);
  f.panel(temp, 1);
  const saved = f.snapshot();
  f.next(2);
  f.written();
  f.response([240]);
  f.manual(codec.encode(182, [0]), false, "include", true, 3003);
  f.panel(dim.slice(0, 4), 4);
  f.restore(saved);
  f.panel(dim.slice(4), 5);
  assert.equal(f.flight, null);
  assert.equal(f.next(6), undefined);
  f.panel(dim, 7);
  assert.equal(f.next(8).bytes[6], 52);
  f.written();
  f.response([177]);
  assert.equal(f.takeReceipt(), null);
  f.response([240, 177]);
  assert.equal(f.takeReceipt().dim, 52);
});

test("one busy connection keeps each field's last value and deadline across six rebindings", () => {
  const f = new Follow();
  let seq = 230;
  for (let i = 0; i < 6; i++) {
    const group = i + 1;
    f.bind({ ...direct, panelGroup: group, output: { ...direct.output, group: 20 + i } });
    f.panel(event(seq++, group, true, 17, 46, 7), 0);
    const start = f.next(1);
    assert.equal(start.bytes[14], 65);
    assert.equal(start.bytes[13], 20 + i);
    f.panel(event(seq++, group, true, 78, 65, 4), 2);
    for (let n = 1; n <= 100; n++)
      f.panel(event(seq++, group, true, 100 - n, 46, 2), n + 3);
    f.panel(event(seq++, group % 6 + 1, false), 105);
    assert.equal(f.next(106), undefined);
    f.lost();
    const pending = f.next(8002);
    assert.equal(pending.bytes[13], 20 + i);
    assert.deepEqual(pending.bytes.slice(14), [67, 0, 1, 0, 0, 0]);
    assert.equal(pending.expires, 8103);
    f.written();
    f.panel(event(seq++, group, true, 80, 50, 6), 8200);
    f.panel(event(seq++, group, false), 8201);
    assert.equal(f.next(8202).bytes[14], 66);
    f.written();
    assert.equal(f.next(8203), undefined);
    f.panel(event(seq++, group), 8210);
  }
});

test("a changed snapshot can reuse a sequence after a gap without admitting either delayed copy", () => {
  const input = new Wire.PanelInput();
  input.reset(10);
  assert.deepEqual(input.push([...temp, ...dim, ...dim, ...all]).map((e) => e.changed), [4, 2, 7]);
  const restored = new Wire.PanelInput();
  restored.reset(10);
  restored.restore(JSON.parse(JSON.stringify(input.history())));
  for (const session of [input, restored]) {
    assert.equal(session.push(off).length, 1);
    assert.deepEqual(session.push([...temp, ...all, ...dim]), []);
  }
});
