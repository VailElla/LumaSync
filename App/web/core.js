// SPDX-License-Identifier: Apache-2.0
globalThis.lumaReady = (async () => {
  "use strict";
  try {
    const module = await WebAssembly.compile(
      Uint8Array.from(atob(globalThis.lumaWasm), (c) => c.charCodeAt(0)),
    );
    delete globalThis.lumaWasm;
    const wasm = (await WebAssembly.instantiate(module)).exports;
    const encoder = new TextEncoder(),
      decoder = new TextDecoder();
    function rust(op, fields = {}) {
      const data = encoder.encode(JSON.stringify({ ...fields, op }));
      const ptr = wasm.reserve(data.byteLength);
      if (!ptr) throw Error("Session exceeds available memory");
      new Uint8Array(wasm.memory.buffer, ptr, data.byteLength).set(data);
      const len = wasm.run();
      const response = JSON.parse(
        decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.output(), len)),
      );
      if (response.error) throw Error(response.error);
      return response.result;
    }
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
    function integer(x, min = 0, max = 255) {
      if (!Number.isInteger(x) || x < min || x > max)
        throw Error("Expected integer " + min + "…" + max);
      return x;
    }
    const effective = (metered, fec, cameraApplied) =>
      rust("effective", { metered, fec, cameraApplied });
    const manual = (energy, max, third = false) =>
      rust("manual", { energy, max, third });
    class Receiver {
      constructor(history = {}) {
        this.history = { ...history };
      }
      receive(group, shot, standardOnly = false) {
        const selected = rust("receive", { shot, standardOnly });
        if (selected && (shot.phase ?? "main") === "main")
          this.history[group] = selected.energy;
        return selected;
      }
      tcm(group, max, third = false) {
        return Object.hasOwn(this.history, group)
          ? manual(this.history[group], max, third)
          : null;
      }
    }
    const initial = rust("defaults");
    const bounds = (settings, limits = {}) =>
      rust("bounds", { settings, limits });
    const target = (group, settings, limits = {}) =>
      rust("target", { group, settings, limits });
    const restore = (state = {}) => rust("normalize", { state });
    const applyLimits = (state) => Object.assign(state, restore(state));
    function withStep(state, index, values) {
      // Keep the same representation as the native desktop session. An echo
      // of our save must not invalidate a subsequent scene confirmation.
      const steps = state.steps.slice();
      steps[index] = { ...(steps[index] || state.light), ...values };
      return restore({ ...state, steps });
    }
    function snapshot({ groups, light, active, steps }) {
      return JSON.parse(JSON.stringify({ groups, light, active, steps }));
    }
    class Presets {
      #pending;
      request(name, action, state) {
        this.cancel();
        if (!name.trim() || !["save", "delete"].includes(action))
          throw Error("Choose a scene");
        this.#pending = {
          confirmation: Symbol(),
          name: name.trim(),
          scene: action === "save" ? snapshot(state) : null,
        };
        return this.#pending.confirmation;
      }
      cancel() {
        this.#pending = null;
      }
      confirm(state, confirmation) {
        if (!this.#pending || this.#pending.confirmation !== confirmation)
          return false;
        const { name, scene } = this.#pending;
        this.cancel();
        Object.assign(state, rust("preset", { state, name, scene }));
        return true;
      }
    }
    const property = (group, key, value) =>
      rust("property", { group, key, value });
    globalThis.Luma = {
      rust,
      integer,
      clamp,
      effective,
      manual,
      Receiver,
      defaults: initial.settings,
      bounds,
      target,
      applyLimits,
      withStep,
      restore,
      snapshot,
      Presets,
      property,
      keys: Object.keys(initial.groups)
        .sort((a, b) => "ABCDEF123".indexOf(a) - "ABCDEF123".indexOf(b))
        .join(""),
      lightDefaults: initial.light,
    };
  } catch (error) {
    document.getElementById("panel").textContent =
      "LumaSync · " + error.message;
    throw error;
  }
})();
