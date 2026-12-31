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
    hostCommand(frame) {
      return rust("host", { scope: this.scope, data: bytes(frame) });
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
  // Native serial, WebAssembly and JavaScriptCore use the same Rust framer.
  // The suffix and its transaction boundaries belong to this subscription.
  function receive(stream, chunk, scope, panel, request) {
    const { items, tail, answer, cursor } = rust("stream", {
      scope, panel, request, cursor: stream.framing, data: stream.queue.concat(bytes(chunk)),
    });
    stream.framing = cursor;
    stream.queue = tail;
    return { items, reply: items[answer] };
  }
  class ResponseStream {
    constructor(codec) {
      this.codec = codec;
      this.queue = [];
      this.framing = {};
    }
    push(chunk) {
      return this.read(chunk).items;
    }
    begin(cmd) {
      // Keep framing earlier telemetry, but never count it as a new reply.
      this.framing.noAck = this.queue.length;
      if (cmd === 0xb6) this.framing.previous = this.queue.length;
    }
    read(chunk, cmd) {
      return receive(this, chunk, this.codec.scope, false, cmd);
    }
  }
  class PanelInput {
    constructor() {
      this.reset();
    }
    reset(group) {
      this.queue = [];
      this.framing = {};
      this.cursor = null;
      this.progress = this.span = 0;
      this.recent = new Map();
      this.latest = new Array(16);
      this.select(group);
    }
    // Older snapshots contain [frame key, progress] pairs. An optional
    // third flag marks a slot where more than one value was observed.
    history() {
      return {
        cursor: this.cursor, progress: this.progress, span: this.span,
        recent: [...this.recent.values()], latest: this.latest,
      };
    }
    restore({ cursor, progress, span = 0, recent, latest }) {
      this.reset(this.group);
      this.cursor = cursor;
      this.progress = progress;
      this.span = span;
      if (latest) this.latest = latest;
      for (const [key, at, conflict] of recent) {
        const [, , , , , seq, group] = key.split(",").map(Number);
        const slot = integer(group, 0, 15) * 256 + integer(seq);
        const reused = this.recent.delete(slot);
        this.recent.set(slot, [key, at, !!conflict || reused]);
      }
    }
    // A new binding does not restart the counter on a connected handheld.
    select(group) {
      this.group = group;
      this.observedGroup = null;
      this.hasReports = false;
      this.discardPartial();
    }
    discardPartial() {
      // Consume the rest of the old packet without forwarding its contents.
      this.framing.previous = this.queue.length;
    }
    push(chunk) {
      const events = [];
      const { items } = receive(this, chunk, "include", true);
      for (const { report, event, frame } of items) {
        if (report) {
          this.hasReports = true;
          continue;
        }
        const step = (event.seq - (this.cursor ?? event.seq)) & 255;
        if (!step && this.cursor !== null) continue;
        const advance = step < 128 ? step : 0;
        const key = frame.join(",");
        const slot = event.group * 256 + event.seq;
        const previous = this.recent.get(slot);
        // A missing event inside a known forward interval can arrive late.
        // It must not rewind the cursor and earn the same progress again.
        if (!previous && step >= 128 && 256 - step <= this.span) continue;
        const last = this.latest[event.group];
        if (last?.seq === event.seq && this.progress + advance - last.at < 256)
          continue;
        let reused = false;
        if (previous) {
          const [copy, at, conflict] = previous;
          const age = this.progress - at;
          // After an intervening change a different frame can reuse a byte
          // across a gap. Keep one bounded slot and suppress both copies
          // until independent progress establishes a new turn.
          if (age < 255 && (key === copy || conflict)) continue;
          reused = age + advance < 256;
        }
        this.cursor = event.seq;
        this.span = step < 128 ? Math.min(128, this.span + step) : 0;
        this.progress += advance;
        for (const [old, [, at]] of this.recent) {
          if (this.progress - at < 256) break;
          this.recent.delete(old);
        }
        this.recent.delete(slot);
        this.recent.set(slot, [key, this.progress, reused]);
        this.latest[event.group] = { seq: event.seq, at: this.progress };
        this.observedGroup = event.group;
        if (event.group === this.group) events.push(event);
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
