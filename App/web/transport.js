// SPDX-License-Identifier: Apache-2.0
globalThis.lumaReady = globalThis.lumaReady.then(() => {
  "use strict";
  const { profiles, ResponseStream, SerialBridgeV1, hex, parse } = Wire;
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
  const windows =
    !native &&
    location.origin === "http://127.0.0.1:43167" &&
    /Win/i.test(navigator.platform);
  const apple =
    !!window.webkit?.messageHandlers?.lighting && !window.AndroidBridge;
  const publisher = apple && window.webkit.messageHandlers.broadcast;
  const canHost =
    windows || !!(publisher && window.webkit.messageHandlers.desktop);
  const relay = {
    service: "a0788c80-c6fd-4c57-8d63-482fa2f3b913",
    write: "a0788c81-c6fd-4c57-8d63-482fa2f3b913",
  };
  async function radio(op, packet, guard) {
    if (publisher) return publisher.postMessage({ op, ...guard });
    if (!windows) throw Error("Advertising unavailable");
    const result = await (
      await fetch("/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-LumaSync": "1" },
        body: JSON.stringify({ op, packet, ...guard }),
        cache: "no-store",
      })
    ).json();
    if (!result.ok) throw Error(result.error);
    return result.result;
  }

  // Keep one locally generated transmitter ID across restarts. The lamp
  // group, the handheld group and the application scene are independent.
  class Transmitter {
    constructor() {
      this.key = "lumasync.broadcast.v1";
      const saved = this.read();
      this.id =
        saved?.id ?? Array.from(crypto.getRandomValues(new Uint8Array(3)));
      this.seq = saved?.seq ?? 0;
      this.group = saved?.group ?? 1;
      this.groups = new Set(saved?.groups);
    }
    read() {
      let saved;
      try {
        saved = JSON.parse(localStorage.getItem(this.key));
      } catch {}
      const byte = (n) => Number.isInteger(n) && n >= 0 && n < 256;
      if (
        !Array.isArray(saved?.id) ||
        saved.id.length !== 3 ||
        !saved.id.every(byte)
      )
        return;
      return {
        id: saved.id,
        seq: byte(saved.seq) ? saved.seq : 0,
        group: byte(saved.group) ? saved.group : 1,
        groups: Array.isArray(saved.groups) ? saved.groups.filter(byte) : [],
      };
    }
    // Persist only the change made by this window. Other windows can have
    // different selected groups but must not undo each other's saved lamps.
    save({ confirmed, next } = {}) {
      const saved = this.read();
      const id = saved?.id ?? this.id;
      const seq = next ?? saved?.seq ?? this.seq;
      const groups = new Set(saved?.groups ?? this.groups);
      if (confirmed === true) groups.add(this.group);
      if (confirmed === false) groups.delete(this.group);
      try {
        localStorage.setItem(
          this.key,
          JSON.stringify({ id, group: this.group, seq, groups: [...groups] }),
        );
      } catch {
        throw Error("Transmitter storage unavailable");
      }
      Object.assign(this, { id, seq, groups });
    }
    get known() {
      return this.groups.has(this.group);
    }
    exclusive(task) {
      // Coordinate same-origin windows even when two separate UI processes
      // are open. Desktop sequence allocation also uses the Rust file lock.
      return navigator.locks ? navigator.locks.request(this.key, task) : task();
    }
    packet(intent, sequence, test) {
      const stored = this.read();
      if (!test && !stored?.groups.includes(this.group))
        throw Error("Connection changed");
      const id = stored?.id ?? this.id;
      const seq = sequence ?? stored?.seq ?? this.seq;
      const packet = Luma.rust("advertisement", {
        output: { id, group: this.group },
        seq,
        intent,
      });
      this.save({ next: (seq + 1) % 256 });
      return packet;
    }
  }
  const channels = new Map();
  window.lumaEvent = (e) => channels.get(e.channel || "light")?.event(e);
  class Link {
    constructor(onEvent, channel = "light") {
      this.channel = channel;
      channels.set(channel, this);
      this.connection = 0;
      this.post = (message) =>
        post({ ...message, channel, connection: this.connection });
      this.onEvent = onEvent;
      this.keys = new Wire.MeshKeys();
      this.native = !!native;
      this.serial = this.native
        ? !!window.webkit?.messageHandlers?.desktop
        : !!navigator.serial;
      this.idle();
    }
    setCodec(scope) {
      this.codec = new SerialBridgeV1(scope);
      this.stream = new ResponseStream(this.codec);
    }
    idle() {
      ++this.connection;
      this.generation = this.lastGeneration = undefined;
      this.busy = false;
      this.listeners?.abort();
      this.listeners = null;
      clearTimeout(this.timer);
      this.pending?.fail(Error("Disconnected"));
      this.nativeWrite?.fail(Error("Disconnected"));
      this.writeEvents = false;
      this.kind = "idle";
      this.detected = false;
      this.ready = false;
      this.codec = this.stream = this.status = null;
      this.profile = this.name = "";
      this.devices = [];
      this.scanning = this.connecting = this.reconnecting = false;
    }
    get viaRelay() {
      return this.profile === "Direct" && this.kind === "ble";
    }
    get direct() {
      return this.ready && this.profile === "Direct";
    }
    get bridge() {
      return this.ready && this.profile === "Bridge";
    }
    get output() {
      return this.bridge && (!this.detected || !!this.status);
    }
    connectingNow() {
      const { connection } = this;
      this.connecting = true;
      this.scanning = false;
      this.timer = setTimeout(
        () => this.event({ type: "error", connection, text: "Connection timed out" }),
        this.profile === "Direct" ? 60000 : 15000,
      );
      this.onEvent({ type: "connecting" });
    }
    async close() {
      const { reader, port, device, serialWriter } = this;
      this.cancelPublication();
      this.keys.clear();
      if (publisher && this.kind === "local")
        radio("close", null, { connection: this.connection }).catch(() => {});
      else if (this.native && this.kind !== "idle") this.post({ op: "close" });
      this.port = this.reader = this.device = this.writer = null;
      this.serialWriter = null;
      this.idle();
      device?.gatt?.disconnect();
      if (port) {
        await Promise.all([
          reader?.cancel().catch(() => {}),
          serialWriter?.abort(Error("Disconnected")).catch(() => {}),
        ]);
        await port.close().catch(() => {});
      }
    }
    event(e) {
      if (this.kind === "idle") return;
      // A WebView may deliver an already posted event after a reconnect.
      if (e.connection != null && e.connection !== this.connection) return;
      // Android keeps the selection across retries. A new subscription,
      // however, must never inherit a callback posted by the previous GATT.
      if (e.type === "ready") {
        if (this.ready) return;
        if (this.lastGeneration != null && !(e.generation > this.lastGeneration)) return;
      } else if (e.generation != null && e.generation !== this.generation) return;
      if (e.type === "reconnecting") {
        // The native service owns retry timing. Retain only the selection.
        clearTimeout(this.timer);
        this.ready = false;
        this.generation = undefined;
        this.connecting = this.reconnecting = true;
        this.pending?.fail(Error("Disconnected"));
        this.nativeWrite?.fail(Error("Disconnected"));
        this.keys.clear();
        this.status = null;
        if (this.profile === "Bridge") this.setCodec(this.codec.scope);
        this.onEvent(e);
        return;
      }
      if (e.type === "error" || e.type === "closed" || e.type === "inspected") {
        const name = this.name;
        this.close();
        this.onEvent({ ...e, name });
        return;
      }
      if (e.type === "discarded") {
        this.pending?.fail(Error("Connection changed"));
        this.nativeWrite?.fail(Error("Connection changed"));
        return;
      }
      if (e.type === "written") {
        this.nativeWrite?.accept();
        return;
      }
      if (e.type === "superseded") {
        if (this.direct && e.publication !== this.pending?.publication) return;
        this.nativeWrite?.fail(Error("Superseded"));
        this.pending?.fail(Error("Superseded"));
        return;
      }
      if (e.type === "interrupted") {
        this.pending?.fail(Error("Disconnected"));
        return;
      }
      if (e.type === "published" || e.type === "deliveryExpired") {
        if (!this.direct || !this.pending) return;
        if (window.lumaNativeFollow && e.publication !== this.pending.publication) return;
        if (e.type === "deliveryExpired") this.pending.fail(Error("Delivery expired"));
        else this.pending.accept();
        return;
      }
      if (e.type === "ready") {
        if (this.profile === "Nearby") {
          if (!e.detected) return;
          this.detected = true;
          this.profile = "Bridge";
          this.hasReplies = true;
          this.setCodec("include");
        }
        clearTimeout(this.timer);
        this.generation = this.lastGeneration = e.generation;
        this.ready = true;
        this.writeEvents = !!e.writeEvents;
        this.scanning = this.connecting = this.reconnecting = false;
      }
      if (e.type === "scanEnd") this.scanning = false;
      if (e.type === "found") {
        if (!this.scanning || this.devices.some((d) => d.id === e.id)) return;
        // A device may advertise its address in place of a friendly name.
        if (/^(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}$/i.test(e.name)) e.name = "";
        this.devices.push(e);
      }
      if (e.type === "data") {
        if (!this.ready || !e.hex) return;
        let data;
        try {
          data = parse(e.hex);
        } catch {
          return;
        }
        if (this.profile === "Panel") {
          this.onEvent({ type: "input", bytes: data });
        } else if (this.profile === "Bridge") this.receive(data);
        else
          this.onEvent({
            type: "notice",
            text: "RX · " + data.length + " bytes",
          });
        return;
      }
      this.onEvent(e);
    }
    receive(bytes) {
      if (!this.bridge) return;
      const { stream, pending } = this;
      const { items, reply } = stream.read(bytes, pending?.cmd);
      for (const r of items) {
        if (this.stream !== stream) break;
        if (r === reply && pending === this.pending) pending?.accept(r);
        this.onEvent({ type: "rx", result: r });
      }
    }
    // The controller can acknowledge a command without confirming actual light output.
    // Keep just one unlabelled ACK in flight across the UI and the desktop CLI.
    request(frame, timeout = 3000, written, source) {
      if (!this.bridge || this.pending || this.nativeWrite || this.busy)
        return Promise.reject(Error("Device unavailable or busy"));
      const cmd = frame[1];
      const query = cmd === 182;
      this.stream.begin(cmd);
      return new Promise((resolve, reject) => {
        let settle;
        const done = new Promise((resume) => {
          settle = resume;
        });
        const finish = (callback, value) => {
          if (this.pending !== request) return;
          this.pending = null;
          clearTimeout(timer);
          callback(value);
          settle(callback === resolve);
        };
        // A peripheral notification can beat the platform write callback.
        // Wait for both before handing the characteristic to another writer.
        let sent = false,
          response;
        const request = (this.pending = {
          cmd,
          done,
          fail: (error) => finish(reject, error),
          accept: (reply) => {
            if (!sent) {
              response ??= reply;
              return;
            }
            if (query) this.status = reply.info;
            finish(resolve, reply);
          },
        });
        const timer = setTimeout(() => {
          if (this.pending !== request) return;
          // A delayed ACK carries no transaction ID. Retire the connection
          // before another write of the same command can be attempted.
          request.fail(Error("No controller reply"));
          this.event({ type: "error", text: "No controller reply" });
        }, timeout);
        this.send(frame, source, request).then(() => {
          if (this.pending !== request) return;
          sent = true;
          written?.();
          if (response) request.accept(response);
        }, request.fail);
      });
    }
    openTransmitter(viaRelay = false) {
      return this.connect({
        kind: viaRelay ? "ble" : "local",
        profile: "Direct",
        ...(viaRelay ? relay : {}),
      });
    }
    cancelPublication(source) {
      const tx = this.pending;
      if (!tx?.cancel || (source && source !== tx.source)) return;
      tx.cancel();
      tx.cancel = undefined;
    }
    publish(packet, guard, source, cancel) {
      if (!this.direct || this.pending)
        return Promise.reject(Error("Device unavailable or busy"));
      return new Promise((resolve, reject) => {
        let resume;
        const done = new Promise((settle) => {
          resume = settle;
        });
        const finish = (callback, value) => {
          if (this.pending !== tx) return;
          this.pending = null;
          clearTimeout(timer);
          callback(value);
          resume(callback === resolve);
        };
        // An iOS publication can outlive the page or wait behind a reconnect.
        const publication = window.lumaNativeFollow && this.viaRelay
          ? crypto.getRandomValues(new Uint32Array(4)).join("-") : undefined;
        const tx = (this.pending = {
          publication,
          done,
          fail: (error) => finish(reject, error),
          accept: () => finish(resolve),
          source,
          cancel: publication ? () => {
            this.post({ op: "cancel", publication });
            tx.fail(Error("Connection changed"));
          } : cancel,
        });
        const timer = setTimeout(
          () => publication ? tx.fail(Error("Advertising timed out"))
                            : this.event({ type: "error", text: "Advertising timed out" }),
          9000,
        );
        if (publisher && !this.viaRelay) {
          try {
            const words = Luma.rust("mobileAdvertisement", { data: packet });
            radio("publish", null, {
              connection: this.connection,
              words,
              pair: packet[14] === 16,
              expiresAt: guard.expiresAt,
            }).then(tx.accept, tx.fail);
          } catch (error) {
            tx.fail(error);
          }
        } else if (this.native) {
          try {
            this.post({
              op: this.viaRelay ? "write" : "advertise",
              hex: hex(packet),
              ...(window.AndroidBridge && { panelGeneration: source?.panelGeneration }),
              expiresAt: guard.expiresAt,
              ...(publication ? { publication, liveField: guard.liveField } : {}),
            });
          } catch (error) {
            tx.fail(error);
          }
        } else {
          radio("publish", packet, guard).then((r) => {
            if (r.status === "advertised") tx.accept();
            else tx.fail(Error("Advertising failed"));
          }, tx.fail);
        }
      });
    }
    async connect({ kind, profile, scope, service, write, notify, path }) {
      if (this.kind !== "idle") throw Error("Disconnect first");
      const connection = this.connection;
      const current = () => connection === this.connection;
      if (kind === "serial") profile = "Bridge";
      if (profile === "Bridge") this.setCodec(scope);
      if (profile === "Direct") this.codec = {};
      if (kind === "ble" && !["E", "Nearby"].includes(profile)) {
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
      this.scanning = kind === "ble" && profile !== "E";
      this.hasReplies = kind === "serial" || !!notify;
      this.profile = profile;
      this.kind = kind;
      this.ready = false;
      try {
        if (publisher && kind === "local") {
          if (!canHost && this.channel === "light") {
            this.listeners = new AbortController();
            document.addEventListener("visibilitychange", () => {
              if (current() && document.hidden) this.event({ type: "closed" });
            }, { signal: this.listeners.signal });
          }
          await radio("open", null, { connection });
          if (current()) this.event({ type: "ready" });
        } else if (this.native) {
          this.post({
            op: kind === "serial" ? "serial" : "scan",
            profile,
            scope,
            service,
            write,
            notify,
            path,
          });
        } else if (kind === "local") {
          const session = this.codec;
          const info = await radio("status");
          if (session !== this.codec) return;
          if (!info.available) throw Error("Advertising unavailable");
          this.event({ type: "ready" });
        } else if (kind === "serial") {
          if (!navigator.serial) throw Error("Web Serial unavailable");
          const port = await navigator.serial.requestPort();
          if (!current()) return;
          await port.open({
            baudRate: 115200,
            dataBits: 8,
            stopBits: 1,
            parity: "none",
            flowControl: "none",
          });
          if (!current()) {
            if (this.port !== port) await port.close();
            return;
          }
          this.port = port;
          this.reader = port.readable.getReader();
          this.read(this.reader);
          this.event({ type: "ready" });
        } else {
          if (!navigator.bluetooth) throw Error("Bluetooth unavailable");
          if (profile === "E") throw Error("Use Android for advertising");
          const device = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices:
              profile === "Nearby"
                ? ["fec0", "1828", "fee9", "a002"].map(uuid)
                : [service],
          });
          if (!current()) return;
          const other = channels.get(
            this.channel === "light" ? "panel" : "light",
          );
          if (device.id && other?.device?.id === device.id)
            throw Error("Choose a separate device");
          this.device = device;
          this.name = device.name || "";
          this.connectingNow();
          // Browsers can reuse both the device and characteristic objects.
          // Remove old listeners and guard events already on the event loop.
          this.listeners = new AbortController();
          const { signal } = this.listeners;
          device.addEventListener(
            "gattserverdisconnected",
            () => {
              if (current()) this.event({ type: "closed" });
            },
            { signal },
          );
          const server = await device.gatt.connect();
          if (!current()) {
            if (
              this.device?.id !== device.id &&
              other?.device?.id !== device.id
            )
              device.gatt.disconnect();
            return;
          }
          let svc;
          if (profile === "Nearby") {
            try {
              svc = await server.getPrimaryService(uuid("fec0"));
              write = uuid("fec7");
              notify = uuid("fec8");
            } catch (error) {
              if (error.name !== "NotFoundError") throw error;
            }
          }
          if (profile === "Nearby" && !svc) {
            const services = [];
            for (const id of ["1828", "fee9", "a002"]) {
              if (!current()) return;
              try {
                await server.getPrimaryService(uuid(id));
                services.push(id);
              } catch (e) {
                if (e.name !== "NotFoundError") throw e;
              }
            }
            if (current()) this.event({ type: "inspected", services });
            return;
          }
          svc ??= await server.getPrimaryService(service);
          if (!current()) return;
          if (profile !== "Panel") {
            const writer = await svc.getCharacteristic(write);
            if (!current()) return;
            this.writer = writer;
            if (
              !this.writer.properties.write &&
              !this.writer.properties.writeWithoutResponse
            )
              throw Error("Characteristic is not writable");
          }
          if (notify) {
            const rx = await svc.getCharacteristic(notify);
            if (!current()) return;
            if (rx.properties && !rx.properties.notify && !rx.properties.indicate)
              throw Error("Notification characteristic unavailable");
            rx.addEventListener(
              "characteristicvaluechanged",
              (e) => {
                if (!current()) return;
                const v = e.target.value;
                if (!v?.byteLength) return;
                this.event({
                  type: "data",
                  hex: hex(
                    new Uint8Array(v.buffer, v.byteOffset, v.byteLength),
                  ),
                });
              },
              { signal },
            );
            await rx.startNotifications();
          }
          if (current())
            this.event({ type: "ready", detected: profile === "Nearby" });
        }
      } catch (e) {
        if (!current()) return;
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
      const choice = this.devices.find((d) => d.id === id);
      if (
        !choice ||
        choice.connectable === false ||
        this.ready ||
        this.connecting
      )
        return;
      this.name = choice.name || "";
      this.devices = [];
      this.connectingNow();
      this.post({ op: "select", id });
    }
    async send(frame, source, owner) {
      if (this.profile === "Panel" || !this.ready || this.busy ||
          (this.pending && this.pending !== owner))
        throw Error("Device unavailable or busy");
      if (this.profile === "Bridge") {
        const cmd = this.codec.hostCommand(frame);
        if (!this.output && cmd !== 182) throw Error("Read status first");
      }
      if (this.kind === "ble" && frame.length > 20)
        throw Error("Maximum 20 bytes per write");
      if (this.native) {
        const message = {
          op: this.profile === "E" ? "advertise" : "write",
          hex: hex(frame),
          ...(window.AndroidBridge && {
            generation: this.generation,
            panelGeneration: source?.panelGeneration,
          }),
          ...(window.lumaNativeFollow && source?.preview ? { liveField: "snapshot" } : {}),
        };
        if (!this.bridge || !this.writeEvents) return this.post(message);
        if (this.nativeWrite) throw Error("GATT busy");
        return new Promise((resolve, reject) => {
          const finish = (callback, value) => {
            clearTimeout(timer);
            this.nativeWrite = null;
            callback(value);
          };
          const timer = setTimeout(
            () => this.event({ type: "error", text: "GATT write timed out" }),
            3000,
          );
          this.nativeWrite = {
            accept: () => finish(resolve),
            fail: (error) => finish(reject, error),
          };
          try {
            this.post(message);
          } catch (error) {
            this.nativeWrite.fail(error);
          }
        });
      }
      const connection = this.connection;
      this.busy = true;
      try {
        const data = Uint8Array.from(frame);
        if (this.port) {
          const writer = this.port.writable.getWriter();
          this.serialWriter = writer;
          try {
            await writer.write(data);
          } finally {
            if (this.serialWriter === writer) this.serialWriter = null;
            writer.releaseLock();
          }
        } else if (this.writer.properties.write)
          await this.writer.writeValueWithResponse(data);
        else await this.writer.writeValueWithoutResponse(data);
        if (this.connection !== connection) throw Error("Disconnected");
      } finally {
        if (this.connection === connection) this.busy = false;
      }
    }
  }
  globalThis.Lighting = {
    Link,
    validatedBody,
    Transmitter,
    windows,
    apple,
    canHost,
    radio,
    supportsDirect: !!native || windows,
  };
});
