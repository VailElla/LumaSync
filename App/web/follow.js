// SPDX-License-Identifier: Apache-2.0
// Runs in the iOS application process. All calls are synchronous on the
// CoreBluetooth delegate queue, including sequence reservation and expiry.
globalThis.Follow = class {
  constructor() {
    this.input = new Wire.PanelInput();
    this.jobs = [];
  }
  bind(route) {
    this.stop();
    this.route = route;
    this.input.select(route.panelGroup);
  }
  replyStream(scope) {
    if (this.stream?.codec.scope !== scope)
      this.stream = new Wire.ResponseStream(new Wire.SerialBridgeV1(scope));
    return this.stream;
  }
  stop() {
    this.jobs = this.jobs.filter((item) => item.manual);
    this.route = null;
    this.receipt = null;
    if (this.flight) this.flight.value = null;
    this.input.select();
  }
  disconnectInput() {
    this.stop();
    this.input.reset();
  }
  disconnectOutput() {
    this.stop();
    this.lost();
  }
  lost() {
    // An ATT write already handed off may have reached the lamp.
    this.flight = null;
    this.stream = null;
    this.jobs = this.jobs.filter((item) => !item.manual);
  }
  snapshot() {
    return JSON.stringify({ route: this.route, ...this.input.history() });
  }
  restore(json) {
    const { route, ...history } = JSON.parse(json);
    this.disconnectOutput();
    this.superseded = undefined;
    this.bind(route);
    this.input.restore(history);
    return route;
  }
  panel(bytes, now = Date.now()) {
    const route = this.route;
    const values = this.input.push(bytes);
    for (const value of values) {
      if (!route) continue;
      const expires = now + 8000;
      if (route.direct) {
        for (const intent of Luma.rust("panelChanges", { panel: value })) {
          this.supersede(intent.command);
          this.jobs.push({ intent, expires });
        }
      } else {
        const { on, dim, cct } = value;
        const bytes = new Wire.SerialBridgeV1(route.scope).light({
          ...route.output, on, dim, cct,
        });
        this.supersede("snapshot");
        this.jobs.push({ bytes, value, expires, replies: route.replies, scope: route.scope });
      }
    }
    return values.length > 0;
  }
  // One page request can be waiting behind a native write or a reconnect.
  // Keep explicit actions ordered and never recall a submitted ATT write.
  supersede(field) {
    const barrier = this.jobs.findLastIndex((item) => item.manual && !item.field);
    this.jobs = this.jobs.filter((item, i) => {
      if (i <= barrier) return true;
      const previous = item.field || item.intent?.command || "snapshot";
      if (field !== "off" && previous !== field) return true;
      if (item.manual) this.superseded = item.publication;
      return false;
    });
  }
  takeSuperseded() {
    const publication = this.superseded;
    this.superseded = undefined;
    return publication;
  }
  manual(bytes, direct, scope, replies, expires, publication, field) {
    if (field) this.supersede(field);
    else if (!direct && bytes[1] === 177)
      this.jobs = this.jobs.filter((item) => item.manual);
    this.jobs.push({
      bytes, direct, scope, replies, expires, publication, manual: true,
      field: field === "off" ? undefined : field,
    });
  }
  cancel(publication) {
    if (publication) this.jobs = this.jobs.filter((item) => item.publication !== publication);
  }
  discardUnsent() {
    this.flight = null;
  }
  // Foreground UUID advertising and GATT relay writes share one sequence.
  reserve(seed) {
    const seq = this.seq ?? seed;
    this.seq = (seq + 1) & 255;
    return seq;
  }
  next(now = Date.now()) {
    if (this.flight) return;
    while (this.jobs.length) {
      const job = this.jobs.shift();
      if (job.expires <= now) {
        if (job.manual) return { expired: true, publication: job.publication };
        continue;
      }
      let bytes = job.bytes;
      const direct = job.manual ? job.direct : this.route.direct;
      if (direct) {
        bytes ??= Luma.rust("advertisement", {
          output: this.route.output, seq: this.seq ?? this.route.seq, intent: job.intent,
        });
        bytes[8] = this.reserve(bytes[8]);
      }
      let stream;
      if (job.replies && !direct) {
        stream = this.replyStream(job.scope);
        stream.begin(bytes[1]);
      }
      this.flight = { manual: job.manual, direct, stream, cmd: bytes[1], value: job.value };
      return { bytes, expires: job.expires, seq: this.seq, publication: job.publication };
    }
  }
  // GATT completion and a bridge response may arrive in either order.
  finish() {
    this.receipt = this.flight.value;
    this.flight = null;
  }
  takeReceipt() {
    const value = this.receipt;
    this.receipt = null;
    return value;
  }
  written() {
    if (!this.flight) return;
    const flight = this.flight;
    flight.written = true;
    if (!flight.stream || flight.replied) this.finish();
    return !!(flight.manual && flight.direct);
  }
  response(bytes, scope = this.route?.scope) {
    const flight = this.flight;
    // Subscriptions can deliver a report before binding or the first write.
    const stream = flight?.stream ?? (scope ? this.replyStream(scope) : this.stream);
    if (!stream) return [];
    const { items, reply } = stream.read(bytes, flight?.cmd);
    if (flight?.stream && reply) {
      flight.replied = true;
      if (flight.written) this.finish();
    }
    if (flight?.stream ? !flight.manual : this.jobs.some((job) => job.manual && job.replies))
      return [];
    // The page may have missed a prefix while a dial write owned the link.
    // Forward complete, validated packets so a payload cannot become an ACK.
    return items.flatMap(({ cmd, ack, payload }) => {
      if (ack) return [0xf0, cmd];
      return payload ? stream.codec.encode(cmd, payload) : [];
    });
  }
};
