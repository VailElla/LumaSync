// SPDX-License-Identifier: Apache-2.0
globalThis.lumaReady = globalThis.lumaReady.then(() => {
  "use strict";
  const {
    profiles,
    MockTransport,
    ResponseStream,
    SerialBridgeV1,
    hex,
    parse,
  } = Wire;
  const native =
    window.AndroidBridge || window.webkit?.messageHandlers?.lighting;
  const uuid = (s) => {
    if (/^[a-f0-9]{4}$/i.test(s))
      return "0000" + s.toLowerCase() + "-0000-1000-8000-00805f9b34fb";
    if (/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s))
      return s.toLowerCase();
    throw Error("Expected 16-bit or 128-bit UUID");
  };
  function post(message) {
    if (window.AndroidBridge)
      AndroidBridge.postMessage(JSON.stringify(message));
    else native.postMessage(message);
  }
  function validatedBody(id, body) {
    if (!body.length) throw Error("Missing body");
    if (id === "B" || id === "C") return profiles[id].seal(body);
    if (id === "Legacy") return profiles.C.legacy(body);
    // Only externally authenticated, complete proxy PDUs can use this path.
    if (["A", "D"].includes(id))
      return Luma.rust("profile", { id, data: body });
    throw Error("Unsupported packet");
  }
  class Link {
    constructor(onEvent) {
      this.onEvent = onEvent;
      this.keys = new Wire.MeshKeys();
      this.native = !!native;
      this.serial =
        !!navigator.serial ||
        (this.native &&
          !window.AndroidBridge &&
          !/iPhone|iPad|Mobile/.test(navigator.userAgent));
      this.mock();
      window.lumaEvent = (e) => this.event(e);
    }
    setCodec(scope) {
      this.codec = new SerialBridgeV1(scope);
      this.stream = new ResponseStream(this.codec);
    }
    mock() {
      this.setCodec("include");
      this.sim = new MockTransport(this.codec);
      this.kind = "mock";
      this.ready = true;
      this.profile = "Bridge";
      this.devices = [];
    }
    async close() {
      const { reader, port, device } = this;
      this.keys.clear();
      if (this.native && this.kind !== "mock") post({ op: "close" });
      this.port = this.reader = this.device = this.writer = null;
      this.mock();
      device?.gatt?.disconnect();
      if (reader) await reader.cancel().catch(() => {});
      if (port) await port.close().catch(() => {});
    }
    event(e) {
      if (e.type === "error" || e.type === "closed") {
        this.ready = false;
        this.keys.clear();
      }
      if (e.type === "ready") this.ready = true;
      if (e.type === "found" && !this.devices.some((d) => d.id === e.id))
        this.devices.push(e);
      if (e.type === "data") {
        if (this.profile === "Bridge") this.receive(parse(e.hex));
        else
          this.onEvent({
            type: "notice",
            text: "RX · " + parse(e.hex).length + " bytes",
          });
        return;
      }
      this.onEvent(e);
    }
    receive(bytes) {
      for (const r of this.stream.push(bytes))
        this.onEvent({ type: "rx", result: r });
    }
    async connect({ kind, profile, scope, service, write, notify, path }) {
      if (this.kind !== "mock") throw Error("Disconnect first");
      if (kind === "serial") profile = "Bridge";
      if (profile === "Bridge") this.setCodec(scope);
      if (kind === "ble" && profile !== "E") {
        const p = profiles[profile] || {};
        service = uuid(p.service || service);
        write = uuid(p.write || write);
        notify = p.notify || notify;
        if (notify) notify = uuid(notify);
        if (profile === "C" && !p.characteristics.map(uuid).includes(write))
          throw Error("Choose C304 or C305");
        if (profile === "B" && !write.startsWith("d44bc439-"))
          throw Error("Expected D44BC439…");
        if (
          profile === "Legacy" &&
          (!service.startsWith("6e400001-") || !write.startsWith("6e400002-"))
        )
          throw Error("Expected legacy service and write UUIDs");
      }
      this.profile = profile;
      this.kind = kind;
      this.ready = false;
      try {
        if (this.native) {
          post({
            op: kind === "serial" ? "serial" : "scan",
            profile,
            service,
            write,
            notify,
            path,
          });
        } else if (kind === "serial") {
          if (!navigator.serial) throw Error("Web Serial unavailable");
          this.port = await navigator.serial.requestPort();
          await this.port.open({
            baudRate: 115200,
            dataBits: 8,
            stopBits: 1,
            parity: "none",
            flowControl: "none",
          });
          this.reader = this.port.readable.getReader();
          this.read(this.reader);
          this.event({ type: "ready" });
        } else {
          if (!navigator.bluetooth || profile === "E")
            throw Error("Use Android for advertising");
          const device = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: [service],
          });
          this.device = device;
          device.addEventListener("gattserverdisconnected", () => {
            if (this.device === device) this.event({ type: "closed" });
          });
          const server = await device.gatt.connect();
          const svc = await server.getPrimaryService(service);
          this.writer = await svc.getCharacteristic(write);
          if (
            !this.writer.properties.write &&
            !this.writer.properties.writeWithoutResponse
          )
            throw Error("Characteristic is not writable");
          if (notify) {
            const rx = await svc.getCharacteristic(notify);
            rx.addEventListener("characteristicvaluechanged", (e) => {
              if (device !== this.device) return;
              const v = e.target.value;
              this.event({
                type: "data",
                hex: hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)),
              });
            });
            await rx.startNotifications();
          }
          this.event({ type: "ready" });
        }
      } catch (e) {
        await this.close();
        throw e;
      }
    }
    async read(reader) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (reader === this.reader) this.receive(value);
        }
      } catch {
        /* Disconnect below. */
      } finally {
        reader.releaseLock();
        if (reader === this.reader) this.event({ type: "closed" });
      }
    }
    choose(id) {
      post({ op: "select", id });
    }
    async send(frame) {
      if (!this.ready || this.busy) throw Error("Device unavailable or busy");
      if (this.profile === "Bridge") {
        const request = this.codec.decode(frame);
        if (request.ack || request.cmd > 182) throw Error("Expected B0–B6");
      }
      if (this.kind === "mock") {
        this.receive(this.sim.write(frame));
        this.onEvent({ type: "mock", frame });
        return;
      }
      if (this.kind === "ble" && frame.length > 20)
        throw Error("Maximum 20 bytes per write");
      if (this.native) {
        post({
          op: this.profile === "E" ? "advertise" : "write",
          hex: hex(frame),
        });
        return;
      }
      this.busy = true;
      try {
        const data = Uint8Array.from(frame);
        if (this.port) {
          const writer = this.port.writable.getWriter();
          try {
            await writer.write(data);
          } finally {
            writer.releaseLock();
          }
        } else if (this.writer.properties.write)
          await this.writer.writeValueWithResponse(data);
        else await this.writer.writeValueWithoutResponse(data);
      } finally {
        this.busy = false;
      }
    }
  }
  globalThis.Lighting = { Link, validatedBody };
});
