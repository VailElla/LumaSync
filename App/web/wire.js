/* SPDX-License-Identifier: Apache-2.0 */
globalThis.lumaReady = globalThis.lumaReady.then(() => {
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
    MockTransport,
    MeshKeys,
    profiles,
  };
});
