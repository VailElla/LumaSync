// SPDX-License-Identifier: Apache-2.0
// Windows and macOS share one Rust transaction handler with their native CLI.
// Snapshot differences are sent at field granularity; no device identifiers,
// raw GATT packets or imported keys are included in the persisted studio.
globalThis.lumaReady = globalThis.lumaReady.then(() => {
  "use strict";
  const native = window.webkit?.messageHandlers?.desktop;
  if (!native && location.origin !== "http://127.0.0.1:43167") return;
  const newOwner = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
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
            keepalive: !!request.cancelPublication,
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
      this.owner = null;
      this.revoked = [];
      this.busy = false;
    }
    schedule(ms = 100) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.sync(), ms);
    }
    save(onStored) {
      // Several edits can share one transaction. Only the latest requested
      // confirmation should be displayed, and only for its own response.
      if (onStored) this.onStored = onStored;
      // A sustained sweep must not keep deferring the sharing heartbeat.
      if (this.changed) return;
      this.changed = true;
      this.schedule();
    }
    get sharing() {
      return this.owner !== null;
    }
    share(enabled) {
      if (enabled === this.sharing) return;
      // Re-enabling the switch, even on the same group, is a new lease.
      // Do not let a slow poll erase the outstanding release.
      if (this.owner) {
        this.link.cancelPublication(this.owner);
        this.revoked.push(this.owner);
      }
      this.owner = enabled ? newOwner() : null;
      this.receipt = undefined;
      this.schedule(0);
    }
    reserve(seed, ticket) {
      return post({ reserve: { seed, ticket, local: Lighting.windows } });
    }
    cancelPublication(id) {
      // Send immediately, even during a slow poll or when the tab closes.
      return post({ cancelPublication: id }).catch((e) =>
        this.report(e.message),
      );
    }
    deliver(d, owner) {
      const codec = this.link.codec;
      const current = () => this.owner === owner && this.link.codec === codec;
      const receipt = (status, response) => {
        if (!current()) return;
        this.receipt = { id: d.id, status, response };
        this.schedule(0);
      };
      if (Date.now() >= d.expiresAt) {
        receipt("failed");
        return;
      }
      if (d.intent && this.sharing && this.link.direct) {
        this.broadcast(d.intent, { owner, id: d.id }, d.expiresAt).then(
          () => receipt("advertised"),
          (e) => {
            if (!current()) return;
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
            if (!current()) return;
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
      const onStored = this.onStored;
      const start = copy(this.read());
      const req = {
        since: this.revision,
        changes: this.base ? edits(this.base, start) : [],
      };
      const owner = this.owner;
      if (owner) {
        Object.assign(req, {
          owner,
          scope: this.link.codec?.scope,
          detected: this.link.detected,
          direct: this.link.direct,
          receipt: this.receipt,
        });
        this.receipt = undefined;
      }
      const codec = this.link.codec;
      try {
        while (this.revoked.length) {
          const previous = this.revoked[0];
          await post({ owner: previous, release: true, since: this.revision });
          this.revoked.shift();
        }
        if (owner !== this.owner || codec !== this.link.codec) {
          this.changed = true;
          return;
        }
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
        if (onStored && onStored === this.onStored) {
          this.onStored = null;
          onStored(this.base);
        }
        if (
          r.delivery &&
          owner &&
          this.owner === owner &&
          codec === this.link.codec
        )
          this.deliver(r.delivery, owner);
        this.error = null;
      } catch (e) {
        if (this.sharing && owner === this.owner) this.share(false);
        // Never automatically replay a hardware write or stale change.
        this.base = null;
        this.revision = undefined;
        if (this.onStored || this.error !== e.message) this.report(e.message);
        this.onStored = null;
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
