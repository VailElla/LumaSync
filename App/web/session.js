// SPDX-License-Identifier: Apache-2.0
// Windows and macOS share one Rust transaction handler with their native CLI.
// Snapshot differences are sent at field granularity; no device identifiers,
// raw GATT packets or imported keys are included in the persisted studio.
globalThis.lumaReady = globalThis.lumaReady.then(() => {
  "use strict";
  const native = window.webkit?.messageHandlers?.desktop;
  if (!native && location.origin !== "http://127.0.0.1:43167") return;
  const owner = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function edits(before, after) {
    const changes = [];
    function visit(a, b, path) {
      if (same(a, b)) return;
      if (
        a &&
        typeof a === "object" &&
        !Array.isArray(a) &&
        path[0] !== "history"
      ) {
        for (const key of Object.keys(a))
          visit(a[key], b[key], path.concat(key));
      } else changes.push({ path, before: a, after: b });
    }
    visit(before, after, []);
    return changes;
  }
  async function post(request) {
    const body = JSON.stringify(request);
    const response = native
      ? JSON.parse(await native.postMessage(body))
      : await (
          await fetch("/session", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-LumaSync": "1" },
            body,
            cache: "no-store",
          })
        ).json();
    if (!response.ok) throw Error(response.error);
    return response.result;
  }
  class SharedStudio {
    constructor(read, replace, report, link, broadcast) {
      this.broadcast = broadcast;
      this.read = read;
      this.replace = replace;
      this.report = report;
      this.link = link;
      this.sharing = false;
      this.busy = false;
    }
    schedule(ms = 100) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.sync(), ms);
    }
    save() {
      this.changed = true;
      this.schedule();
    }
    share(enabled) {
      this.release = this.sharing && !enabled;
      this.sharing = enabled;
      this.schedule(0);
    }
    deliver(d) {
      const codec = this.link.codec;
      const receipt = (status, response) => {
        if (!this.sharing || this.link.codec !== codec) return;
        this.receipt = { id: d.id, status, response };
        this.schedule(0);
      };
      if (d.intent && this.sharing && this.link.direct) {
        this.broadcast(d.intent).then(
          () => receipt("advertised"),
          (e) => {
            receipt("failed");
            this.report(e.message);
          },
        );
        return;
      }
      if (!this.sharing || !this.link.bridge || this.link.pending || d.intent) {
        receipt("failed");
        return;
      }
      const bytes = Wire.parse(d.tx);
      this.link
        .request(bytes, 3000, () => receipt("written"))
        .then(
          (r) => {
            receipt(
              "acknowledged",
              Wire.hex(r.ack ? [240, r.cmd] : codec.encode(r.cmd, r.payload)),
            );
          },
          (e) => {
            if (e.message !== "No controller reply") receipt("failed");
            this.report(e.message);
          },
        );
      this.report("CLI · TX " + d.tx);
    }
    async sync() {
      if (this.busy) {
        this.changed = true;
        return;
      }
      this.busy = true;
      this.changed = false;
      const start = copy(this.read());
      const req = {
        since: this.revision,
        changes: this.base ? edits(this.base, start) : [],
      };
      if (this.sharing || this.release) {
        Object.assign(req, {
          owner,
          scope: this.link.codec?.scope,
          detected: this.link.detected,
          direct: this.link.direct,
          release: this.release,
          receipt: this.receipt,
        });
        this.receipt = undefined;
        this.release = false;
      }
      const codec = this.link.codec;
      try {
        const r = await post(req);
        this.revision = r.revision;
        if (r.state) {
          this.base = copy(r.state);
          const current = this.read();
          // Preserve edits made after this request left the window.
          const later = edits(start, current);
          for (const edit of later) {
            const keys = [...edit.path],
              key = keys.pop();
            const object = keys.reduce((o, k) => o[k], r.state);
            if (same(object[key], edit.before)) object[key] = edit.after;
            else this.report("Conflict · refreshed");
          }
          if (!same(current, r.state)) this.replace(r.state);
        }
        if (r.delivery && codec === this.link.codec) this.deliver(r.delivery);
        this.error = null;
      } catch (e) {
        if (this.sharing) this.share(false);
        // Never automatically replay a hardware write or stale change.
        this.base = null;
        this.revision = undefined;
        if (this.error !== e.message) this.report(e.message);
        this.error = e.message;
      } finally {
        this.busy = false;
        this.schedule(
          this.changed || this.receipt ? 30 : this.sharing ? 320 : 1100,
        );
      }
    }
  }
  globalThis.SharedStudio = SharedStudio;
});
