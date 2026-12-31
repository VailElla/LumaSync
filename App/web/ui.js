// SPDX-License-Identifier: Apache-2.0
globalThis.lumaReady = globalThis.lumaReady.then(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (x) =>
    String(x).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const storage = "lumasync.studio.v1";
  let state,
    shared,
    saved = true;
  try {
    state = window.SharedStudio
      ? Luma.restore()
      : Luma.restore(JSON.parse(localStorage.getItem(storage) || "{}"));
  } catch {
    state = Luma.restore();
    saved = false;
  }
  function save(onStored) {
    if (shared) {
      shared.save(onStored);
      return true;
    }
    try {
      localStorage.setItem(storage, JSON.stringify(state));
      saved = true;
    } catch {
      saved = false;
      toast(
        t(
          "Storage unavailable. Changes are temporary.",
          "无法写入本地存储，更改仅在本次运行有效。",
        ),
      );
      return false;
    }
    onStored?.(state);
    return true;
  }
  const t = (en, zh) =>
    (
      state.settings.language === "auto"
        ? navigator.language.startsWith("zh")
        : state.settings.language === "zh"
    )
      ? zh
      : en;
  const btn = (action, label, cls = "", extra = "") =>
    `<button data-action="${action}" class="${cls}" ${extra}>${label}</button>`;
  const commandButton = (id, label, cls = "") =>
    btn(id, label, cls, busy ? "data-command disabled" : "data-command");
  function setBusy(value) {
    busy = value;
    for (const button of document.querySelectorAll("[data-command]"))
      button.disabled = value;
  }
  const toggle = (id, label, checked) =>
    `<label>${label}<input id="${id}" aria-label="${esc(label)}" type="checkbox" ${checked ? "checked" : ""}></label>`;
  const field = (id, label, value = "", type = "text", attr = "") =>
    `<label class="field">${label}<input id="${id}" type="${type}" value="${esc(value)}" autocomplete="off" ${attr}></label>`;
  const num = (id, label, value, min = 0, max = 255, step = 1) =>
    field(
      id,
      label,
      value,
      "number",
      `min="${min}" max="${max}" step="${step}" required`,
    );
  // A system picker can retain the old colors while open. Keep choices in
  // the same document as the current draft and confirmation dialogs.
  const select = (id, label, value, items) =>
    `<label class="field">${label}<button type="button" class="picker" id="${id}"
      value="${esc(value)}" aria-haspopup="dialog" data-items="${esc(JSON.stringify(items))}">${esc(items[value])}</button></label>`;
  function openPicker(control) {
    const picker = $("picker");
    picker.classList.toggle("groups", control.id === "panel-group");
    const choices = Object.entries(JSON.parse(control.dataset.items))
      .map(([value, label]) => {
        const active = control.value === value;
        return `<button type="button" value="${esc(value)}" class="${active ? "active" : ""}"
          aria-pressed="${active}">${esc(label)}</button>`;
      })
      .join("");
    picker.innerHTML =
      `<h2 id="picker-title">${esc(control.parentElement.firstChild.textContent)}</h2>` +
      `<div class="choices">${choices}</div><button class="flat">${t("Cancel", "取消")}</button>`;
    picker.onclick = (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      picker.close();
      if (!control.isConnected || !button.closest(".choices") || button.value === control.value) return;
      control.value = button.value;
      control.textContent = button.textContent;
      control.dispatchEvent(new Event("change", { bubbles: true }));
      $(control.id)?.focus({ preventScroll: true });
    };
    picker.showModal();
    picker.querySelector(".active")?.focus();
  }
  // Only the direct light editor uses the lamp range. Sequence fields
  // retain the controller's scale, including when a lamp is open.
  const lampRange = [27, 65], controllerRange = [18, 100];
  function whiteRange(prefix) {
    if (link.direct && prefix === "l") return lampRange;
    if (link.detected && link.output) return controllerRange;
    return null;
  }
  function whiteValues(prefix, light) {
    const range = whiteRange(prefix);
    if (!range) return light;
    return {
      ...light,
      dim: Math.min(100, light.dim),
      cct: light.cct === 0 ? 46 : Luma.clamp(light.cct, ...range),
    };
  }
  const displayValue = (id, value) => {
    if (id.endsWith("-hue")) return value + "°";
    if (whiteRange(id.split("-")[0])) {
      if (id.endsWith("-dim")) return value + "%";
      if (id.endsWith("-cct")) return value * 100 + " K";
    }
    return value;
  };
  const slider = (id, label, value, min, max, low = "", high = "") =>
    `<div class="slider"><label for="${id}">${label}<output id="out-${id}">${displayValue(id, value)}</output></label><input type="range" id="${id}" value="${value}" min="${min}" max="${max}"><div class="ends"><small>${low}</small><small>${high}</small></div></div>`;
  const note = (body) => `<p class="note">${body}</p>`;
  const card = (body) => `<section class="card">${body}</section>`;
  const row = (body) => `<div class="row spread">${body}</div>`;
  const fields = (body) => `<div class="fields">${body}</div>`;
  const title = (body) => `<h2>${body}</h2>`;
  const icons = {
    auto: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 3v18 M15 5v14 M18 7v10",
    light: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
    dark: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z",
    devices:
      "M7 4h10l3 8H4l3-8zM7 16l-2 3m12-3 2 3M12 16v5",
    lights: "M3 8h3m5 0h10M3 16h10m5 0h3M11 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
    timeline: "M3 6v12m4-8v4m5-10v16m5-12v8m4-6v4",
    scenes: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
    settings:
      "M12 2l3 3 4 .5.5 4L22 12l-2.5 2.5-.5 4-4 .5-3 3-3-3-4-.5-.5-4L2 12l2.5-2.5.5-4L9 5z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    radio: "M5 6l14 12-7 4V2l7 4L5 18",
    plug: "M9 3v5m6-5v5M5 8h14v2h-2v3a5 5 0 0 1-10 0v-3H5zM12 18v4",
    chevron: "m9 5 7 7-7 7",
    back: "M20 12H4m7-7-7 7 7 7",
    circle: "M12 3v8M7 6a8 8 0 1 0 10 0",
    folder: "M3 19V5h6l3 3h9v11zM12 11v5m-2-2 2 2 2-2",
  };
  const icon = (key) =>
    `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[key]}"/></svg>`;
  const tabs = () => ({
    devices: [t("Devices", "灯具"), t("My lights", "我的灯具")],
    lights: [t("Adjust", "调光"), t("Adjust light", "调整灯光")],
    timeline: [t("Sequence", "序列"), t("Light sequence", "灯光序列")],
    scenes: [t("Scenes", "场景"), t("My scenes", "我的场景")],
    settings: [t("Settings", "设置"), t("Settings", "设置")],
  });
  const details = (heading, body, id = "") =>
    `<details ${id ? 'id="' + id + '"' : ""}><summary>${heading}</summary><div class="stack">${body}</div></details>`;
  const option = (action, glyph, label, description) =>
    btn(
      action,
      icon(glyph) +
        `<span>${label}<small>${description}</small></span>` +
        icon("chevron"),
      "option",
    );
  const warning = (body) => `<p class="warning" role="status">${esc(body)}</p>`;
  const link = new Lighting.Link(onEvent);
  const presets = new Luma.Presets(),
    events = [];
  let page = "devices",
    setup = false,
    profile = "Bridge",
    kind = "ble",
    form = {},
    scene = "",
    stepIndex = -1;
  let messageTimer,
    confirmAction,
    origin,
    history = {},
    inspection,
    issue = "",
    draft,
    receipt = "",
    busy = false,
    target,
    outputRevision = 0,
    controllerAddress;
  const deviceName = () =>
    link.name ||
    (link.kind === "serial"
      ? t("USB controller", "有线控制器")
      : t("Bluetooth device", "蓝牙设备"));
  const bridgeName = () =>
    link.status
      ? t("Controller replied", "控制器已响应")
      : t("Link open", "通道已连接");
  function toast(text) {
    clearTimeout(messageTimer);
    $("toast").textContent = text;
    $("toast").hidden = false;
    messageTimer = setTimeout(() => ($("toast").hidden = true), 4500);
  }
  function explain(error) {
    const message = String(error?.message || error);
    if (error?.name === "NotFoundError" || error?.name === "AbortError")
      return t(
        "No device selected. Try again with the light nearby.",
        "没有选中设备。请把灯移近后重试。",
      );
    if (!link.native && !navigator.bluetooth?.requestDevice &&
        /bluetooth unavailable/i.test(message))
      return t(
        "This browser cannot discover devices. Use a browser with Web Bluetooth or edit a local draft.",
        "当前浏览器无法查找设备。请换用支持 Web Bluetooth 的浏览器，或先编辑本机草稿。",
      );
    if (
      /permission|bluetooth unavailable|bluetooth is off|scanner unavailable/i.test(
        message,
      )
    )
      return t(
        "Allow Bluetooth in Settings and turn it on.",
        "请开启蓝牙并在系统设置中允许访问。",
      );
    if (
      /bluetooth le unsupported|advertising (unsupported|unavailable)/i.test(
        message,
      )
    )
      return t(
        "This device lacks the Bluetooth features needed here. Try another device.",
        "此设备不支持所需的蓝牙功能，请换一台设备。",
      );
    if (/delivery expired/i.test(message))
      return t(
        "Request expired. Send it again if needed.",
        "请求已过期，如需调整请重新发送。",
      );
    if (/transmitter storage/i.test(message))
      return t(
        "Allow local storage to keep the light paired.",
        "请允许使用本机存储，以保存配对信息。",
      );
    if (/advertis|relay/i.test(message))
      return t(
        "Cannot send via Bluetooth. Check the adapter and try again.",
        "蓝牙暂时无法发射，请检查蓝牙适配器后重试。",
      );
    if (/choose a separate device/i.test(message))
      return t(
        "Choose a different device for the handheld and the light.",
        "灯具和手持主控需要分别连接，请选另一台设备。",
      );
    if (/service|characteristic|notif|subscription/i.test(message))
      return t(
        "Check the device and connection settings.",
        "请核对设备和连接资料。",
      );
    if (/no controller reply/i.test(message))
      return t(
        "No reply. Check the controller and retry.",
        "控制器没有回复，请检查连接后重试。",
      );
    if (/busy/i.test(message))
      return t(
        "Wait for the previous command to finish.",
        "上一条指令尚未完成，请稍候。",
      );
    if (/disconnected|connection changed/i.test(message))
      return t(
        "Connection lost. Reconnect before sending.",
        "连接已断开，请重新连接后再发送。",
      );
    if (/crc scope/i.test(message))
      return t(
        "Choose the checksum specified for your controller.",
        "请按控制器说明选择校验方式。",
      );
    if (/uuid|d44bc439|c304|legacy/i.test(message))
      return t(
        "Check the service and characteristic identifiers in your device instructions.",
        "请核对设备说明中的服务和读写标识。",
      );
    if (/hexadecimal|128-bit|body|bytes|frame|manufacturer/i.test(message))
      return t(
        "Check the length and format of the supplied data.",
        "请检查所填数据的长度和格式。",
      );
    if (/scene/i.test(message))
      return t("Enter a scene name first.", "请先输入场景名称。");
    if (
      /timed out|failed|unavailable|connection|gatt|serial|rejected|port/i.test(
        message,
      )
    )
      return t(
        "Check power, distance and other connections.",
        "请检查电源、距离和其他连接。",
      );
    return message;
  }
  function record(text) {
    events.unshift(text);
    events.length = Math.min(events.length, 8);
    monitor();
  }
  function monitor() {
    const el = $("monitor");
    el.hidden = !events.length || page !== "devices" || !link.ready;
    const heading = t("Connection log", "连接日志");
    if (!$("traffic"))
      el.innerHTML = card(details(heading, '<pre id="traffic"></pre>'));
    else el.querySelector("summary").textContent = heading;
    $("traffic").textContent = events.join("\n");
  }
  function connection() {
    const button = $("connection");
    if (panelView) {
      button.textContent = panel.ready
        ? t("Handheld connected", "主控已连接")
        : panel.scanning
          ? t("Searching", "正在查找")
          : panel.connecting
            ? t("Connecting", "正在连接")
            : t("Disconnected", "未连接");
      button.className = panel.ready
        ? "confirmed"
        : panel.scanning || panel.connecting
          ? "waiting"
          : "";
      return;
    }
    button.textContent = link.direct
      ? link.viaRelay
        ? t("Relay ready", "中继已连接")
        : t("Radio ready", "蓝牙就绪")
      : link.profile === "E"
        ? t("Broadcast only", "仅广播")
        : link.ready
          ? bridgeName()
          : link.connecting
            ? t("Connecting", "正在连接")
            : link.scanning
              ? t("Searching", "正在查找")
              : t("Disconnected", "未连接");
    button.className =
      link.status || link.direct
        ? "confirmed"
        : link.ready || link.scanning || link.connecting
          ? "waiting"
          : "";
  }
  function onEvent(e) {
    if (e.type === "followed") {
      if (binding && link.bridge && draftOwner === lastPanel && lastPanel &&
          Object.keys(lastPanel).every((key) => lastPanel[key] === e.value[key])) {
        const { on, dim, cct } = e.value;
        applyPanelReceipt({ ...binding.output, on, dim, cct });
      }
      return;
    }
    if (e.type === "found") return refreshNearby(link);
    if (e.type === "rx") {
      const r = e.result;
      record(
        r.error ||
          "RX · " +
            Wire.hex([r.cmd]) +
            " · " +
            (r.ack ? "ACK" : JSON.stringify(r.info || r.payload)),
      );
      if (r.info && r.cmd === 185) {
        connection();
        if (!busy && page === "devices" && !panelView && link.output &&
            !document.querySelector('[data-action="adjust"]')) render();
      }
      return;
    }
    if (e.type === "notice") {
      record(e.text);
      return;
    }
    if (e.type === "inspected") {
      inspection = { name: e.name, matched: e.services?.length > 0 };
      setup = false;
    }
    if (e.type === "closed" || e.type === "error" || e.type === "reconnecting") {
      releaseOutput();
      issue = link.reconnecting
        ? t("Reconnecting to the light…", "正在重新连接灯具…")
        : explain(e.text || "Disconnected");
      if (page !== "devices") toast(issue);
    }
    if (e.type === "ready") {
      pairing = "";
      const useDefault = link.detected && addressKeys.every(
        (key) => state.light[key] === Luma.lightDefaults[key],
      );
      controllerAddress = useDefault ? groupA : null;
      issue = "";
      receipt = "";
      setup = false;
    }
    if (page === "settings") connection();
    else render();
  }

  const askOutput = (text, fn) => ask(text, fn, { requiresOutput: true });
  function ask(text, fn, options) {
    $("prompt").textContent = text;
    $("cancel").textContent = t("Cancel", "取消");
    $("confirm").textContent = t("Confirm", "确认");
    confirmAction = { fn, ...options };
    const dialog = $("dialog");
    dialog.classList.remove("swap", "above");
    dialog.showModal();
    $("prompt").scrollTop = 0;
    // Move the action within the dialog, keeping the entire dialog on screen.
    const overlaps = () => {
      const rect = $("confirm").getBoundingClientRect();
      return origin && rect.left < origin.right && rect.right > origin.left &&
        rect.top < origin.bottom && rect.bottom > origin.top;
    };
    if (overlaps()) dialog.classList.add("swap");
    if (overlaps()) dialog.classList.add("above");
    $("cancel").focus();
  }
  function cancel() {
    presets.cancel();
    confirmAction = null;
    $("dialog").close();
  }
  // A dial receipt or a change of controller scale can replace the look
  // being confirmed while the dialog is open. Keep the name for a retry.
  function checkSceneLight() {
    const captured = confirmAction?.sceneLight;
    if (!captured) return;
    const light = displayedLight();
    if (Object.keys(captured).some((key) => captured[key] !== light[key])) cancel();
  }
  $("cancel").onclick = cancel;
  $("dialog").oncancel = cancel;
  $("confirm").onclick = async () => {
    const fn = confirmAction?.fn;
    confirmAction = null;
    $("dialog").close();
    try {
      await fn?.();
    } catch (err) {
      toast(explain(err));
    }
  };
  const panel = new Lighting.Link(onPanel, "panel");
  const input = new Wire.PanelInput();
  let panelView = false,
    panelGroup = 10,
    panelIssue = "",
    lastPanel,
    binding,
    pending,
    draftOwner,
    liveWrite,
    forwardTimer,
    nextPreview = 0,
    forwarding = false;
  const previewInterval = 50;
  // A release completes its own input even if a newer dial or power event
  // has already removed that preview from the queue.
  const sliderInputs = new WeakMap();
  const groupLabels = Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => [i, i.toString(16).toUpperCase()]),
  );
  function panelValue() {
    const group = groupLabels[panelGroup];
    if (input.observedGroup != null && input.observedGroup !== panelGroup) {
      const other = groupLabels[input.observedGroup];
      return t(
        `Receiving group ${other}. Only group ${group} is selected. Adjust ${group} on the handheld or choose ${other} above.`,
        `收到主控 ${other} 组的操作，当前只听 ${group} 组。请在主控调节 ${group} 组，或在上方选择 ${other} 组。`,
      );
    }
    if (lastPanel) {
      return (
        t(`Input ${group} · `, `主控 ${group} 组 · `) +
        (lastPanel.on ? t("On", "开灯") : t("Off", "关灯")) +
        " · " +
        lastPanel.dim +
        "% · " +
        lastPanel.cct * 100 +
        " K"
      );
    }
    return input.hasReports
      ? t(
          "Controller reports only. Check that the linked firmware is installed, then adjust the modeling light.",
          "只收到主控回报，未收到联动操作。请核对联动版固件，再调节造型灯。",
        )
      : t(
          `Adjust the modeling light in group ${group} on the handheld to check the reading here.`,
          `在主控上调节 ${group} 组造型灯亮度，看看这里的数值有没有变化。`,
        );
  }
  function resetOutput() {
    // An address can change and change back while a write waits for an ACK.
    outputRevision++;
    // A scene load also replaces the direct editor. Revoke a waiting live
    // preview without interrupting an explicit action or the desktop lease.
    if (link.direct && jobs[0]?.live) link.cancelPublication();
    target = null;
    pending = null;
    stopFollowing();
    status("");
  }
  function releaseOutput() {
    if (confirmAction?.requiresOutput) cancel();
    resetOutput();
    shared?.share(false);
    controllerAddress = null;
  }
  function stopFollowing() {
    if (binding?.native) link.post({ op: "stop" });
    if (binding) {
      link.cancelPublication(binding);
      status("");
    }
    if (pending?.owner) pending = null;
    binding = lastPanel = draftOwner = null;
    input.select(panel.ready ? panelGroup : undefined);
    const hint = document.querySelector('[data-action="handheld"] small');
    if (hint) hint.textContent = panelSummary();
  }
  function onPanel(event) {
    if (event.type === "input") {
      const values = input.push(event.bytes);
      for (const value of values) {
        lastPanel = value;
        if (binding?.native) {
          // The app process already owns delivery, even if this message sat
          // in a suspended page until the next foreground transition.
          if (link.direct) {
            const intents = Luma.rust("panelChanges", { panel: value });
            supersedeLive(intents);
            applyDesired(intents);
          } else {
            pending = null;
            draftOwner = value;
          }
        } else if (binding && link.direct) {
          directPanel(value);
        } else if (binding) {
          const { on, dim, cct } = value;
          pending = draftOwner = {
            owner: binding,
            codec: binding.codec,
            fields: { ...binding.output, on, dim, cct },
          };
        }
      }
      // A notification may contain several complete events. Consume the
      // entire batch so the first radio slot uses the newest values.
      if (values.length && binding) {
        if (link.direct) drain();
        else forward();
      }
      if ($("panel-value")) $("panel-value").textContent = panelValue();
      return;
    }
    if (event.type === "found") return refreshNearby(panel);
    if (
      event.type === "closed" ||
      event.type === "error" ||
      event.type === "reconnecting" ||
      event.type === "ready"
    ) {
      input.reset();
      stopFollowing();
      panelIssue = panel.ready || panel.reconnecting ? "" : explain(event.text || "Disconnected");
      if (panelIssue) toast(panelIssue);
    }
    if (page === "devices" && panelView) render();
  }
  function applyPanelReceipt(fields) {
    target = link.hasReplies ? [fields.mask, fields.gid].join() : null;
    Object.assign(state.light, fields);
    controllerAddress = null;
    save();
    status(
      link.hasReplies
        ? t("Panel command acknowledged.", "控制器已收到主控指令。")
        : t("Sent without a reply.", "已请求发送，暂无回执。"),
    );
    reflectLight();
  }
  async function forward() {
    clearTimeout(forwardTimer);
    if (forwarding || busy || !pending) return;
    // A B1 command is a complete snapshot. Keep one replaceable snapshot
    // while a manual, CLI or previous live write owns the unlabelled ACK.
    if (link.pending) {
      forwarding = true;
      const codec = link.codec;
      const acknowledged = await link.pending.done;
      forwarding = false;
      if (!acknowledged && pending?.codec === codec) pending = null;
      return forward();
    }
    const update = pending;
    const { codec, fields, owner, sample } = update;
    const wait = nextPreview - performance.now();
    if (sample && !sample.final && wait > 0) {
      forwardTimer = setTimeout(forward, wait);
      return;
    }
    pending = null;
    if (link.codec !== codec || !link.output) return;
    if (owner && (binding !== owner || !panel.ready)) return;
    const revision = outputRevision;
    forwarding = true;
    try {
      const frame = codec.light(fields);
      nextPreview = performance.now() + previewInterval;
      const source = owner ?? (sample && { preview: true });
      liveWrite = link.hasReplies
        ? link.request(frame, undefined, undefined, source)
        : link.send(frame, source);
      await liveWrite;
      if (link.codec !== codec || revision !== outputRevision ||
          (owner && binding !== owner)) return;
      target = link.hasReplies ? [fields.mask, fields.gid].join() : null;
      if (draftOwner !== update) return;
      if (owner) return applyPanelReceipt(fields);
      status(
        link.hasReplies
          ? t("Controller acknowledged the command.", "控制器已收到指令。")
          : t("Sent without a reply.", "已请求发送，暂无回执。"),
      );
    } catch (error) {
      if (link.codec !== codec || revision !== outputRevision ||
          error.message === "Superseded") return;
      if (owner && binding === owner) {
        stopFollowing();
        panelIssue = explain(error);
        toast(panelIssue);
        render();
      } else if (sample) {
        if (sliderInputs.get(sample.el) === sample)
          sliderInputs.delete(sample.el);
        status(explain(error));
      }
    } finally {
      liveWrite = null;
      forwarding = false;
      if (pending) forward();
    }
  }
  function panelSummary() {
    return binding
      ? t("Following group ", "正在跟随 ") +
          groupLabels[panelGroup] +
          t("", " 组")
      : panel.ready
        ? t("Input connected", "主控已连接")
        : t("Adjust the light with a dial", "用主控旋钮调灯");
  }
  function panelOption() {
    return option(
      "handheld",
      "lights",
      t("Link a handheld controller", "手持主控联动"),
      panelSummary(),
    );
  }
  function panelScreen() {
    const selected = panel.name || t("Handheld controller", "手持主控");
    return (
      btn("back", icon("back") + t("My lights", "返回灯具"), "flat start") +
      (panelIssue ? warning(panelIssue) : "") +
      card(
        title(t("1 · Choose the light", "1 · 选择要控制的灯")) +
          (outputReady()
            ? note(
                link.direct
                  ? lampName()
                  : esc(deviceName()) + " · " + bridgeName(),
              )
            : note(
                t(
                  "Select the light to follow the dial.",
                  "选一盏跟随旋钮变化的灯。",
                ),
              ) + btn("back", t("Choose a light", "去连接灯具"))),
      ) +
      card(
        title(t("2 · Connect your handheld", "2 · 连接手持主控")) +
          note(
            t(
              "Install the LumaSync firmware with LumaFlash, then turn on Bluetooth on your handheld.",
              "先用 LumaFlash 刷入 LumaSync 联动版固件，再打开主控蓝牙。",
            ),
          ) +
          (panel.kind === "idle"
            ? btn("panel-scan", t("Find handheld", "查找手持主控"), "primary")
            : row(
                note(
                  panel.ready
                    ? esc(selected)
                    : panel.connecting
                      ? panel.reconnecting
                        ? t("Reconnecting…", "正在重新连接…")
                        : t("Connecting…", "正在连接…")
                      : panel.scanning
                        ? t("Searching…", "正在查找…")
                        : t("Search finished", "查找结束"),
                ) +
                  btn(
                    "panel-close",
                    panel.ready
                      ? t("Disconnect", "断开主控")
                      : t("Cancel", "取消"),
                  ),
              ) +
              (panel.ready || panel.connecting
                ? ""
                : `<div id="panel-nearby">${nearby(panel)}</div>`)),
      ) +
      (panel.ready
        ? card(
            title(t("3 · Choose a group", "3 · 选择联动组")) +
              select(
                "panel-group",
                t("Handheld group", "主控上的组"),
                panelGroup,
                groupLabels,
              ) +
              `<p class="note" id="panel-value" role="status">${panelValue()}</p>` +
              (outputReady()
                ? note(
                    t(
                      "Follow power, brightness and temperature. Check the lamp itself to confirm each change.",
                      "联动开关、亮度和色温。这里显示主控输入，实际效果请看灯具。",
                    ),
                  ) +
                  btn(
                    "follow",
                    binding
                      ? t("Stop following", "停止联动")
                      : t("Start following", "开始联动"),
                    binding ? "danger" : "primary",
                  ) +
                  feedback()
                : note(
                    t(
                      "Choose a light to start following.",
                      "连接灯具后即可开始联动。",
                    ),
                  )),
          )
        : "")
    );
  }
  async function panelAction(id, k) {
    if (id === "handheld") {
      checkOutput();
      panelView = true;
      return navigate("devices");
    }
    if (id === "panel-scan") {
      panelIssue = "";
      try {
        await panel.connect({
          kind: "ble",
          profile: "Panel",
          service: "fec0",
          write: "fec7",
          notify: "fec8",
        });
      } catch (error) {
        panelIssue = explain(error);
      }
    } else if (id === "panel-close") {
      stopFollowing();
      await panel.close();
    } else if (id === "follow") {
      if (binding) stopFollowing();
      else if (panel.ready && outputReady()) {
        input.discardPartial();
        binding = {
          codec: link.codec,
          native: window.lumaNativeFollow && link.kind === "ble",
          panelGeneration: panel.generation,
          output: addressOf(displayedLight()),
        };
        if (binding.native) {
          link.post({
            op: "follow",
            panelConnection: panel.connection,
            route: {
              panelGroup,
              direct: link.direct,
              output: link.direct ? { id: emitter.id, group: emitter.group } : binding.output,
              seq: emitter.seq,
              scope: link.codec.scope ?? "include",
              replies: link.hasReplies,
              detected: link.detected,
              status: link.status,
            },
          });
        }
        panelIssue = "";
        receipt = t("Listening for your next change.", "等待下一次旋钮操作。");
      }
    } else if (id.startsWith("pick-")) return panel.choose(Number(k));
    if (page === "devices" && panelView) render();
  }

  // Discovery can add a result between pointerdown and click. Reuse the
  // buttons by device ID so an unrelated result cannot steal a tap or focus.
  function refreshNearby(source) {
    const list = $(source === panel ? "panel-nearby" : "nearby");
    if (!list) return;
    const current = new Map(
      Array.from(list.children, (row) => [row.dataset.action, row]),
    );
    const template = document.createElement("template");
    template.innerHTML = nearby(source);
    for (const [i, next] of Array.from(template.content.children).entries()) {
      const key = next.dataset.action;
      const row = current.get(key) || next;
      current.delete(key);
      if (!row.isEqualNode(next)) {
        row.disabled = next.disabled;
        row.innerHTML = next.innerHTML;
      }
      if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null);
    }
    for (const old of current.values()) old.remove();
  }

  function nearby(source = link) {
    const devices = [...source.devices].sort(
      (a, b) => Number(!!b.name) - Number(!!a.name),
    );
    if (!devices.length)
      return note(
        source.scanning
          ? t("Searching\u2026", "正在搜索…")
          : t(
              source.profile === "Direct"
                ? "No computer found. Check the relay on Mac or Windows."
                : "No devices found. Move closer and retry.",
              source.profile === "Direct"
                ? "未找到电脑，请检查电脑上的蓝牙中继。"
                : "未找到设备，请靠近灯具再试。",
            ),
      );
    return devices
      .map((d) =>
        btn(
          (source === panel ? "pick-" : "choose-") + d.id,
          icon("radio") +
            `<span>${esc(d.name || t("Unnamed device ", "未命名设备 ") + (d.id + 1))}<small>${d.connectable === false ? t("Broadcast only", "仅广播，无法连接") : source.profile === "Nearby" ? t("Check device", "检查设备") : t("Connect", "连接此设备")}</small></span>` +
            icon("chevron"),
          "option",
          d.connectable === false ? "disabled" : "",
        ),
      )
      .join("");
  }
  const emitter = new Lighting.Transmitter();
  const directAvailable = () => link.direct && emitter.known;
  const outputReady = () => link.output || directAvailable();
  const lampName = () => t("Lamp group ", "灯组 ") + emitter.group;
  let pairing = "",
    relayEnabled,
    relayRequest,
    testLevel = 5,
    trial = null;
  const trialBusy = () => link.direct && trial === link.codec;
  const jobs = [];
  let transmitting = false,
    drainTimer;

  // Retain just the changed fields. A dial event never imports the other
  // values from the handheld's snapshot into the light editor.
  function applyDesired(intents) {
    draftOwner = null;
    const l = { ...displayedLight() };
    for (const i of intents) {
      if (i.command === "dim") l.dim = i.value;
      if (i.command === "temperature")
        l.cct = Luma.clamp(Math.round(i.value / 100), ...lampRange);
      if (i.command === "on" || i.command === "off") l.on = i.command === "on";
    }
    state.light = l;
    save();
    reflectLight();
  }
  // A new step follows the editor until its first edit. Saved steps and
  // drafts own their values, including the hidden power field.
  function reflectLight(previous) {
    checkSceneLight();
    const freshStep = page === "timeline" && stepIndex < 0 && !draft;
    if (!freshStep && page !== "lights") return;
    const prefix = freshStep ? "st" : "l";
    const light = displayedLight();
    const keys = previous ? Object.keys(Luma.lightDefaults) : ["on", "dim", "cct"];
    for (const key of keys) {
      if (previous && previous[key] === light[key]) continue;
      const el = $(prefix + "-" + key);
      if (!el || editingNumber(el) || (el.type === "range" && el.matches(":active"))) continue;
      if (el.type === "checkbox") el.checked = light[key];
      else {
        el.value = light[key];
        if (el.type === "range")
          $("out-" + el.id).textContent = displayValue(el.id, el.value);
      }
    }
  }
  function currentJob(job) {
    return (
      link.direct &&
      link.codec === job.codec &&
      job.group === emitter.group &&
      (!job.live || job.revision === outputRevision) &&
      (!job.owner || binding === job.owner) &&
      (!job.ticket || shared?.owner === job.ticket.owner)
    );
  }
  function nextChange(job) {
    if (!currentJob(job)) throw Error("Connection changed");
    // Newer dial values can still be live after an older field expires.
    // Never renew a queued change merely because the dial is still moving.
    const now = Date.now();
    while (job.live && job.changes[0]?.expiresAt <= now) job.changes.shift();
    const change = job.changes[0];
    if (!change || change.expiresAt <= now) throw Error("Delivery expired");
    return change;
  }
  async function drain() {
    clearTimeout(drainTimer);
    if (transmitting) return;
    transmitting = true;
    while (jobs.length) {
      const job = jobs[0];
      try {
        while (job.changes.length) {
          if (!currentJob(job)) throw Error("Connection changed");
          // Normally the native repeat window already paces previews. Also
          // bound fast senders without holding a desktop reservation or lock.
          const sample = job.changes[0].sample;
          const wait = nextPreview - performance.now();
          if (sample && !sample.final && wait > 0) {
            transmitting = false;
            drainTimer = setTimeout(drain, wait);
            return;
          }
          const publish = async () => {
            if (!job.changes.length) return;
            const requested = nextChange(job);
            const slot = shared
              ? await shared.reserve(emitter.seq, job.ticket)
              : window.lumaNativeFollow && !link.viaRelay
                ? await Lighting.radio("reserve", null, { seq: emitter.seq })
                : null;
            let reservation = slot?.publication;
            const cancel = reservation
              ? () => {
                  if (!reservation) return;
                  shared.cancelPublication(reservation);
                  reservation = null;
                }
              : undefined;
            let submittedDeadline = Infinity;
            try {
              // Input can be coalesced or revoked during the reservation.
              if (!job.changes.length) {
                cancel?.();
                return;
              }
              const change = nextChange(job);
              if (
                job.live &&
                change !== requested &&
                slot &&
                Date.now() >= slot.expiresAt
              ) {
                // The replacement still has time to get its own reservation.
                cancel?.();
                return;
              }
              const expiresAt = Math.min(
                change.expiresAt,
                slot?.expiresAt ?? Infinity,
              );
              if (Date.now() >= expiresAt) throw Error("Delivery expired");
              const { intent, sample } = job.changes.shift();
              if (sample) nextPreview = performance.now() + previewInterval;
              if (job.live) job.active = { intent, cancel };
              if (job.ticket && draftOwner === job.ticket)
                applyDesired([intent]);
              status(t("Sending…", "正在发送…"));
              submittedDeadline = expiresAt;
              await link.publish(
                emitter.packet(intent, slot?.seq, job.test),
                {
                  expiresAt, publication: slot?.publication,
                  ...(window.lumaNativeFollow && (sample || intent.command === "off")
                    ? { liveField: intent.command } : {}),
                },
                job.owner ?? job.ticket?.owner,
                cancel,
              );
            } catch (error) {
              cancel?.();
              if (error.message === "Superseded") return;
              // A desktop write can expire while waiting for the adapter.
              // Never replay it, but keep newer input on this same binding.
              if (
                job.live &&
                slot?.publication &&
                currentJob(job) &&
                (job.active?.superseded ||
                  (job.changes.length && Date.now() >= submittedDeadline)) &&
                error.message?.includes("Delivery expired")
              )
                return;
              throw error;
            } finally {
              job.active = null;
            }
          };
          if (shared) await emitter.exclusive(publish);
          else await publish();
        }
        if (!currentJob(job)) throw Error("Connection changed");
        status(
          link.viaRelay
            ? t("Sent by the computer.", "已通过电脑发出。")
            : t("Signal sent.", "已发出信号。"),
        );
        job.resolve();
      } catch (error) {
        if (currentJob(job)) status(explain(error));
        job.reject(error);
      }
      jobs.shift();
    }
    transmitting = false;
  }
  function supersedeLive(intents) {
    const replaces = ({ intent }) =>
      intents.some(
        (i) => i.command === "off" || i.command === intent.command,
      );
    for (let n = jobs.length - 1; n >= 0; n--) {
      const job = jobs[n];
      if (!job.live || job.codec !== link.codec) break;
      job.changes = job.changes.filter((change) => !replaces(change));
      if (job.active?.cancel && replaces(job.active)) {
        // Windows can still revoke a submitted packet waiting for radio.
        job.active.superseded = true;
        job.active.cancel();
      }
      if (!job.changes.length && n > 0) {
        jobs.splice(n, 1);
        job.resolve();
      }
    }
  }
  function transmit(
    intents,
    { owner, sample, test, ticket, expiresAt = Date.now() + 8000 } = {},
  ) {
    if (!link.direct || (!test && !emitter.known))
      return Promise.reject(Error("Disconnected"));
    if (!intents.length) return Promise.resolve();
    if (ticket) draftOwner = ticket;
    else if (!test && !sample) applyDesired(intents);
    const live = !!(owner || sample);
    const changes = intents.map((intent) => ({ intent, expiresAt, sample }));
    // Slider and dial edits can supersede each other. Keep the original
    // owner on every job so stopping the dial never cancels a manual edit.
    // Explicit button and CLI actions form ordering barriers.
    if (live || intents[0].command === "off") {
      const tail = jobs.at(-1);
      // A second sequence number can describe the exact dial value already
      // on air. Never discard a reversal or a change across a power command.
      if (
        owner &&
        tail?.owner === owner &&
        tail.active &&
        !tail.active.superseded &&
        !tail.changes.length &&
        intents.length === 1 &&
        intents[0].value !== undefined &&
        intents[0].command === tail.active.intent.command &&
        intents[0].value === tail.active.intent.value
      )
        return Promise.resolve();
      supersedeLive(intents);
      const last = jobs.at(-1);
      if (
        live &&
        last?.live &&
        last.owner === owner &&
        currentJob(last)
      ) {
        last.changes.push(...changes);
        if (!owner) drain();
        return Promise.resolve();
      }
    }
    return new Promise((resolve, reject) => {
      jobs.push({
        codec: link.codec,
        group: emitter.group,
        revision: outputRevision,
        changes,
        live,
        owner,
        ticket,
        test,
        resolve,
        reject,
      });
      if (!owner) drain();
    });
  }
  function directPanel(value) {
    const owner = binding;
    const intents = Luma.rust("panelChanges", { panel: value });
    transmit(intents, { owner }).catch((error) => {
      if (binding !== owner) return;
      // Manual and CLI edits split one binding's input into separate jobs.
      // Expiry before an edit must not revoke a newer job behind it.
      if (
        error.message?.includes("Delivery expired") &&
        jobs.some((job) => job.owner === owner)
      )
        return;
      stopFollowing();
      panelIssue = explain(error);
      toast(panelIssue);
      render();
    });
  }
  function welcomeActions() {
    const search = t("Find nearby devices", "查找附近设备");
    if (!Lighting.supportsDirect)
      return {
        heading: t("Find your light", "查找身边的灯"),
        tip: t(
          "Turn on the light and Bluetooth, then bring the light close.",
          "打开灯具和蓝牙，将灯具靠近本机。",
        ),
        action: btn("discover", icon("radio") + search, "primary wide"),
        alternate: "",
      };
    const pair = t("Pair at power-on", "开灯配对");
    return {
      heading: emitter.known ? lampName() : t("Add a light", "添加灯具"),
      tip: Lighting.apple
        ? t(
            "Experimental direct control. Keep this app in the foreground. If the light does not respond, try a computer relay.",
            "本机直控为实验功能，请保持应用在前台。灯具无响应时可尝试电脑中继。",
          )
        : emitter.known
          ? t(
              "Adjust the light or link a handheld.",
              "调节灯光，或连接手持主控。",
            )
          : t(
              "For lights that pair with a remote at power-on, start here.",
              "如果灯具要在开灯时配对遥控器，请从这里开始。",
            ),
      action: btn(
        "direct",
        icon("devices") +
          (emitter.known ? t("Open lamp group", "打开灯组") : pair),
        "primary wide",
      ),
      alternate: option(
        "discover",
        "radio",
        search,
        t("Connect a Bluetooth controller", "连接可搜索的蓝牙设备"),
      ),
    };
  }
  function nextTestLevel() {
    return pairing === "tested" && testLevel === 5 ? 10 : 5;
  }
  function savedLamps() {
    if (emitter.groups.size <= Number(emitter.known)) return "";
    const choices = {};
    if (!emitter.known)
      choices[""] = t("Choose a saved group", "选择已保存的灯组");
    for (const group of emitter.groups)
      choices[group] = t("Lamp group ", "灯组 ") + group;
    return select(
      "saved-lamp",
      t("Saved groups", "已保存的灯组"),
      emitter.known ? emitter.group : "",
      choices,
    );
  }
  function directScreen() {
    if (!link.direct) {
      return card(
        row(
          title(
            link.viaRelay
              ? t("Find your computer", "查找电脑")
              : t("Preparing Bluetooth", "正在准备蓝牙"),
          ) + btn("disconnect", t("Cancel", "取消")),
        ) +
          (link.viaRelay
            ? note(
                t(
                  "On a Mac or Windows computer, open LumaSync → Settings → Start relay. Select it below and accept the Bluetooth pairing request.",
                  "在 Mac 或 Windows 电脑的 LumaSync 设置里开启蓝牙中继。在下方选择电脑，按系统提示配对。",
                ),
              ) +
              (link.connecting
                ? note(t("Connecting…", "正在连接…"))
                : '<div id="nearby" aria-live="polite">' +
                  nearby() +
                  "</div>" +
                  (link.scanning
                    ? ""
                    : btn(
                        "direct-retry",
                        t("Search again", "重新查找"),
                        "primary",
                      )))
            : ""),
      );
    }
    const disabled = trialBusy() ? "disabled" : "";
    const known = emitter.known;
    const nextLevel = nextTestLevel();
    return (
      card(
        row(title(lampName()) + btn("disconnect", t("Close", "退出"))) +
          `<div id="saved-lamps">${savedLamps()}</div>` +
          (link.viaRelay
            ? note(
                t("Via ", "通过电脑发送 · ") +
                  esc(link.name || t("Computer", "电脑")),
              )
            : "") +
          (known
            ? btn("adjust", t("Adjust light", "去调光"), "primary wide")
            : note(
                t(
                  "Power only this light. Switch it off and back on, then tap Pair right away.",
                  "只给这盏灯通电。关灯再开灯，随即点「配对」。",
                ),
              ) +
              (pairing
                ? row(
                    btn(
                      "direct-pair",
                      t("Pair again", "重新配对"),
                      "",
                      disabled,
                    ) +
                      btn(
                        "direct-test",
                        t("Try ", "试调到 ") + nextLevel + "%",
                        pairing === "sent" ? "primary" : "",
                        disabled,
                      ),
                  )
                : btn(
                    "direct-pair",
                    t("Pair", "配对"),
                    "primary wide",
                    disabled,
                  )) +
              (pairing === "tested"
                ? note(
                    t(
                      "Did the brightness change? Try another level if needed.",
                      "亮度变了吗？看不出来可以换个亮度试试。",
                    ),
                  ) +
                  btn(
                    "direct-save",
                    t("Yes, save this light", "有变化，保存这盏灯"),
                    "primary wide",
                    disabled,
                  )
                : "")) +
          feedback() +
          details(
            t("Lamp group", "灯具分组"),
            note(
              t(
                "Lights paired to the same group change together.",
                "同一组的灯会一起变化。",
              ),
            ) +
              num("lamp-group", t("Group number", "组号"), emitter.group) +
              (known
                ? btn("direct-forget", t("Forget this group", "移除这一组"))
                : ""),
            "lamp-options",
          ),
      ) +
      (known
        ? card(panelOption()) +
          (shared
            ? card(
                details(
                  t("Desktop controls", "桌面控制"),
                  toggle(
                    "share",
                    t("Allow local command line control", "允许本机命令行控制"),
                    shared.sharing,
                  ),
                  "bridge-options",
                ),
              )
            : "")
        : "")
    );
  }
  function directLights() {
    if (!emitter.known)
      return card(
        title(t("Pair the light first", "请先配对灯具")) +
          btn("devices", t("Go to pairing", "去配对"), "primary"),
      );
    const l = displayedLight();
    return (
      card(
        row(title(lampName()) + btn("devices", t("Change", "切换灯组"))) +
          fields(
            btn("direct-on", icon("circle") + t("Switch on", "开灯")) +
              btn("direct-off", t("Switch off", "关灯")),
          ) +
          brightness("l", l) +
          feedback() +
          btn(
            "direct-apply",
            t("Send brightness & temperature", "发送亮度和色温"),
            "primary wide",
          ),
      ) +
      card(panelOption()) +
      btn("scenes", t("Save as a scene", "保存为场景"))
    );
  }
  async function openDirect(viaRelay) {
    issue = pairing = receipt = "";
    setup = panelView = false;
    try {
      if (link.kind !== "idle") await link.close();
      const opening = link.openTransmitter(viaRelay);
      navigate("devices");
      await opening;
    } catch (error) {
      issue = explain(error);
      render();
    }
  }
  // The visible address may still be invalid or waiting for a blur event.
  function unfinishedAddress() {
    if (!link.output) return;
    const light = displayedLight();
    for (const key of addressKeys) {
      const control = $("l-" + key);
      if (control && (!control.validity.valid || Number(control.value) !== light[key]))
        return control;
    }
  }
  function checkOutput() {
    const control = unfinishedAddress();
    if (control) {
      read(control.id);
      throw Error(t("Check the controller output before sending.", "请先检查控制器输出设置。"));
    }
    if ($("lamp-group") && read("lamp-group") !== emitter.group)
      throw Error(t("Finish selecting the lamp group first.", "请先完成灯组选择。"));
  }
  function invalidateLamp() {
    link.cancelPublication();
    releaseOutput();
    // Invalidate older commands even when returning to the same lamp group.
    link.codec = {};
    pairing = "";
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== emitter.key) return;
    if (event.storageArea !== localStorage) return;
    // Read the latest record, not a delayed event's snapshot. The selected
    // group belongs to this window, even when another window is sending.
    const latest = new Lighting.Transmitter();
    const changed = latest.id.join() !== emitter.id.join() ||
      latest.groups.has(emitter.group) !== emitter.known;
    const groupsChanged = latest.groups.size !== emitter.groups.size ||
      [...latest.groups].some((group) => !emitter.groups.has(group));
    emitter.id = latest.id;
    emitter.seq = latest.seq;
    emitter.groups = latest.groups;
    if (!link.direct) {
      if (changed && link.kind === "idle" && page === "devices" && !setup && !panelView)
        render();
      return;
    }
    if (changed) {
      invalidateLamp();
      if (page === "devices" || page === "lights") render();
    } else if (groupsChanged && $("saved-lamps")) {
      if ($("picker").open) $("picker").close();
      $("saved-lamps").innerHTML = savedLamps();
    }
  });
  function changeLamp(group, forget = false) {
    invalidateLamp();
    const previous = emitter.group;
    emitter.group = group;
    try {
      emitter.save({ confirmed: forget ? false : undefined });
    } catch (error) {
      // A failed save must never move a completed trial to another group.
      emitter.group = previous;
      throw error;
    } finally {
      render();
    }
  }
  async function directAction(id) {
    if (id === "direct") return openDirect(false);
    if (id === "direct-computer" || id === "direct-retry")
      return openDirect(true);
    if (id === "direct-relay") return requestRelay(relayEnabled ? "stop" : "start");
    if (!link.direct || trialBusy()) return;
    checkOutput();
    if (id === "direct-forget")
      return askOutput(
        t("Remove this group from this device?", "从本机移除这个灯组？"),
        () => changeLamp(emitter.group, true),
      );
    if (id === "direct-save" && pairing === "tested") {
      emitter.save({ confirmed: true });
      applyDesired([{ command: "dim", value: testLevel }]);
      return action("adjust");
    }
    const current = link.codec;
    const sendToLamp = async (intents, options) => {
      try {
        await transmit(intents, options);
      } catch (error) {
        if (link.codec === current) throw error;
      }
    };
    if (id === "direct-pair" || id === "direct-test") {
      const pair = id === "direct-pair";
      testLevel = pair ? 5 : nextTestLevel();
      trial = current;
      pairing = pair ? "" : "sent";
      render();
      try {
        await sendToLamp(
          [pair ? { command: "pair" } : { command: "dim", value: testLevel }],
          { test: true },
        );
        if (link.codec !== current) return;
        pairing = pair ? "sent" : "tested";
        status(
          pair
            ? t("Pairing signal sent.", "已发出配对信号。")
            : t(
                "Sent " + testLevel + "% brightness.",
                "已发出 " + testLevel + "% 亮度指令。",
              ),
        );
      } finally {
        if (trial === current) trial = null;
        if (link.codec === current && page === "devices" && !panelView) render();
      }
      return;
    }
    if (id === "direct-on" || id === "direct-off")
      return sendToLamp([{ command: id.slice(7) }]);
    if (id === "direct-apply")
      return sendToLamp([
        { command: "temperature", value: read("l-cct") * 100 },
        { command: "dim", value: read("l-dim") },
      ]);
  }
  function relaySettings() {
    if (!Lighting.canHost) return "";
    return card(
      title(t("Bluetooth relay", "蓝牙中继")) +
        note(
          t(
            "Let a nearby Apple device send light commands through this computer. Accept pairing on both devices.",
            "让附近的苹果设备通过这台电脑调灯。首次连接时，在两端确认蓝牙配对。",
          ),
        ) +
        (Lighting.apple
          ? note(
              t(
                "Experimental output. Keep this window open.",
                "实验性广播，请保持此窗口开启。",
              ),
            )
          : "") +
        btn(
          "direct-relay",
          relayLabel(),
          relayEnabled ? "" : "primary",
          relayBusy() ? "disabled" : "",
        ),
    );
  }

  function welcome() {
    const home = welcomeActions();
    const result = inspection
      ? card(
          title(esc(inspection.name || t("Device checked", "已检查设备"))) +
            note(
              inspection.matched
                ? t(
                    "This device doesn't support direct dimming here yet.",
                    "暂不支持直接调节这台设备。",
                  )
                : t("No lighting controls found.", "未找到灯光控制功能。"),
            ) +
            btn(
              "discover",
              t("Check another device", "查找其他设备"),
              "primary",
            ),
        )
      : `<section class="hero">
      <div class="fixture" aria-hidden="true"></div>
      <div class="intro"><h2>${home.heading}</h2>
      ${note(home.tip)}
      ${home.action}</div></section>`;
    return (
      (issue ? warning(issue) : "") +
      result +
      '<div class="grid home-actions">' +
      (inspection
        ? Lighting.supportsDirect
          ? home.action
          : ""
        : home.alternate) +
      (Lighting.apple
        ? option(
            "direct-computer",
            "devices",
            t("Pair via computer", "通过电脑配对"),
            t("Mac or Windows relay", "Mac 或 Windows 蓝牙中继"),
          )
        : "") +
      panelOption() +
      option(
        "setup",
        "plug",
        t("Connect a controller", "连接灯光控制器"),
        link.serial
          ? t("Bluetooth or USB", "蓝牙或有线连接")
          : t("Search or import settings", "自动查找或导入连接文件"),
      ) +
      "</div>" +
      details(
        t("Can't find your device?", "找不到设备？"),
        note(
          t(
            Lighting.supportsDirect
              ? "Allow Bluetooth in Settings and disconnect other lighting apps. If your light pairs at power-on, use the pairing button above."
              : "Use a browser with Web Bluetooth, allow Bluetooth access and disconnect other lighting apps.",
            Lighting.supportsDirect
              ? "请允许蓝牙访问，并断开其他控灯应用。需要开灯配对的灯具不会出现在搜索结果里。"
              : "请使用支持 Web Bluetooth 的浏览器，允许蓝牙访问，并断开其他控灯应用。",
          ),
        ),
      )
    );
  }
  function configuration() {
    const p = Wire.profiles[profile] || {};
    const transport = { ble: t("Bluetooth", "蓝牙") };
    if (link.serial) transport.serial = t("USB serial", "有线串口");
    const profiles = {
      Bridge: t("Light controller", "灯光控制器"),
      A: "ProtocolProfileA",
      B: "ProtocolProfileB",
      C: "ProtocolProfileC",
      Legacy: "ProtocolProfileC · Legacy",
      D: "ProtocolProfileD",
    };
    if (window.AndroidBridge) profiles.E = "ProtocolProfileE";
    const isBridge = profile === "Bridge";
    const basic = fields(
      select("kind", t("Connection", "连接方式"), kind, transport) +
        (isBridge
          ? select(
              "scope",
              t("Checksum coverage", "校验方式"),
              form.scope || "",
              {
                "": t("See controller instructions", "请按控制器说明选择"),
                include: t("Include the start byte", "包含起始字节"),
                exclude: t("Skip the start byte", "跳过起始字节"),
              },
            )
          : ""),
    );
    const ids =
      kind === "serial"
        ? link.native
          ? field("path", t("Device port", "设备端口"), form.path || "/dev/cu.")
          : ""
        : profile === "E"
          ? ""
          : fields(
              field(
                "service",
                t("Service ID", "服务标识"),
                p.service || form.service || "",
                "text",
                p.service ? "readonly" : "",
              ) +
                field(
                  "write",
                  t("Write ID", "写入标识"),
                  p.write || form.write || "",
                  "text",
                  p.write ? "readonly" : "",
                ) +
                field(
                  "notify",
                  t("Reply ID · optional", "回复标识 · 可选"),
                  p.notify || form.notify || "",
                  "text",
                  p.notify ? "readonly" : "",
                ),
            );
    return (
      btn("back", icon("back") + t("My lights", "返回灯具"), "flat start") +
      (issue ? warning(issue) : "") +
      (isBridge
        ? card(
            title(t("Controller setup", "连接灯光控制器")) +
              btn(
                "automatic",
                t("Find automatically", "自动查找控制器"),
                "primary wide",
              ) +
              note(
                t(
                  "For custom settings, import a connection file.",
                  "自定义连接可导入文件。",
                ),
              ) +
              `<label class="file">${icon("folder")}${t("Import connection file", "导入连接文件")}<input id="setup-file" type="file" accept=".json,application/json"></label>` +
              (form.loaded
                ? note(
                    t(
                      "Settings imported. Select your device.",
                      "已导入，请选择设备。",
                    ),
                  )
                : ""),
          )
        : "") +
      card(
        details(
          isBridge
            ? t("Manual setup", "手动填写连接资料")
            : t("Advanced connection", "高级连接"),
          basic +
            ids +
            (isBridge && kind === "ble"
              ? note(
                  t(
                    "Leave blank for send-only connections.",
                    "只发不收时可留空。",
                  ),
                )
              : "") +
            (!isBridge
              ? note(t("Manual packet testing only.", "仅用于手动调试。"))
              : "") +
            btn(
              "connect",
              kind === "serial"
                ? t("Open port", "连接有线控制器")
                : profile === "E"
                  ? t("Set up broadcast", "准备广播")
                  : t("Choose Bluetooth device", "选择蓝牙设备"),
              "wide primary",
            ),
          "manual",
        ).replace(
          "<details ",
          !isBridge || form.loaded || kind === "serial" || form.manual
            ? "<details open "
            : "<details ",
        ),
      ) +
      (kind === "ble"
        ? card(
            details(
              t("Advanced · protocol tools", "高级 · 协议调试"),
              select("profile", t("Protocol", "协议"), profile, profiles),
              "protocols",
            ).replace("<details ", isBridge ? "<details " : "<details open "),
          )
        : "") +
      mesh()
    );
  }
  function mesh() {
    if (!["A", "D"].includes(profile)) return "";
    return card(
      title(
        "Mesh · " +
          (link.keys.ready
            ? t("Loaded", "已导入")
            : t("Session only", "仅本次会话")),
      ) +
        note(
          t(
            "Import your own JSON with netKey and appKey, each 32 hex digits. Keys stay in memory only. Automatic device encryption is unavailable.",
            "可导入自己的密钥文件，netKey 与 appKey 各为 32 位十六进制。密钥仅存内存，目前不提供自动加密。",
          ),
        ) +
        fields(
          ["netKey", "appKey"]
            .map((k) =>
              field(
                k,
                k,
                "",
                "password",
                'maxlength="32" autocomplete="new-password"',
              ),
            )
            .join(""),
        ) +
        row(
          btn("keys", t("Import manually", "手动导入")) +
            btn("forget", t("Clear keys", "清除密钥"), "danger"),
        ) +
        `<label class="file">${t("Import key file", "导入密钥文件")}<input id="key-file" type="file" accept=".json,application/json"></label>`,
    );
  }
  function advancedPacket() {
    return (
      card(
        title("ProtocolProfile" + profile) +
          note(
            t(
              "Provide independently verified bytes only. B and C add checksums. A and D require a complete authenticated Proxy PDU. No key is sent.",
              "仅限独立验证的数据。B 和 C 添加校验，A 和 D 需要完整的已认证代理数据包。不会发送密钥。",
            ),
          ) +
          (profile === "E"
            ? fields(
                num("seq", t("Sequence", "序号"), 0) +
                  field("uuid", t("Identifier · 3 bytes", "标识 · 3 字节")) +
                  num("gid", t("Group", "组号"), 0) +
                  field("cmd", t("Command · hex", "指令 · 十六进制")) +
                  field("data", t("Data · 5 bytes", "数据 · 5 字节")),
              )
            : field("body", t("Payload · hex", "数据 · 十六进制"))) +
          commandButton("packet", t("Review & send", "检查并发送"), "primary"),
      ) + mesh()
    );
  }
  function devices() {
    if (panelView) return panelScreen();
    if (link.kind === "idle") return setup ? configuration() : welcome();
    if (link.profile === "Direct") return directScreen();
    if (!link.ready)
      return card(
        row(
          title(
            link.connecting
              ? link.reconnecting
                ? t("Reconnecting…", "正在重新连接…")
                : t("Connecting…", "正在连接…")
              : link.scanning
                ? t("Searching nearby…", "正在查找附近设备…")
                : t("Search finished", "查找结束"),
          ) + btn("disconnect", t("Cancel", "取消")),
        ) +
          (link.connecting
            ? note(esc(deviceName()))
            : note(
                link.profile === "Nearby"
                  ? t("Choose your device.", "请选择自己的设备。")
                  : t(
                      "Select the device that matches your connection settings.",
                      "请选择与连接资料相符的设备。",
                    ),
              ) +
              `<div id="nearby" aria-live="polite">${nearby()}</div>` +
              (!link.scanning
                ? btn("again", t("Search again", "重新查找"), "primary")
                : "")),
      );
    return (
      card(
        row(
          title(
            link.profile === "E"
              ? t("Broadcast mode", "广播模式")
              : esc(deviceName()),
          ) +
            btn(
              "disconnect",
              link.profile === "E"
                ? t("Stop", "停止")
                : t("Disconnect", "断开连接"),
            ),
        ) +
          (link.bridge
            ? note(
                link.status
                  ? t("Controller replied.", "控制器已响应。")
                  : link.hasReplies
                    ? t(
                        "Read status to check the controller.",
                        "读取状态，检查控制器连接。",
                      )
                    : t("Send-only connection", "单向连接"),
              ) +
              row(
                (link.hasReplies
                  ? commandButton(
                      "query",
                      link.status
                        ? t("Refresh status", "刷新状态")
                        : t("Read status", "读取状态"),
                      link.status ? "" : "primary",
                    )
                  : "") +
                  (link.output
                    ? btn(
                        "adjust",
                        t("Adjust light", "去调光"),
                        link.status || !link.hasReplies ? "primary" : "",
                      )
                    : ""),
              ) +
              feedback()
            : ""),
      ) +
      (link.output
        ? card(panelOption()) +
          (link.detected && !shared
            ? ""
            : card(
                details(
                  t("Advanced controller settings", "控制器高级设置"),
                  (link.detected
                    ? ""
                    : fields(
                        num(
                          "bits",
                          t("Enable options", "功能开关值"),
                          0,
                          0,
                          15,
                        ) +
                          num(
                            "mask",
                            t("Output mask", "输出掩码"),
                            state.light.mask,
                          ),
                      ) + commandButton("global", t("Apply configuration", "发送配置"))) +
                    (shared
                      ? toggle(
                          "share",
                          t(
                            "Allow desktop command line control",
                            "允许本机命令行控制",
                          ),
                          shared.sharing,
                        ) +
                        note(
                          t(
                            "Only explicit --live commands use this connection until you disconnect.",
                            "只允许带 --live 的命令使用这条连接，断开后自动关闭。",
                          ),
                        )
                      : ""),
                  "bridge-options",
                ),
              ))
        : link.bridge
          ? ""
          : advancedPacket())
    );
  }

  function feedback() {
    return `<p id="feedback" role="status" ${receipt ? "" : "hidden"}>${esc(receipt)}</p>`;
  }
  function glow(l) {
    const hue = l.sat ? l.hue : Math.round(32 + l.cct * 0.7);
    return `hsl(${hue} ${l.sat ? (l.sat * 100) / 255 : 42}% ${18 + l.dim * 0.23}%)`;
  }
  function draftBanner() {
    return link.output
      ? `<div class="bar">${note(esc(deviceName()))}${feedback()}</div>`
      : `<div class="draft">${icon("folder")}<span>${t("Local draft", "本机草稿")}</span>${btn("devices", t("Connect", "连接灯具"), "small")}</div>`;
  }
  function enableCard() {
    if (state.settings.continuous) return "";
    return card(
      title(
        link.output
          ? t("Ready to adjust", "开始调光")
          : t("Connect a controller first", "先连接灯光控制器"),
      ) +
        note(
          link.output
            ? t("Choose brightness and color.", "调整亮度和颜色。")
            : t("Or prepare a scene for later.", "也可以先准备一个场景。"),
        ) +
        row(
          (link.output
            ? ""
            : btn("devices", t("Connect a light", "连接灯具"), "primary")) +
            btn(
              "enable",
              link.output
                ? t("Open controls", "打开调光面板")
                : t("Prepare a draft", "先编辑草稿"),
              link.output ? "primary" : "",
            ),
        ),
    );
  }
  function brightness(prefix, light) {
    const range = whiteRange(prefix);
    const direct = range === lampRange;
    const l = whiteValues(prefix, light);
    const [min, max] = range || [0, 255];
    const warm = t("Warm", "暖光"), cool = t("Cool", "冷光");
    return slider(
      prefix + "-dim",
      t("Brightness", "亮度"),
      l.dim, 0, range ? 100 : 255,
      direct ? "0%" : range ? t("Dim", "暗") : t("Lower", "低"),
      direct ? "100%" : range ? t("Bright", "亮") : t("Higher", "高"),
    ) + slider(
      prefix + "-cct",
      range ? t("Color temperature", "色温") : t("White light temperature", "白光色温"),
      l.cct, min, max,
      direct ? warm + " · " + min * 100 + " K" : range ? warm : t("Warmer", "暖"),
      direct ? cool + " · " + max * 100 + " K" : range ? cool : t("Cooler", "冷"),
    );
  }
  const color = (prefix, l) =>
    slider(prefix + "-hue", t("Color", "颜色"), l.hue, 0, 360) +
    slider(
      prefix + "-sat",
      t("Color intensity", "颜色浓度"),
      l.sat,
      0,
      255,
      t("Muted", "淡"),
      t("Vivid", "浓"),
    );
  const groupA = { mask: 64, gid: 10, mode: 1 };
  const addressKeys = Object.keys(groupA);
  const addressOf = ({ mask, gid, mode }) => ({ mask, gid, mode });
  const addressing = (prefix, l) =>
    fields(
      num(prefix + "-mask", t("Output mask", "输出掩码"), l.mask) +
        num(prefix + "-gid", t("Channel or group", "频道或组号"), l.gid) +
        num(prefix + "-mode", t("Mode number", "模式编号"), l.mode),
    );
  const effects = (prefix, l) =>
    fields(
      num(prefix + "-fx", t("Effect number", "灯效编号"), l.fx) +
        num(prefix + "-variant", t("Variation", "变化编号"), l.variant),
    );
  const scale = () =>
    link.detected && link.output
      ? ""
      : note(t("Controller scale · 0–255", "控制器刻度 · 0–255"));
  const sendButton = (id, label) =>
    link.output ? commandButton(id, label, "primary wide") : "";
  // Derive the connected draft without replacing saved values when a device
  // merely replies to a status request. Save the values the user actually saw.
  function displayedLight() {
    const l = whiteValues("l", state.light);
    return controllerAddress && link.output
      ? { ...l, ...controllerAddress }
      : l;
  }
  function editLight(key, value) {
    draftOwner = null;
    const displayed = displayedLight();
    // The automatic address may differ from the unedited studio defaults.
    if (addressKeys.includes(key) && displayed[key] !== value) {
      resetOutput();
    }
    state.light = { ...displayed, [key]: value };
    // Before the first status reply, an offline brightness edit has no
    // controller address. Only an explicit address edit overrides group A.
    if (link.output || addressKeys.includes(key)) controllerAddress = null;
    save();
  }
  function whiteLight(l) {
    return card(
      row(
        title(t("White light", "白光")) +
          toggle("l-on", t("Power", "电源"), l.on),
      ) +
        brightness("l", l) +
        sendButton("light", t("Apply to light", "发送到灯具")) +
        scale() +
        details(t("Controller output", "控制器输出"), addressing("l", l)),
    );
  }
  function lights() {
    if (link.direct) return directLights();
    if (!state.settings.continuous) return enableCard();
    const l = displayedLight();
    if (link.detected && link.output)
      return (
        draftBanner() +
        whiteLight(l) +
        card(panelOption()) +
        btn("scenes", t("Save as a scene", "保存为场景"))
      );
    return (
      draftBanner() +
      '<div class="grid">' +
      card(
        row(
          title(t("Power & white light", "开关与白光")) +
            toggle("l-on", t("Power", "电源"), l.on),
        ) +
          brightness("l", l) +
          scale() +
          details(
            t("Output and mode", "输出与模式"),
            addressing("l", l) +
              note(
                t(
                  "Use the values supplied with your controller.",
                  "请按控制器说明填写。",
                ),
              ),
          ) +
          sendButton(
            "light",
            t("Send power and white light", "发送开关和白光设置"),
          ),
      ) +
      card(
        title(t("Color & effects", "颜色与灯效")) +
          color("l", l) +
          details(
            t("Effect settings", "灯效设置"),
            effects("l", l) +
              note(
                t(
                  "Available effects depend on the controller.",
                  "灯效编号由控制器定义。",
                ),
              ),
          ) +
          (link.output
            ? note(
                t(
                  "Send the white settings first to select an output.",
                  "先发送白光设置以选定目标灯具。",
                ),
              )
            : "") +
          sendButton("color", t("Send color and effects", "发送颜色和灯效")),
      ) +
      "</div>" +
      row(
        btn("timeline", t("Build a sequence", "编排灯光序列")) +
          btn("scenes", t("Save as a scene", "保存为场景")),
      ) +
      (link.output
        ? card(
            details(
              t("Advanced · sync pulse", "高级 · 同步脉冲"),
              note(
                t(
                  "Only for controllers with a documented pulse feature. A single pulse may produce intense light.",
                  "仅用于明确支持脉冲的控制器。单次脉冲可能产生强光。",
                ),
              ) +
                fields(
                  num(
                    "pulse-ms",
                    t("Duration (ms)", "持续毫秒数"),
                    50,
                    5,
                    327675,
                    5,
                  ) +
                    num("peak", t("Peak brightness", "峰值亮度"), 0) +
                    num("peak-cct", t("Peak temperature", "峰值色温"), 0) +
                    num("base", t("Base brightness", "基础亮度"), 0) +
                    num("base-cct", t("Base temperature", "基础色温"), 0) +
                    num("flags", t("Options", "选项值"), 0),
                ) +
                row(
                  commandButton("sync", t("Send pulse settings", "发送脉冲设置")) +
                    commandButton("pulse", t("One pulse", "单次脉冲"), "danger"),
                ),
            ),
          )
        : "")
    );
  }
  const duration = (ms) => ms / 1000 + t(" s", " 秒");
  const stepLabel = (i) => t("Step ", "第 ") + (i + 1) + t("", " 步");
  function currentStep() {
    if (draft) return draft;
    const step = state.steps[stepIndex];
    return {
      light: { ...(step || displayedLight()) },
      seconds: step ? step.ms / 1000 : 1,
      fade: step?.fade ?? false,
      wait: step?.wait ?? false,
    };
  }
  function timeline() {
    if (!state.settings.continuous) return enableCard();
    const steps = state.steps, s = currentStep();
    const strip = steps
      .map((st, i) =>
        btn(
          "step-" + i,
          stepLabel(i) + "<br>" + duration(st.ms),
          i === stepIndex ? "chosen" : "",
          `style="--glow:${glow(st)}"`,
        ),
      )
      .join("");
    return (
      draftBanner() +
      card(
        row(
          title(t("Sequence draft", "序列草稿")) +
            `<small>${steps.length} / 16 · ${duration(steps.reduce((n, v) => n + v.ms, 0))}</small>`,
        ) +
          (strip
            ? `<div class="timeline">${strip}</div>`
            : note(
                t(
                  "Choose a duration for the first step.",
                  "选择时长，添加第一步。",
                ),
              )) +
          (steps.length
            ? row(
                btn(
                  "new-step",
                  t("New step", "新建步骤"),
                  "",
                  steps.length >= 16 ? "disabled" : "",
                ) + btn("scenes", t("Save as scene", "保存为场景")),
              )
            : ""),
      ) +
      card(
        title(
          stepIndex < 0 ? t("Add a step", "添加步骤") : stepLabel(stepIndex),
        ) +
          fields(
            num(
              "st-seconds",
              t("Duration (seconds)", "持续时间（秒）"),
              s.seconds,
              0.005,
              327.675,
              0.005,
            ) + toggle("fade", t("Fade gradually", "渐变过渡"), s.fade),
          ) +
          brightness("st", s.light) +
          details(
            t("Color and effects", "颜色与灯效"),
            color("st", s.light) + effects("st", s.light),
          ) +
          details(
            t("Output and trigger", "输出与触发"),
            addressing("st", s.light) +
              toggle("wait", t("Wait for a trigger", "等待外部触发"), s.wait),
          ) +
          row(
            btn(
              "save-step",
              stepIndex < 0
                ? t("Add to sequence", "添加到序列")
                : t("Save changes", "保存修改"),
              "primary",
              stepIndex < 0 && steps.length >= 16 ? "disabled" : "",
            ) +
              (stepIndex >= 0
                ? btn("remove-step", t("Remove step", "删除此步"), "danger")
                : ""),
          ),
      ) +
      (link.output && !link.detected
        ? card(
            title(t("Controller program", "控制器上的程序")) +
              note(
                t(
                  "Playback uses the program on your controller.",
                  "播放控制器中已保存的程序。",
                ),
              ) +
              (steps.length && link.hasReplies
                ? sendButton(
                    "upload",
                    t("Send saved steps", "发送已保存的步骤"),
                  )
                : "") +
              (stepIndex >= 0
                ? commandButton(
                    "write-step",
                    t("Send saved step ", "发送已保存的第 ") +
                      (stepIndex + 1) +
                      t("", " 步"),
                  )
                : "") +
              row(
                commandButton("op-1", t("Play", "播放")) +
                  commandButton("op-2", t("Pause", "暂停")) +
                  commandButton("op-0", t("Stop", "停止")),
              ),
          )
        : "")
    );
  }
  function scenes() {
    return (
      card(
        title(t("Save the current look", "保存当前灯光方案")) +
          row(
            `<div class="stretch">${field("scene", t("Scene name", "场景名称"), scene, "text", 'maxlength="80" placeholder="' + t("e.g. Reading", "例如，书桌暖光") + '"')}</div>` +
              btn("save", t("Save scene", "保存场景"), "primary"),
          ) +
          note(
            t("Includes lighting and sequence steps.", "包含灯光设置和序列。"),
          ),
      ) +
      `<div id="scene-list" class="grid">${sceneCards()}</div>`
    );
  }
  function sceneCards() {
    if (!state.scenes.length)
      return card(
        title(t("No saved scenes", "还没有场景")) +
          note(
            t(
              "Adjust the light, then save it here.",
              "调整灯光后，在这里保存。",
            ),
          ) +
          btn("lights", t("Adjust light", "去调光")),
      );
    return state.scenes
      .map((s, i) => {
        const light = whiteValues("l", s.light);
        return card(
          title(esc(s.name)) +
            note(
              t("Brightness ", "亮度 ") +
                displayValue("l-dim", light.dim) +
                " · " +
                t("Temperature ", "色温 ") +
                displayValue("l-cct", light.cct) +
                " · " +
                s.steps.length +
                t(" steps", " 步"),
            ) +
            row(
              btn("load-" + i, t("Load draft", "载入草稿")) +
                btn("replace-" + i, t("Overwrite", "覆盖")) +
                btn("delete-" + i, t("Delete", "删除"), "danger"),
            ),
        );
      })
      .join("");
  }
  function githubLink(path, label) {
    const target = link.native ? "" : ' target="_blank"';
    return `<p><a href="https://github.com/VailElla/LumaSync${path}" rel="noreferrer noopener"${target}>${label}</a></p>`;
  }
  function appearance() {
    const modes = {
      auto: t("Auto", "自动"),
      light: t("Light", "浅色"),
      dark: t("Dark", "深色"),
    };
    const options = Object.entries(modes).map(([mode, label]) => {
      const selected = mode === document.documentElement.dataset.appearance;
      return `<button data-mode="${mode}" aria-pressed="${selected}" class="${selected ? "active" : ""}">${icon(mode)}${label}</button>`;
    });
    return card(
      title(t("Appearance", "外观")) +
      `<div class="appearance" role="group" aria-label="${t("Appearance", "外观")}">${options.join("")}</div>` +
      note(t("Auto follows the system appearance.", "自动模式跟随系统外观。")),
    );
  }
  document.addEventListener("appearancechange", () => {
    for (const button of document.querySelectorAll("[data-mode]")) {
      const selected = button.dataset.mode === document.documentElement.dataset.appearance;
      button.setAttribute("aria-pressed", String(selected));
      button.classList.toggle("active", selected);
    }
  });
  function settings() {
    const s = state.settings;
    return (
      appearance() +
      card(
        title(t("Preferences", "偏好设置")) +
          select("s-language", t("Language", "语言"), s.language, {
            auto: t("System", "跟随系统"),
            en: "English",
            zh: "简体中文",
          }) +
          toggle(
            "s-continuous",
            t("Enable light editor", "开启灯光编辑"),
            s.continuous,
          ),
      ) +
      relaySettings() +
      card(
        title("GitHub") +
          githubLink("/issues/new", t("Report a problem or suggest an idea", "反馈问题或提建议")) +
          githubLink("", t("Star LumaSync on GitHub", "去 GitHub 给 LumaSync 点个 Star")),
      ) +
      card(
        title(t("About & legal", "关于与法律")) +
          note(
            "LumaSync 0.1.7 · © 2026 VailElla and LumaSync Contributors · Apache-2.0",
          ) +
          note(
            t(
              "Independent software, provided as is without warranty. Use only within local radio and hardware limits.",
              "独立软件，按原样提供，不附担保。请遵守当地无线电规定及硬件限制。",
            ),
          ) +
          '<p><a href="mailto:63608800+VailElla@users.noreply.github.com">' +
          t("Email the maintainer", "邮件联系维护者") +
          "</a></p>" +
          Object.entries(globalThis.legal || {})
            .map(
              ([k, v]) =>
                `<details><summary>${esc(
                  t(
                    k,
                    {
                      LICENSE: "Apache 2.0 许可证",
                      NOTICE: "版权声明",
                      "LEGAL.md": "法律声明",
                      "Third-party notices": "第三方软件许可",
                    }[k] || k,
                  ),
                )}</summary><pre>${esc(v)}</pre></details>`,
            )
            .join(""),
      )
    );
  }
  // A status reply or a shared edit can arrive before a number commits
  // on blur. Keep the input itself, including its pending change event.
  let numberEdit;
  const editingNumber = (el) =>
    el.type === "number" &&
    (!el.validity.valid || (el === numberEdit && el === document.activeElement));
  function render() {
    checkSceneLight();
    if ($("picker").open) $("picker").close();
    const active = document.activeElement;
    const unfinished = Array.from(
      document.querySelectorAll('#panel input[id^="l-"][type="number"]'),
    ).filter(editingNumber);
    document.documentElement.lang = t("en", "zh-CN");
    $("nav").setAttribute("aria-label", t("Navigation", "主导航"));
    $("nav").innerHTML = Object.entries(tabs())
      .map(([k, [label]]) =>
        btn(
          k,
          icon(k) + label,
          k === page ? "active" : "",
          k === page ? 'aria-current="page"' : "",
        ),
      )
      .join("");
    $("eyebrow").textContent = "LumaSync";
    $("title").textContent = panelView
      ? t("Handheld link", "主控联动")
      : tabs()[page][1];
    $("panel").innerHTML = { devices, lights, timeline, scenes, settings }[
      page
    ]();
    for (const field of unfinished) $(field.id)?.replaceWith(field);
    if (active?.type === "number" &&
        (active.id.startsWith("l-") || (draft && active.id.startsWith("st-")))) {
      const next = $(active.id);
      const section = next?.closest("details");
      if (section) section.open = true;
      next?.focus({ preventScroll: true });
    }
    const selected = document.querySelector(".timeline .chosen");
    if (selected) {
      const strip = selected.parentElement;
      strip.scrollLeft = selected.offsetLeft - strip.offsetLeft -
        (strip.clientWidth - selected.offsetWidth) / 2;
    }
    connection();
    monitor();
  }
  function read(id) {
    const el = $(id);
    if (!el.checkValidity()) {
      const section = el.closest("details");
      if (section) section.open = true;
      el.reportValidity();
      throw Error(t("Check the highlighted value.", "请检查标出的数值。"));
    }
    if (el.type === "checkbox") return el.checked;
    return ["range", "number"].includes(el.type)
      ? Number(el.value)
      : el.value.trim();
  }
  const relayBusy = () => !!relayRequest && relayRequest.op !== "status";
  const relayLabel = () => relayBusy()
    ? t("Please wait…", "请稍候…")
    : relayEnabled ? t("Stop relay", "关闭蓝牙中继") : t("Start relay", "开启蓝牙中继");
  function reflectRelay() {
    const button = document.querySelector('[data-action="direct-relay"]');
    if (!button) return;
    button.textContent = relayLabel();
    button.classList.toggle("primary", !relayEnabled);
    button.disabled = relayBusy();
  }
  // An explicit action or an unsolicited native change supersedes a slow
  // status read. Update only the button so other open controls keep focus.
  async function requestRelay(op) {
    if (relayBusy()) return;
    const request = { op };
    relayRequest = request;
    reflectRelay();
    try {
      const { relay } = await Lighting.radio(op);
      if (relayRequest === request) relayEnabled = relay;
    } catch (error) {
      if (relayRequest === request && page === "settings") toast(explain(error));
    } finally {
      if (relayRequest === request) {
        relayRequest = null;
        reflectRelay();
      }
    }
  }
  if (Lighting.apple && Lighting.canHost)
    window.lumaRelayChanged = (enabled) => {
      relayRequest = null;
      relayEnabled = enabled;
      reflectRelay();
    };
  function navigate(id) {
    page = id;
    if (id === "settings" && Lighting.canHost) requestRelay("status");
    presets.cancel();
    render();
    document.querySelector("main").scrollTop = 0;
  }
  function status(message) {
    receipt = message;
    if ($("feedback")) {
      $("feedback").hidden = !message;
      $("feedback").textContent = message;
    }
  }
  // Validate the entire editor before committing any of its fields. A step
  // inherits hidden fields (such as power) from itself, not today's light.
  function readLight(prefix, base) {
    const values = { ...base };
    for (const key of Object.keys(Luma.lightDefaults)) {
      const id = prefix + "-" + key;
      if ($(id)) values[key] = read(id);
    }
    return values;
  }
  // Editing is allowed to pass through incomplete numbers. Convert the
  // duration and validate all fields together only when saving the step.
  function editStep(el, key) {
    draft ??= currentStep();
    if (key === "seconds") draft.seconds = el.value;
    else if (key) draft.light[key] = el.value === "" ? "" : Number(el.value);
    else draft[el.id] = el.checked;
  }
  function stageStep() {
    return {
      ...readLight("st", currentStep().light),
      fade: read("fade"),
      wait: read("wait"),
      ms: Math.round(read("st-seconds") * 1000),
    };
  }
  function liveSlider(el, key, final) {
    if (!["dim", "cct"].includes(key) || !outputReady())
      return;
    if (unfinishedAddress()) {
      status(t("Check the controller output before sending.", "请先检查控制器输出设置。"));
      return;
    }
    const value = Number(el.value);
    const sample = { el, value, revision: outputRevision, final };
    if (!final) sliderInputs.set(el, sample);
    if (link.direct) {
      const intent =
        key === "dim"
          ? { command: "dim", value }
          : { command: "temperature", value: value * 100 };
      transmit([intent], { sample }).catch((error) => {
        if (sample.revision !== outputRevision) return;
        if (sliderInputs.get(el) === sample) sliderInputs.delete(el);
        toast(explain(error));
      });
    } else {
      pending = draftOwner = {
        sample,
        codec: link.codec,
        fields: { ...displayedLight() },
      };
      forward();
    }
  }
  document.addEventListener("input", ({ target: el }) => {
    const [prefix, key] = el.id.split("-");
    // Hiding feedback on blur moves the button between pointerdown and click.
    if (prefix === "l") status("");
    if (prefix === "l" && el.type === "number") numberEdit = el;
    if (
      prefix === "l" &&
      addressKeys.includes(key) &&
      (!el.validity.valid || Number(el.value) !== displayedLight()[key])
    ) {
      resetOutput();
    }
    if (el.type === "range") {
      $("out-" + el.id).textContent = displayValue(el.id, el.value);
      if (prefix === "l") {
        editLight(key, Number(el.value));
        liveSlider(el, key, false);
      }
    }
    if (prefix === "st") editStep(el, key);
    if (el.closest("#manual") || el.type === "password") pendingImport = null;
    if (el.id === "scene") {
      scene = el.value;
      presets.cancel();
    }
  });
  // Only the most recent file may update the form that selected it.
  let pendingImport;
  function connectionForm(data) {
    const text = (value) => typeof value === "string" && value.trim();
    if (!["include", "exclude"].includes(data.scope) ||
        !["ble", "serial"].includes(data.kind)) throw Error();
    const config = { scope: data.scope, loaded: true };
    if (data.kind === "serial") {
      if (!link.serial || (link.native && !text(data.path))) throw Error();
      if (text(data.path)) config.path = data.path.trim();
    } else {
      if (!text(data.service) || !text(data.write) ||
          (data.notify != null && typeof data.notify !== "string")) throw Error();
      config.service = data.service.trim();
      config.write = data.write.trim();
      if (text(data.notify)) config.notify = data.notify.trim();
    }
    return config;
  }
  async function importFile(input) {
    const file = input.files[0];
    if (!file) return;
    const keys = input.id === "key-file";
    pendingImport = file;
    const current = () => input.isConnected && pendingImport === file;
    try {
      const contents = await file.text();
      if (!current()) return;
      const data = JSON.parse(contents);
      if (keys) link.keys.import(data);
      else {
        const config = connectionForm(data);
        profile = "Bridge";
        kind = data.kind;
        link.keys.clear();
        form = config;
        issue = "";
      }
      render();
    } catch {
      if (!current()) return;
      throw Error(
        keys
          ? t("Invalid key file", "密钥文件格式不正确")
          : t(
              "This file does not describe a controller connection supported on this device.",
              "此文件未提供适用于本机的控制器连接资料。",
            ),
      );
    } finally {
      if (input.files[0] === file) input.value = "";
      if (pendingImport === file) pendingImport = null;
    }
  }
  document.addEventListener("change", async ({ target: el }) => {
    const [prefix, key] = el.id.split("-");
    try {
      if (el.id === "lamp-group" || el.id === "saved-lamp") {
        if (el.id === "saved-lamp" && el.value === "") return;
        const group = Number(read(el.id));
        if (emitter.group !== group) changeLamp(group);
        return;
      }
      if (el.id === "panel-group") {
        panelGroup = Number(el.value);
        stopFollowing();
        receipt = "";
        render();
        return;
      }
      if (el.id === "share") {
        if (!el.checked) {
          shared.share(false);
          return;
        }
        el.checked = false;
        checkOutput();
        origin = el.getBoundingClientRect();
        return askOutput(
          t(
            "Allow commands from this computer to control the light until you disconnect?",
            "允许本机命令行在本次连接期间控制灯光？",
          ),
          () => {
            if (!outputReady()) throw Error("Connection changed");
            shared.share(true);
            if ($("share")) $("share").checked = true;
          },
        );
      }
      if (el.type === "file") return await importFile(el);
      if (prefix === "s") {
        state.settings[key] = read(el.id);
        if (key === "language") receipt = issue = panelIssue = "";
        save();
        render();
      } else if (prefix === "l") {
        if (numberEdit === el) numberEdit = null;
        const value = read(el.id);
        const preview = sliderInputs.get(el);
        sliderInputs.delete(el);
        // Some controls report a distinct endpoint only on change. A value
        // already reflected from the dial must not turn into a manual send.
        if (
          preview &&
          (preview.value === value || displayedLight()[key] === value)
        ) {
          preview.final = true;
          if (link.direct) drain();
          else forward();
          reflectLight();
        } else {
          editLight(key, value);
          if (el.type === "range") liveSlider(el, key, true);
        }
      } else if (prefix === "st" || el.id === "fade" || el.id === "wait") {
        editStep(el, key);
      } else if (el.id === "profile" || el.id === "kind") {
        if (el.id === "kind") kind = el.value;
        profile = el.id === "profile" ? el.value : "Bridge";
        link.keys.clear();
        form = { manual: true };
        render();
      } else if (
        ["scope", "path", "service", "write", "notify"].includes(el.id)
      ) {
        pendingImport = null;
        form[el.id] = read(el.id);
      }
    } catch (err) {
      toast(explain(err));
    }
  });
  async function send(frame, confirmText) {
    const current = link.codec,
      generation = link.generation,
      session = link.profile,
      revision = outputRevision;
    const white = link.bridge && frame[1] === 177;
    const usesOutput = white || (link.bridge && frame[1] === 178);
    const obsolete = () => usesOutput && revision !== outputRevision;
    const perform = async () => {
      if (!link.ready || current !== link.codec || link.profile !== session ||
          generation !== link.generation)
        throw Error("Connection changed");
      if (busy) throw Error("Device busy");
      const hadOutput = link.output, hadStatus = link.status;
      setBusy(true);
      status(t("Sending…", "正在发送…"));
      try {
        if (!link.bridge) {
          record("TX · " + frame.length + " bytes");
          await link.send(frame);
          toast(t("Send requested.", "已请求发送。"));
        } else {
          // Applying a white-light setting replaces an older unsent dial
          // value. A dial turn after this click still follows the manual write.
          if (white) pending = draftOwner = null;
          if (liveWrite) await liveWrite;
          while (link.pending) {
            if (!(await link.pending.done)) throw Error("No controller reply");
          }
          if (!link.ready || link.codec !== current)
            throw Error("Connection changed");
          if (obsolete()) return;
          record("TX · " + Wire.hex(frame));
          let message;
          if (!link.hasReplies) {
            await link.send(frame);
            message = t("Send requested.", "已请求发送。");
          } else {
            const r = await link.request(frame);
            message =
              r.cmd === 185
                ? t(
                    "Controller replied. Saved steps: ",
                    "控制器已响应，设备上的步骤数为 ",
                  ) + r.info.count
                : t(
                    "Controller acknowledged the command.",
                    "控制器已收到指令。",
                  );
          }
          if (obsolete()) return;
          if (white && link.hasReplies) target = frame.slice(3, 5).join();
          status(message);
          toast(message);
        }
      } catch (error) {
        if (obsolete()) return;
        const message = explain(error);
        if (link.codec === current) {
          pending = null;
          status(message);
        }
        throw error;
      } finally {
        setBusy(false);
        if (pending) forward();
        if (current === link.codec && link.bridge &&
            ((page === "devices" && !panelView && hadStatus !== link.status) ||
             (hadOutput !== link.output && ["lights", "timeline", "scenes"].includes(page))))
          render();
      }
    };
    if (confirmText) askOutput(confirmText, perform);
    else await perform();
  }
  function preset(action, name) {
    const light = { ...displayedLight() };
    const confirmation = presets.request(name, action, { ...state, light });
    const exists = state.scenes.some((s) => s.name === name.trim());
    const verb =
      action === "delete"
        ? t("Delete", "删除")
        : exists
          ? t("Overwrite", "覆盖")
          : t("Save", "保存");
    ask(verb + " “" + name.trim() + "”" + t("?", "？"), () => {
      if (!presets.confirm(state, confirmation)) return;
      scene = "";
      const scenes = state.scenes;
      if (shared)
        toast(
          action === "delete"
            ? t("Deleting scene…", "正在删除场景…")
            : t("Saving scene…", "正在保存场景…"),
        );
      save((stored) => {
        if (shared && JSON.stringify(stored?.scenes) !== JSON.stringify(scenes))
          return toast(t(
            "Scene changes could not be confirmed. Check the latest scenes.",
            "场景更改未能确认，请检查最新场景。",
          ));
        toast(
          action === "delete"
            ? t("Scene deleted", "已删除场景")
            : t("Scene saved on this device", "场景已保存在本机"),
        );
      });
      render();
    }, { sceneName: name.trim(), sceneLight: action === "save" ? light : null });
  }
  async function startConnection() {
    issue = "";
    inspection = null;
    events.length = 0;
    target = null;
    receipt = "";
    try {
      if (setup) {
        for (const key of ["scope", "path", "service", "write", "notify"])
          if ($(key)) form[key] = read(key);
        await link.connect({ kind, profile, ...form });
      } else await link.connect({ kind: "ble", profile: "Nearby" });
    } catch (err) {
      issue = explain(err);
    }
    if (page === "devices" && !panelView) {
      render();
      document.querySelector("main").scrollTop = 0;
    }
  }
  async function action(id) {
    const [op, k] = id.split("-"),
      c = link.codec;
    if (op === "direct") return directAction(id);
    if (id === "handheld" || op === "panel" || op === "pick" || id === "follow")
      return panelAction(id, k);
    if (Object.hasOwn(tabs(), id)) {
      panelView = false;
      return navigate(id);
    }
    if (id === "setup" || id === "back") {
      panelView = false;
      setup = id === "setup";
      issue = "";
      inspection = null;
      if (!setup) link.keys.clear();
      return navigate("devices");
    }
    if (id === "automatic") setup = false;
    if (["discover", "automatic", "connect"].includes(id))
      return startConnection();
    if (id === "disconnect" || id === "again") {
      const retry = !["Direct", "Nearby"].includes(link.profile) && !link.ready;
      releaseOutput();
      await link.close();
      setup = retry;
      issue = "";
      events.length = 0;
      if (id === "again") return startConnection();
      return navigate("devices");
    }
    if (op === "choose") return link.choose(Number(k));
    if (id === "adjust") {
      checkOutput();
      state.settings.continuous = true;
      save();
      return navigate("lights");
    }
    if (id === "enable") state.settings.continuous = true;
    else if (id === "keys") {
      try {
        link.keys.import({ netKey: read("netKey"), appKey: read("appKey") });
      } finally {
        $("netKey").value = "";
        $("appKey").value = "";
      }
    } else if (id === "forget") link.keys.clear();
    else if (id === "packet") {
      const frame =
        profile === "E"
          ? Wire.profiles.E.manufacturer({
              seq: read("seq"),
              uuid: Wire.parse(read("uuid")),
              group: read("gid"),
              cmd: Wire.parse(read("cmd"))[0],
              data: Wire.parse(read("data")),
            })
          : Lighting.validatedBody(profile, Wire.parse(read("body")));
      return send(
        frame,
        t("Send to ", "确认发送至 ") + deviceName() + "?\n" + Wire.hex(frame),
      );
    } else if (id === "query")
      return send(c.encode(182, link.detected ? [0] : []));
    else if (id === "global")
      return send(
        c.encode(176, [read("bits"), read("mask")]),
        t("Change the controller’s active outputs?", "更改控制器启用的输出？"),
      );
    else if (["light", "color", "pulse"].includes(id)) {
      state.light = readLight("l", displayedLight());
      controllerAddress = null;
      save();
      const l = state.light;
      if (id === "light") return send(c.light(l));
      const confirmText =
        id === "pulse"
          ? t(
              "Trigger one light pulse on the current output?",
              "向当前输出发送一次灯光脉冲？",
            )
          : target !== [l.mask, l.gid].join()
            ? t(
                "Output not confirmed. Send to the controller’s current output anyway?",
                "尚未确认输出。仍要向控制器当前选中的灯发送颜色？",
              )
            : "";
      return send(c.color(l, id === "pulse"), confirmText);
    } else if (id === "sync")
      return send(
        c.encode(181, [
          ...Wire.le(read("pulse-ms") / 5),
          ...["peak", "peak-cct", "base", "base-cct", "flags"].map(read),
        ]),
        t("Apply pulse settings?", "应用脉冲设置？"),
      );
    else if (id === "new-step" || op === "step") {
      stepIndex = id === "new-step" ? -1 : Number(k);
      draft = null;
    } else if (id === "save-step") {
      const i = stepIndex < 0 ? state.steps.length : stepIndex;
      state = Luma.withStep(state, i, stageStep());
      stepIndex = i;
      draft = null;
      toast(t("Saved to draft", "已保存到序列草稿"));
      document.querySelector("main").scrollTop = 0;
    } else if (id === "remove-step")
      return ask(
        t("Remove ", "删除") + stepLabel(stepIndex) + t("?", "？"),
        () => {
          state.steps.splice(stepIndex, 1);
          stepIndex = -1;
          draft = null;
          save();
          render();
        },
      );
    else if (id === "write-step")
      return send(
        c.step(state.steps[stepIndex], stepIndex),
        t("Overwrite this step on the controller?", "覆盖控制器上对应的步骤？"),
      );
    else if (id === "upload") {
      const steps = state.steps.map((s, i) => c.step(s, i));
      return askOutput(
        t(
          "Overwrite matching controller steps? Other steps will stay in place.",
          "覆盖控制器上对应的步骤？其他步骤会保留。",
        ),
        async () => {
          for (const [i, frame] of steps.entries()) {
            if (link.codec !== c) throw Error("Connection changed");
            try {
              await send(frame);
            } catch (error) {
              throw Error(stepLabel(i) + " · " + explain(error));
            }
          }
          status(t("All steps acknowledged.", "控制器已收到全部步骤。"));
        },
      );
    } else if (op === "op")
      return send(
        c.transport(Number(k)),
        k === "1"
          ? t(
              "Play the program stored on your controller now?",
              "现在播放控制器上保存的程序？",
            )
          : "",
      );
    else if (id === "save") return preset("save", read("scene"));
    else if (["delete", "replace"].includes(op))
      return preset(op === "delete" ? "delete" : "save", state.scenes[k].name);
    else if (op === "load") {
      presets.cancel();
      const s = state.scenes[k];
      resetOutput();
      controllerAddress = null;
      scene = s.name;
      stepIndex = -1;
      draft = null;
      status("");
      state = Luma.applyLimits({
        ...state,
        light: { ...s.light },
        steps: Luma.snapshot(s).steps,
      });
      state.settings.continuous = true;
      const stored = save();
      navigate("lights");
      if (stored) toast(t("Draft loaded.", "已载入草稿。"));
      return;
    }
    save();
    render();
  }
  document.addEventListener("click", (e) => {
    const picker = e.target.closest(".picker");
    if (picker) return openPicker(picker);
    const mode = e.target.closest("[data-mode]");
    if (mode) {
      try {
        window.setAppearance(mode.dataset.mode);
      } catch {
        toast(t("Storage unavailable. Changes are temporary.", "无法写入本地存储，更改仅在本次运行有效。"));
      }
      return;
    }
    const button = e.target.closest("[data-action]");
    origin = button?.getBoundingClientRect();
    const id = button?.dataset.action;
    if (id) action(id).catch((error) => toast(explain(error)));
  });
  if (window.lumaNativeFollow) {
    const deliver = window.lumaEvent;
    window.lumaEvent = (event) => {
      if (event.type === "followStopped") {
        stopFollowing();
        render();
        return;
      }
      if (event.type !== "resumed") return deliver(event);
      if (binding || panel.kind !== "idle" || link.kind !== "idle") return;
      const { route } = event;
      if (route.direct && (!emitter.known || route.output.group !== emitter.group ||
          route.output.id.join() !== emitter.id.join())) {
        link.post({ op: "stop" });
        return;
      }
      Object.assign(panel, {
        connection: event.panelConnection, kind: "ble", profile: "Panel", ready: true,
      });
      Object.assign(link, {
        connection: event.connection, kind: "ble", ready: true,
        profile: route.direct ? "Direct" : "Bridge", hasReplies: route.replies, writeEvents: true,
        detected: route.detected, status: route.status,
      });
      if (route.direct) link.codec = {};
      else {
        link.setCodec(route.scope);
        controllerAddress = addressOf(route.output);
      }
      panelGroup = route.panelGroup;
      input.reset(panelGroup);
      binding = { codec: link.codec, native: true, output: route.output };
      render();
    };
    link.post({ op: "resume" });
  }
  window.addEventListener("pagehide", ({ persisted }) => {
    pendingImport = null;
    if (binding?.native) return;
    const connected = panel.kind !== "idle" || link.kind !== "idle";
    releaseOutput();
    panel.close();
    link.close();
    // A cached document returns with the same controls and JS objects.
    // The previous output and its desktop consent ended on departure.
    if (persisted && connected) render();
  });
  if (window.SharedStudio) {
    shared = new SharedStudio(
      () => ({ ...state, history }),
      (incoming) => {
        const prior = state,
          previousLight = displayedLight(),
          { history: recent, ...studio } = incoming;
        history = recent;
        state = Luma.restore(studio);
        const changed = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
        if (!changed(prior, state)) return;
        const languageChanged = prior.settings.language !== state.settings.language;
        if (confirmAction) {
          const { sceneName, sceneLight } = confirmAction;
          const targetScene = (studio) => studio.scenes.find((s) => s.name === sceneName);
          // Deletion depends only on the named scene. A save also captures
          // the current look, including the sequence and active groups.
          const lookChanged = sceneLight && ["steps", "groups", "active"].some(
            (key) => changed(prior[key], state[key]),
          );
          if (!sceneName || languageChanged || lookChanged ||
              changed(targetScene(prior), targetScene(state)))
            cancel();
        }
        const lightChanged = changed(prior.light, state.light);
        const addressChanged = addressKeys.some(
          (key) => prior.light[key] !== state.light[key],
        );
        if (lightChanged) draftOwner = null;
        if (addressChanged) {
          controllerAddress = null;
          if (!link.direct) resetOutput();
        }
        if (stepIndex >= 0 && changed(prior.steps[stepIndex], state.steps[stepIndex])) {
          // Indexes can be reused after a deletion in another window. Never
          // bind unsaved changes to the new occupant of the selected slot.
          stepIndex = -1;
          if (draft) toast(t(
            "This step changed elsewhere. Your edits are now a new draft step.",
            "其他窗口修改了这一步。你的编辑已保留为新步骤草稿。",
          ));
        }
        // Rebuild only when the visible page's structure or language changes.
        // Another window can update the light many times during one gesture.
        const editorChanged = prior.settings.continuous !== state.settings.continuous;
        if (languageChanged) receipt = issue = panelIssue = "";
        if (languageChanged ||
            (editorChanged && (page === "timeline" || (page === "lights" && !link.direct))) ||
            (page === "timeline" && changed(prior.steps, state.steps)) ||
            (panelView && addressChanged && !link.direct))
          return render();
        if (editorChanged && page === "settings")
          $("s-continuous").checked = state.settings.continuous;
        if (page === "scenes" && changed(prior.scenes, state.scenes))
          $("scene-list").innerHTML = sceneCards();
        if (lightChanged) {
          reflectLight(previousLight);
          const mask = $("mask");
          if (mask && mask.value === String(prior.light.mask))
            mask.value = state.light.mask;
        }
      },
      (msg) => {
        record(msg);
        if ($("share")) $("share").checked = shared.sharing;
        if (msg.startsWith("CLI · TX ")) {
          target = null;
          return;
        }
        toast(
          msg.startsWith("Conflict")
            ? t(
                "Settings changed elsewhere. Showing the latest values.",
                "其他窗口修改了设置，已显示最新内容。",
              )
            : explain(msg),
        );
      },
      link,
      (intent, ticket, expiresAt) => transmit([intent], { ticket, expiresAt }),
    );
    shared.sync().then(() => {
      if (!$("title").textContent) render();
    });
  } else render();
  if (!saved) toast(t("Check local storage", "请检查本地存储"));
});
