/* SPDX-License-Identifier: Apache-2.0 */
function installWire() {
  "use strict";
  const { integer, rust } = Luma;
  function bytes(input) {
    return Array.from(input, (b) => integer(b));
  }
  function hex(input) {
    return bytes(input)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ")
      .toUpperCase();
  }
  function parse(text) {
    const raw = text.replace(/\s/g, "");
    if (!/^(?:[0-9a-f]{2})+$/i.test(raw))
      throw Error("Expected hexadecimal bytes");
    return raw.match(/../g).map((b) => parseInt(b, 16));
  }
  function le(n) {
    return [integer(n, 0, 65535) & 255, n >> 8];
  }
  const maxim = (data) => rust("maxim", { data: bytes(data) });
  const xmodem = (data) => rust("xmodem", { data: bytes(data) });
  const modbus = (data) => rust("modbus", { data: bytes(data) });
  const sizes = {
    176: 2,
    177: 6,
    178: 6,
    179: 12,
    180: 1,
    181: 7,
    182: 0,
    184: 9,
    185: 12,
    186: 12,
  };
  class SerialBridgeV1 {
    constructor(scope) {
      if (!["include", "exclude"].includes(scope))
        throw Error("Select CRC scope");
      this.scope = scope;
    }
    encode(cmd, payload) {
      return rust("encode", { scope: this.scope, cmd, data: bytes(payload) });
    }
    decode(frame) {
      return rust("decode", { scope: this.scope, data: bytes(frame) });
    }
    light(light) {
      return rust("light", { scope: this.scope, light });
    }
    color(light, trigger = false) {
      return rust("color", { scope: this.scope, light, trigger });
    }
    step(step, index) {
      return rust("step", { scope: this.scope, step, index });
    }
    transport(op) {
      return this.encode(180, [integer(op, 0, 4)]);
    }
  }
  // Incoming bytes only. Host commands return short ACKs. Telemetry is length-framed.
  class ResponseStream {
    constructor(codec) {
      this.codec = codec;
      this.queue = [];
    }
    push(chunk) {
      const results = [];
      for (const b of bytes(chunk)) {
        this.queue.push(b);
        while (this.queue.length) {
          const [sync, cmd, n] = this.queue;
          if (sync !== 240 || (cmd != null && sizes[cmd] == null)) {
            this.queue.shift();
            continue;
          }
          if (cmd == null) break;
          if (cmd <= 182) {
            results.push(this.codec.decode(this.queue.splice(0, 2)));
            continue;
          }
          if (n == null) break;
          if (sizes[cmd] !== n) {
            this.queue.shift();
            continue;
          }
          if (this.queue.length < n + 4) break;
          try {
            results.push(this.codec.decode(this.queue.slice(0, n + 4)));
            this.queue.splice(0, n + 4);
          } catch {
            this.queue.shift();
            results.push({ error: "CRC mismatch" });
          }
        }
      }
      return results;
    }
  }
  // Panel notifications may be fragmented, coalesced or mixed with echoes.
  class PanelInput {
    constructor() {
      this.reset();
    }
    reset(group) {
      this.cursor = null;
      this.progress = 0;
      this.recent = new Map();
      this.latest = new Array(16);
      this.select(group);
    }
    // A new binding does not restart the counter on a connected handheld.
    select(group) {
      this.group = group;
      this.observedGroup = null;
      this.hasReports = false;
      this.discardPartial();
    }
    discardPartial() {
      this.queue = [];
    }
    push(bytes) {
      const events = [];
      for (const byte of bytes) {
        this.queue.push(byte);
        while (this.queue.length) {
          const [start, cmd, length] = this.queue;
          if (start !== 240) {
            this.queue.shift();
            continue;
          }
          if (cmd == null) break;
          const size =
            cmd === 190
              ? 8
              : cmd === 184
                ? 9
                : cmd === 185 || cmd === 186
                  ? 12
                  : null;
          if (size == null) {
            this.queue.shift();
            continue;
          }
          if (length == null) break;
          if (size !== length) {
            this.queue.shift();
            continue;
          }
          if (this.queue.length < length + 4) break;
          const frame = this.queue.slice(0, length + 4);
          if (maxim(frame.slice(0, -1)) !== frame.at(-1)) {
            this.queue.shift();
            continue;
          }
          this.queue.splice(0, frame.length);
          if (cmd !== 190) {
            this.hasReports = true;
            continue;
          }
          let event;
          try {
            event = rust("panel", { data: frame });
          } catch {
            continue;
          }
          // Track every group during preview as well as while following.
          // A delayed on may arrive after a newer off. It cannot supply
          // the missing steps needed to prove its own sequence rollover.
          const step = (event.seq - (this.cursor ?? event.seq)) & 255;
          const advance = step < 128 ? step : 0;
          // A gap can reuse a sequence byte without proving a full turn.
          // Retain distinct frames in arrival order until each ages out.
          for (const [key, at] of this.recent) {
            if (this.progress - at < 255) break;
            this.recent.delete(key);
          }
          const key = frame.join(",");
          if (this.recent.has(key)) continue;
          const last = this.latest[event.group];
          if (
            last?.seq === event.seq &&
            this.progress + advance - last.at < 256
          )
            continue;
          // A long gap gives no rollover credit. The next adjacent pair
          // still counts from the newly observed sequence.
          this.cursor = event.seq;
          this.progress += advance;
          this.recent.set(key, this.progress);
          this.latest[event.group] = { seq: event.seq, at: this.progress };
          this.observedGroup = event.group;
          if (event.group === this.group) events.push(event);
        }
      }
      return events;
    }
  }
  class MockTransport {
    constructor(codec) {
      this.codec = codec;
      this.state = {};
    }
    write(frame) {
      const { simulator, reply } = rust("exchange", {
        scope: this.codec.scope,
        data: bytes(frame),
        simulator: this.state,
      });
      this.state = simulator;
      return reply;
    }
  }
  class MeshKeys {
    #keys;
    import({ netKey, appKey }) {
      if (
        ![netKey, appKey].every(
          (k) => typeof k === "string" && /^[a-f0-9]{32}$/i.test(k),
        )
      )
        throw Error("Expected two 128-bit hexadecimal keys");
      this.clear();
      this.#keys = [netKey, appKey].map((k) => Uint8Array.from(parse(k)));
    }
    get ready() {
      return !!this.#keys;
    }
    clear() {
      this.#keys?.forEach((k) => k.fill(0));
      this.#keys = undefined;
    }
  }
  const mesh = {
    service: "1828",
    write: "2add",
    bearer: 0x2a,
    security: "AES-128 CCM / CMAC",
  };
  const ProtocolProfileA = {
    ...mesh,
    integrity: maxim,
    trigger: [0xf7, 1, 2],
    sequence: [14, 15, 16],
  };
  const ProtocolProfileB = {
    service: "fee9",
    seal(body) {
      return rust("profile", { id: "B", data: bytes(body) });
    },
  };
  const ProtocolProfileC = {
    service: "a002",
    characteristics: ["c304", "c305"],
    seal(body) {
      return rust("profile", { id: "C", data: bytes(body) });
    },
    legacy(body) {
      if (body.length !== 5) throw Error("Expected five bytes");
      return rust("profile", { id: "Legacy", data: bytes(body) });
    },
    hue(n) {
      return le(n).reverse();
    },
    frequency(n) {
      return integer(n, 1, 24);
    },
  };
  const ProtocolProfileD = {
    ...mesh,
    notify: "2ade",
    mic: 4,
    sum(body) {
      if (body.length !== 10) throw Error("Expected ten bytes");
      return rust("sum8", { data: bytes(body) });
    },
    color(k, tint, hue) {
      return [
        integer(k, 2300, 10000),
        integer(tint, -10, 10),
        integer(hue, 0, 360),
      ];
    },
  };
  const ProtocolProfileE = {
    cct(step) {
      return 2700 + 38 * integer(step, 0, 100);
    },
    manufacturer({ seq, uuid, group, cmd, data }) {
      if (
        uuid.length !== 3 ||
        data.length !== 5 ||
        ![16, 17, 65, 66, 67, 70, 74, 160, 176, 161].includes(cmd)
      )
        throw Error("Invalid manufacturer fields");
      return rust("profile", {
        id: "E",
        data: bytes([seq, ...uuid, group, cmd, ...data]),
      });
    },
    observe(list) {
      if (list.length !== 9 || list[0] !== 78 || list[1] !== 0x807f)
        throw Error("Unknown observation");
      return {
        readOnly: true,
        uuids: Array.from(list, (v) => integer(v, 0, 65535)),
      };
    },
  };
  const profiles = {
    A: ProtocolProfileA,
    B: ProtocolProfileB,
    C: ProtocolProfileC,
    D: ProtocolProfileD,
    E: ProtocolProfileE,
  };
  globalThis.Wire = {
    hex,
    parse,
    le,
    maxim,
    xmodem,
    modbus,
    SerialBridgeV1,
    ResponseStream,
    PanelInput,
    MockTransport,
    MeshKeys,
    profiles,
  };
}
if (globalThis.lumaReady) globalThis.lumaReady = globalThis.lumaReady.then(installWire);
else installWire();
