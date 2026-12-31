// SPDX-License-Identifier: Apache-2.0
// Browser transport contracts using only in-memory event targets and streams.
import test from "node:test";
import assert from "node:assert/strict";
import "../App/web/engine.js";
import "../App/web/core.js";
import "../App/web/wire.js";
globalThis.window = globalThis;
globalThis.location = { origin: "file://" };
await import("../App/web/transport.js");
await globalThis.lumaReady;

const bridge = {
  profile: "Bridge", kind: "ble", service: "fec0", write: "fec7", notify: "fec8",
  scope: "include",
};

function mock() {
  const device = new EventTarget();
  device.id = "synthetic";
  const rx = new EventTarget();
  rx.startNotifications = async () => {};
  const writes = [];
  const tx = {
    properties: { write: true },
    writeValueWithResponse() {
      const deferred = Promise.withResolvers();
      writes.push(deferred);
      return deferred.promise;
    },
  };
  const service = { getCharacteristic: async (id) => id.startsWith("0000fec7") ? tx : rx };
  device.gatt = {
    connect: async () => ({ getPrimaryService: async () => service }),
    disconnect() {},
  };
  navigator.bluetooth = { requestDevice: async () => device };
  return { rx, device, writes };
}

test("a browser write that outlives its subscription cannot block or unlock a replacement", async () => {
  const { writes } = mock();
  const link = new Lighting.Link(() => {});
  await link.connect(bridge);
  const frame = link.codec.light({ dim: 3 });
  const old = link.send(frame);
  await link.close();
  await link.connect(bridge);
  const live = link.send(frame);
  assert.equal(writes.length, 2);
  writes[0].resolve();
  await assert.rejects(old, /Disconnected/);
  await assert.rejects(link.send(frame), /busy/);
  writes[1].resolve();
  await live;
  assert.equal(link.busy, false);
  await link.close();
});

test("reused peripherals have one subscription and cannot fill both roles", async () => {
  const { device, rx } = mock();
  const events = [];
  const link = new Lighting.Link((e) => events.push(e));
  const panel = new Lighting.Link(() => {}, "panel");
  for (let i = 0; i < 32; ++i) {
    await link.connect(bridge);
    await assert.rejects(panel.connect({ ...bridge, profile: "Panel" }), /separate/);
    const value = new Uint8Array([7, 240, 177, 8]);
    rx.value = new DataView(value.buffer, 1, 2);
    rx.dispatchEvent(new Event("characteristicvaluechanged"));
    device.dispatchEvent(new Event("gattserverdisconnected"));
    rx.dispatchEvent(new Event("characteristicvaluechanged"));
    assert.equal(link.kind, "idle");
  }
  assert.equal(events.filter((e) => e.type === "rx" && e.result.ack).length, 32);
  assert.equal(events.filter((e) => e.type === "closed").length, 32);
});

test("stopping discovery during notification setup cannot activate a stale connection", async () => {
  const { rx } = mock();
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  rx.startNotifications = () => {
    started.resolve();
    return release.promise;
  };
  const events = [];
  const link = new Lighting.Link((e) => events.push(e));
  const old = link.connect(bridge);
  await started.promise;
  await link.close();
  mock();
  await link.connect(bridge);
  release.resolve();
  await old;
  rx.dispatchEvent(new Event("characteristicvaluechanged"));
  assert.equal(events.filter((e) => e.type === "ready").length, 1);
  assert.equal(link.ready, true);
  await link.close();
});

test("closing serial during a stalled write releases both locks before closing the port", async () => {
  const started = Promise.withResolvers();
  const interrupted = Promise.withResolvers();
  let locked = false;
  let closed = false;
  const port = {
    open: async () => {},
    readable: new ReadableStream(),
    writable: {
      getWriter() {
        locked = true;
        return {
          write() { started.resolve(); return interrupted.promise; },
          async abort() { interrupted.reject(Error("Disconnected")); },
          releaseLock() { locked = false; },
        };
      },
    },
    async close() {
      if (locked || this.readable.locked) throw Error("Locked");
      closed = true;
    },
  };
  navigator.serial = { requestPort: async () => port };
  const link = new Lighting.Link(() => {});
  await link.connect({ kind: "serial", scope: "include" });
  const sending = assert.rejects(link.send(link.codec.light({ dim: 10 })), /Disconnected/);
  await started.promise;
  await link.close();
  assert.equal(closed, true);
  await sending;
});

test("a discovered service needs both a writable characteristic and notifications", async () => {
  const { rx } = mock();
  rx.properties = { notify: false, indicate: false };
  const link = new Lighting.Link(() => {});
  await assert.rejects(link.connect({ kind: "ble", profile: "Nearby" }), /Notification/);
  assert.equal(link.ready, false);
  assert.equal(link.output, false);
  rx.properties.indicate = true;
  await link.connect({ kind: "ble", profile: "Nearby" });
  assert.equal(link.ready, true);
  assert.equal(link.output, false);
  await link.close();
});

test("six concurrent windows share a wrapping sequence but retain distinct lamp groups", async () => {
  const key = "lumasync.broadcast.v1";
  const saved = new Map([[key, JSON.stringify({
    id: [18, 52, 86], groups: [1, 2, 3, 4, 5, 6], group: 1, seq: 253,
  })]]);
  globalThis.localStorage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
  };
  const windows = Array.from({ length: 6 }, (_, i) => {
    const tx = new Lighting.Transmitter();
    tx.group = i + 1;
    return tx;
  });
  const packets = await Promise.all(windows.map((tx, i) =>
    tx.exclusive(() => tx.packet({ command: "dim", value: i * 20 }))));
  assert.deepEqual(packets.map((p) => p[8]).sort((a, b) => a - b), [0, 1, 2, 253, 254, 255]);
  for (const [i, packet] of packets.entries()) {
    assert.equal(packet[13], i + 1);
    assert.equal(packet[18], i * 20);
  }
  const stale = new Lighting.Transmitter();
  stale.group = 3;
  windows[2].save({ confirmed: false });
  assert.throws(() => stale.packet({ command: "on" }), /Connection changed/);
  assert.equal(windows[1].packet({ command: "off" })[8], 3);
  assert.deepEqual(JSON.parse(saved.get(key)).groups, [1, 2, 4, 5, 6]);
  delete globalThis.localStorage;
});
