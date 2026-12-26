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
  function save() {
    if (shared) {
      shared.save();
      return;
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
    }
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
  const select = (id, label, value, items) =>
    `<label class="field">${label}<select id="${id}">${Object.entries(items)
      .map(
        ([k, v]) =>
          `<option value="${esc(k)}" ${String(value) === k ? "selected" : ""}>${esc(v)}</option>`,
      )
      .join("")}</select></label>`;
  const slider = (id, label, value, min, max) =>
    `<div><label for="${id}">${label}<output id="out-${id}">${value}</output></label><input type="range" id="${id}" value="${value}" min="${min}" max="${max}"></div>`;
  const note = (body) => `<p class="note">${body}</p>`;
  const card = (body) => `<section class="card">${body}</section>`;
  const row = (body) => `<div class="row spread">${body}</div>`;
  const fields = (body) => `<div class="fields">${body}</div>`;
  const title = (body) => `<h2>${body}</h2>`;
  const icons = {
    groups: "M3 6h18M3 12h18M3 18h18M8 4v4M15 10v4M10 16v4",
    lights: "M9 18h6M10 21h4M8 15a7 7 0 1 1 8 0v1H8z",
    timeline: "M3 4v16M7 5h13v4H7zM7 12h6v4H7zM16 12h5v4h-5z",
    scenes: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
    devices: "M5 6l14 12-7 4V2l7 4L5 18",
    settings:
      "M12 2l3 3 4 .5.5 4L22 12l-2.5 2.5-.5 4-4 .5-3 3-3-3-4-.5-.5-4L2 12l2.5-2.5.5-4L9 5z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  };
  const tabs = () => ({
    groups: [t("Groups", "分组"), t("Group console", "分组控制台")],
    lights: [t("Lights", "常亮灯"), t("Light & FX", "常亮灯与特效")],
    timeline: [t("Timeline", "时间轴"), t("Timeline", "时间轴")],
    scenes: [t("Scenes", "场景"), t("Scenes & presets", "场景与预设")],
    devices: [t("Devices", "设备"), t("Devices", "设备发现")],
    settings: [t("Settings", "设置"), t("Settings", "设置与法律")],
  });
  let page = "groups",
    selected = "A",
    stepIndex = -1,
    scene = "",
    profile = "Bridge",
    kind = "ble",
    messageTimer,
    confirmAction;
  let receiver = new Luma.Receiver();
  const presets = new Luma.Presets();
  const colors = [
    "#c4f388",
    "#ffcc91",
    "#b9bdff",
    "#95def5",
    "#f6afd0",
    "#f6e08a",
  ];
  const link = new Lighting.Link(onEvent);
  const events = [];
  function toast(text) {
    clearTimeout(messageTimer);
    $("toast").textContent = text;
    $("toast").hidden = false;
    messageTimer = setTimeout(() => ($("toast").hidden = true), 3800);
  }
  function record(text) {
    events.unshift(text);
    events.length = Math.min(events.length, 8);
    monitor();
  }
  function monitor() {
    $("monitor").hidden =
      !events.length || !["devices", "lights", "timeline"].includes(page);
    $("monitor").innerHTML = card(
      title(t("Session activity", "本次通信")) +
        `<pre>${esc(events.join("\n"))}</pre>`,
    );
  }
  function onEvent(e) {
    if (e.type === "mock") {
      shared?.simulate(e.frame);
      return;
    }
    if (e.type === "closed" || e.type === "error") shared?.share(false);
    if (e.type === "rx") {
      shared?.receive(e.result);
      const r = e.result;
      record(
        r.error ||
          "RX · " +
            Wire.hex([r.cmd]) +
            " · " +
            (r.ack ? "ACK" : JSON.stringify(r.info || r.payload)),
      );
    } else if (e.type === "notice") record(e.text);
    else if (e.type === "found") {
      if ($("nearby")) $("nearby").innerHTML = nearby();
    } else {
      const text = e.text || e.type;
      record(text);
      toast(text);
      if (page === "devices") render();
      else connection();
    }
  }
  function connection() {
    const b = $("connection");
    b.textContent =
      link.kind === "mock"
        ? t("Simulator", "模拟设备")
        : link.ready
          ? link.kind.toUpperCase() + " · " + link.profile
          : t("Not ready", "尚未就绪");
    b.classList.toggle("waiting", !link.ready);
  }
  let origin;
  function ask(text, fn) {
    $("prompt").textContent = text;
    $("cancel").textContent = t("Cancel", "取消");
    $("confirm").textContent = t("Confirm", "确认");
    confirmAction = fn;
    const dialog = $("dialog");
    dialog.style.transform = "";
    dialog.showModal();
    // A double tap on the initiating control must never land on Confirm.
    const rect = $("confirm").getBoundingClientRect();
    if (
      origin &&
      rect.left < origin.right &&
      rect.right > origin.left &&
      rect.top < origin.bottom &&
      rect.bottom > origin.top
    ) {
      const space = dialog.getBoundingClientRect().top;
      dialog.style.transform =
        space > 90 ? "translateY(-90px)" : "translateY(-52px)";
    }
    $("cancel").focus();
  }
  function cancel() {
    presets.cancel();
    confirmAction = null;
    $("dialog").close();
  }
  $("cancel").onclick = cancel;
  $("dialog").oncancel = cancel;
  $("confirm").onclick = async () => {
    const fn = confirmAction;
    confirmAction = null;
    $("dialog").close();
    try {
      await fn?.();
    } catch (err) {
      toast(err.message);
    }
  };
  function power(n) {
    const ev = -n / 10;
    if (n < 0) return "+" + ev.toFixed(1) + " EV";
    return (
      "1/" + 2 ** Math.floor(n / 10) + (n % 10 ? " −" + (n % 10) / 10 : "")
    );
  }
  function groups() {
    const s = state.settings,
      [lo, hi] = Luma.bounds(s);
    const active = [...Luma.keys.slice(0, state.active)];
    if (!active.includes(selected)) selected = "A";
    const tiles = active
      .map((k, i) => {
        const g = state.groups[k],
          m = g.mode === "M";
        return `<article class="card group ${g.enabled ? "" : "off"}" style="--tint:${colors[i % 6]}">
        <div class="row spread"><span class="badge">${k}</span>
        <div class="segment">${["M", "TTL"].map((mode) => btn("mode-" + k + "-" + mode, mode, g.mode === mode ? "active" : "")).join("")}</div>
        ${toggle("enabled-" + k, "", g.enabled).replace('aria-label=""', 'aria-label="Group ' + k + '"')}</div>
        <div class="readout" id="read-${k}">${m ? power(g.manual) : fec(g.fec)}</div>
        <div class="row">${btn("minus-" + k, "−", "small", `aria-label="− ${k}"`)}
        <input aria-label="${k} ${m ? "EV" : "FEC"}" id="level-${k}" type="range" min="${m ? -hi : -128}" max="${m ? -lo : 127}" value="${m ? -g.manual : g.fec}">
        ${btn("plus-" + k, "+", "small", `aria-label="+ ${k}"`)}</div>
        <div class="row spread">${toggle("lamp-" + k, t("Modeling", "造型灯"), g.lamp)}${btn("tcm-" + k, "TCM", "small flat")}</div>
      </article>`;
      })
      .join("");
    return (
      `<div class="bar"><div class="row">${toggle("s-low", "LOW", s.low)}${toggle("s-overdrive", "OD", s.overdrive)}</div>
      <small>${active.filter((k) => state.groups[k].enabled).length} / ${active.length} ${t("enabled", "组已启用")} · ${s.ttl === "standard" ? "Standard" : "Direct-EV"}</small></div>
      <div class="tiles">${tiles}</div>` +
      note(
        t(
          "Group targets are local. No flash is triggered. TCM uses the last valid simulated main exposure per group.",
          "分组目标仅在本地生效，不会触发闪光。TCM 使用同组最近一次有效的模拟主曝光。",
        ),
      ) +
      card(
        title(t("Exposure simulator", "曝光模拟器")) +
          fields(
            select(
              "shot-group",
              t("Group", "分组"),
              selected,
              Object.fromEntries(active.map((k) => [k, k])),
            ) +
              select("shot-phase", t("Event", "事件"), "main", {
                main: t("Main", "主曝光"),
                preflash: t("Pre-flash", "预闪"),
                cancel: t("Cancel", "取消"),
                invalid: t("Invalid", "无效"),
              }) +
              field(
                "standard",
                t("Standard energy", "标准能量"),
                160,
                "number",
                'min="0" max="255"',
              ) +
              field(
                "direct",
                t("Direct-EV meter", "线性测光值"),
                "",
                "number",
                'min="0" max="255"',
              ),
          ) +
          row(
            toggle(
              "applied",
              t("Camera applied FEC", "相机已计入补偿"),
              false,
            ) + btn("shot", t("Evaluate", "计算"), "primary"),
          ) +
          '<output id="result"></output>',
      )
    );
  }
  function fec(n) {
    return (n > 0 ? "+" : "") + n / 8 + " EV";
  }
  function glow(l) {
    return `hsl(${l.hue} ${Math.min(100, l.sat)}% ${Math.min(86, 22 + l.dim * 0.6)}%)`;
  }
  function disabled() {
    if (!state.settings.continuous)
      return card(
        title(t("Continuous management is off", "常亮灯管理已关闭")) +
          note(
            t(
              "Enable it to edit lights and sequences. No commands are sent when enabling.",
              "开启后可编辑灯光和时间轴。开启时不发送指令。",
            ),
          ) +
          btn("enable", t("Enable management", "开启管理"), "primary"),
      );
    if (link.profile !== "Bridge")
      return card(
        note(
          t(
            "Use Devices for direct GATT packets. The editor requires a bridge or simulator.",
            "直连通信请前往设备页。编辑器需要串口桥或模拟设备。",
          ),
        ) + btn("devices", t("Devices", "设备")),
      );
    return "";
  }
  const sendLabel = () =>
    link.kind === "mock"
      ? t("Run on simulator", "发送到模拟器")
      : t("Send to bridge", "发送到桥接设备");
  function lights() {
    const stop = disabled();
    if (stop) return stop;
    const l = state.light;
    return (
      note(
        t(
          "Raw bridge fields. Confirm units and group addressing on your controller. The preview is illustrative.",
          "这里使用桥接原始数值。请先确认控制器单位与分组地址，预览仅供参考。",
        ),
      ) +
      '<div class="grid">' +
      card(
        row(
          title(t("Continuous light", "常亮灯")) +
            toggle("l-on", t("Power", "电源"), l.on),
        ) +
          `<div id="glow" class="preview" style="--glow:${glow(l)}"><span>${t("Color preview", "色彩预览")}</span></div>` +
          fields(
            num("l-mask", t("Target mask", "目标掩码"), l.mask) +
              num("l-gid", t("Channel / group", "频道 / 分组"), l.gid) +
              num("l-mode", t("Mode", "模式"), l.mode),
          ) +
          slider("l-dim", t("Brightness", "亮度"), l.dim, 0, 255) +
          slider("l-cct", t("Temperature · CCT", "色温 · CCT"), l.cct, 0, 255) +
          btn("light", sendLabel() + " · B1", "primary"),
      ) +
      card(
        title(t("Color & effects", "色彩与特效")) +
          slider("l-hue", t("Hue · °", "色相 · °"), l.hue, 0, 360) +
          slider("l-sat", t("Saturation", "饱和度"), l.sat, 0, 255) +
          fields(
            num("l-fx", t("FX group", "特效组"), l.fx) +
              num("l-variant", t("Variation", "子效果"), l.variant),
          ) +
          row(
            btn("color", sendLabel() + " · B2", "primary") +
              btn("pulse", t("Single pulse", "单次脉冲"), "danger"),
          ) +
          note(
            t(
              "B2 acts on the current controller target. Set B1 first.",
              "B2 作用于控制器当前目标，请先设置 B1。",
            ),
          ),
      ) +
      "</div>" +
      card(
        title(t("Sync pulse · B5", "同步脉冲 · B5")) +
          fields(
            num(
              "pulse-ms",
              t("Duration · ms", "时长 · 毫秒"),
              50,
              5,
              327675,
              5,
            ) +
              num("peak", "Peak DIM", 0) +
              num("peak-cct", "Peak CCT", 0) +
              num("base", "Base DIM", 0) +
              num("base-cct", "Base CCT", 0) +
              num("flags", "Flags", 0),
          ) +
          btn("sync", sendLabel() + " · B5"),
      )
    );
  }
  function timeline() {
    const stop = disabled();
    if (stop) return stop;
    const steps = state.steps,
      s = steps[stepIndex] || {
        ...state.light,
        ms: 500,
        fade: false,
        wait: false,
      };
    const strip = steps
      .map((st, i) =>
        btn(
          "step-" + i,
          "#" + (i + 1) + "<br>" + st.ms + " ms",
          i === stepIndex ? "chosen" : "",
          `style="--glow:${glow(st)};flex:${st.ms} 0 72px"`,
        ),
      )
      .join("");
    return (
      card(
        row(
          title(t("Program", "灯光程序")) +
            `<small>${steps.length} / 16 · ${steps.reduce((n, v) => n + v.ms, 0) / 1000} s</small>`,
        ) +
          (strip
            ? `<div class="timeline">${strip}</div>`
            : note(
                t(
                  "Create a step from your current light settings. Each tick is 5 ms.",
                  "使用当前灯光参数新建步骤。每个时间单位为 5 毫秒。",
                ),
              )) +
          row(
            btn(
              "op-1",
              t("Play", "播放"),
              "primary",
              steps.length ? "" : "disabled",
            ) +
              btn("op-2", t("Pause", "暂停")) +
              btn("op-0", t("Stop", "停止")) +
              btn("new-step", t("New step", "新建步骤")),
          ),
      ) +
      card(
        title(
          stepIndex < 0 ? t("New step", "新建步骤") : "#" + (stepIndex + 1),
        ) +
          fields(
            num(
              "st-ms",
              t("Duration · ms", "时长 · 毫秒"),
              s.ms,
              5,
              327675,
              5,
            ) +
              [
                "mask",
                "gid",
                "mode",
                "dim",
                "cct",
                "hue",
                "sat",
                "fx",
                "variant",
              ]
                .map((k) =>
                  num(
                    "st-" + k,
                    k.toUpperCase(),
                    s[k],
                    0,
                    k === "hue" ? 360 : 255,
                  ),
                )
                .join(""),
          ) +
          row(
            toggle("fade", t("Fade", "渐变"), s.fade) +
              toggle("wait", t("Wait for trigger", "等待触发"), s.wait),
          ) +
          row(
            btn(
              "save-step",
              stepIndex < 0
                ? t("Add step", "添加步骤")
                : t("Update step", "更新步骤"),
              "primary",
            ) +
              (stepIndex >= 0
                ? btn("write-step", sendLabel() + " · B3") +
                  btn("remove-step", t("Remove", "移除"), "danger")
                : ""),
          ),
      ) +
      note(
        t(
          "Select a step and send B3 to write it. Play, Pause and Stop use B4 on the controller’s existing program.",
          "选中步骤后发送 B3 写入。播放、暂停、停止使用 B4 控制设备上已写入的程序。",
        ),
      )
    );
  }
  function scenes() {
    const name = t("Scene name", "场景名称");
    return (
      card(
        title(t("Save current setup", "保存当前配置")) +
          row(
            `<div class="stretch">${field("scene", name, scene, "text", 'maxlength="80"')}</div>` +
              btn("save", t("Save scene", "保存场景"), "primary"),
          ) +
          note(
            t(
              "Includes groups, continuous light and all timeline steps. Keys and connection details stay out of scenes.",
              "包含分组、常亮灯与全部时间轴步骤。密钥与连接信息不会写入。",
            ),
          ),
      ) +
      (state.scenes.length
        ? '<div class="grid">' +
          state.scenes
            .map((s, i) =>
              card(
                title(esc(s.name)) +
                  note(
                    `${s.active} ${t("groups", "组")} · ${s.steps.length} ${t("steps", "步")}`,
                  ) +
                  row(
                    btn("load-" + i, t("Load", "载入")) +
                      btn("replace-" + i, t("Overwrite", "覆盖")) +
                      btn("delete-" + i, t("Delete", "删除"), "danger"),
                  ),
              ),
            )
            .join("") +
          "</div>"
        : card(
            note(
              t(
                "No scenes yet. Set your groups, name a look and save it here.",
                "暂无场景。设置分组后在这里命名并保存。",
              ),
            ),
          ))
    );
  }
  function nearby() {
    return link.devices
      .map((d, i) =>
        btn(
          "choose-" + d.id,
          (d.name ? esc(d.name) : t("Peripheral ", "外设 ") + (i + 1)) +
            " · " +
            Number(d.rssi) +
            " dBm",
        ),
      )
      .join(" ");
  }
  function devices() {
    const mock = link.kind === "mock",
      bridge = profile === "Bridge",
      p = Wire.profiles[profile] || {};
    const transport = { ble: "Bluetooth LE" };
    if (link.serial) transport.serial = "Serial · 115200 8N1";
    const profiles = {
      Bridge: "SerialBridgeV1",
      A: "ProtocolProfileA",
      B: "ProtocolProfileB",
      C: "ProtocolProfileC",
      Legacy: "ProtocolProfileC · Legacy",
      D: "ProtocolProfileD",
    };
    if (window.AndroidBridge) profiles.E = "ProtocolProfileE";
    const form =
      fields(
        select("kind", t("Connection", "连接方式"), kind, transport) +
          (kind === "ble"
            ? select("profile", t("Protocol", "协议"), profile, profiles)
            : "") +
          (bridge
            ? select("scope", "CRC-8 / MAXIM", "", {
                "": t("Choose scope", "选择校验范围"),
                include: t("Include F0", "包含 F0"),
                exclude: t("Exclude F0", "排除 F0"),
              })
            : ""),
      ) +
      (kind === "serial" && link.native
        ? field("path", t("Port", "串口"), "/dev/cu.")
        : "") +
      (kind === "ble" && profile !== "E"
        ? fields(
            field(
              "service",
              "Service UUID",
              p.service || "",
              "text",
              p.service ? "readonly" : "",
            ) +
              field(
                "write",
                "Write UUID",
                p.write || "",
                "text",
                p.write ? "readonly" : "",
              ) +
              field(
                "notify",
                t("Notify UUID · optional", "通知 UUID · 可选"),
                p.notify || "",
              ),
          )
        : "");
    const setup = mock
      ? card(
          title(t("Connect a device", "连接设备")) +
            note(
              t(
                "Use only your own equipment. Enter the UUIDs and CRC coverage verified for your controller. Scanning starts on request.",
                "仅连接自己的设备。请填写已确认的 UUID 和校验范围。点击下方按钮后才会开始搜索。",
              ),
            ) +
            form +
            btn(
              "connect",
              kind === "serial"
                ? t("Open port", "打开串口")
                : t("Discover", "查找设备"),
              "primary",
            ),
        )
      : card(
          row(
            title(
              link.profile +
                " · " +
                (link.ready
                  ? t("Connected", "已连接")
                  : t("Waiting", "等待连接")),
            ) + btn("disconnect", t("Back to simulator", "返回模拟器")),
          ) + `<div id="nearby">${link.ready ? "" : nearby()}</div>`,
        );
    let session = "";
    const sharing =
      shared && !mock && bridge && link.ready
        ? card(
            toggle(
              "share",
              t("Allow CLI on this connection", "允许 CLI 使用本次连接"),
              shared.sharing,
            ) +
              note(
                t(
                  "Explicit --live requests may operate your bridge until you disconnect.",
                  "此连接断开前，使用 --live 的命令可以操作桥接设备。",
                ),
              ),
          )
        : "";
    if (bridge) {
      session = card(
        title("SerialBridgeV1") +
          note(
            t(
              "B6 reads controller status. B0 uses raw enable bits and target mask.",
              "B6 查询控制器状态。B0 使用原始启用位和目标掩码。",
            ),
          ) +
          fields(
            num("bits", t("Enable bits", "启用位"), 0, 0, 15) +
              num("mask", "Mask", state.light.mask),
          ) +
          row(
            btn("global", sendLabel() + " · B0") +
              btn("query", t("Query status", "查询状态") + " · B6", "primary"),
          ),
      );
    } else if (!mock && link.ready) {
      session = card(
        title("ProtocolProfile" + profile) +
          note(
            t(
              "Advanced · Supply independently verified bytes. B and C add framing checks. A and D require a complete authenticated Proxy PDU. No key is sent.",
              "高级操作：请提供独立验证的字节。B 和 C 添加帧校验，A 和 D 需要完整的已认证代理 PDU，不发送密钥。",
            ),
          ) +
          (profile === "E"
            ? fields(
                num("seq", "Seq", 0) +
                  field("uuid", "UUID · 3 bytes") +
                  num("gid", "Group", 0) +
                  field("cmd", "CMD · hex") +
                  field("data", "Data · 5 bytes"),
              )
            : field("body", "Hex")) +
          btn("packet", t("Review & send", "检查并发送"), "primary"),
      );
    }
    const mesh = ["A", "D"].includes(profile)
      ? card(
          title(
            "Mesh · " +
              (link.keys.ready
                ? t("Loaded", "已导入")
                : t("Session only", "仅本次会话")),
          ) +
            note(
              t(
                "Import your own JSON with netKey and appKey, each 32 hex digits. Keys are held in memory only. Automatic device encryption awaits complete profile specifications.",
                "请导入自己的 JSON，netKey 与 appKey 各为 32 位十六进制。密钥仅存内存；设备自动加密仍需补全协议。",
              ),
            ) +
            fields(
              field(
                "netKey",
                "NetKey",
                "",
                "password",
                'maxlength="32" autocomplete="new-password"',
              ) +
                field(
                  "appKey",
                  "AppKey",
                  "",
                  "password",
                  'maxlength="32" autocomplete="new-password"',
                ),
            ) +
            row(
              btn("keys", t("Import manually", "手动导入")) +
                btn("forget", t("Clear keys", "清除密钥"), "danger"),
            ) +
            '<input id="key-file" type="file" accept=".json,application/json">',
        )
      : "";
    return (
      setup +
      sharing +
      mesh +
      session +
      card(
        title(t("Compatibility", "兼容范围")) +
          note(
            t(
              "A–D support GATT access with known characteristics. E manufacturer advertising is available on Android. Mobile UUID lists are observation only. No automatic pairing or inferred vendor commands.",
              "A–D 可经已知特征访问 GATT，Android 支持 E 厂商数据广播。移动端 UUID 列表只读。不会自动配对或推测设备指令。",
            ),
          ),
      )
    );
  }
  function settings() {
    const s = state.settings;
    return (
      '<div class="grid">' +
      card(
        title(t("Preferences", "偏好设置")) +
          select("s-language", t("Language", "语言"), s.language, {
            auto: t("System", "跟随系统"),
            en: "English",
            zh: "简体中文",
          }) +
          select(
            "active",
            t("Active groups · simulator", "模拟器分组"),
            state.active,
            {
              1: "A",
              2: "A–B",
              3: "A–C",
              4: "A–D",
              5: "A–E",
              6: "A–F",
              7: "A–F · 1",
              8: "A–F · 1–2",
              9: "A–F · 1–3",
            },
          ) +
          toggle(
            "s-continuous",
            t("Continuous management", "常亮灯管理"),
            s.continuous,
          ) +
          toggle(
            "s-modeling",
            t("Modeling enhancements", "造型灯增强"),
            s.modeling,
          ) +
          toggle(
            "s-low",
            t("Extended low power · LOW", "扩展低功率 · LOW"),
            s.low,
          ) +
          toggle(
            "s-overdrive",
            t("Overdrive · OD", "超功率 · OD"),
            s.overdrive,
          ),
      ) +
      card(
        title(t("Exposure & radio", "曝光与无线")) +
          select("s-ttl", t("Transmit protocol", "发射协议"), s.ttl, {
            standard: "Standard",
            directEV: "Direct-EV",
          }) +
          toggle(
            "s-standardOnly",
            t("Standard-only receiver", "接收端仅标准协议"),
            s.standardOnly,
          ) +
          toggle("s-third", t("TCM · third stops", "TCM · 1/3 档"), s.third) +
          fields(
            field("s-radioID", "Radio ID", s.radioID) +
              field("s-channel", t("Channel", "频道"), s.channel),
          ) +
          note(
            t(
              "Use Standard for mixed receivers. Actual channel limits depend on hardware.",
              "混合接收设备建议使用标准协议。可用频道由硬件决定。",
            ),
          ) +
          btn(
            "reset",
            t("Reset preferences & groups", "重置偏好与分组"),
            "danger",
          ),
      ) +
      "</div>" +
      card(
        title(t("About & legal", "关于与法律")) +
          note(
            "LumaSync 0.1.0 · © 2026 VailElla and LumaSync Contributors · Apache-2.0",
          ) +
          note(
            t(
              "Independent software, provided as is without warranty. Use only within local radio and hardware limits.",
              "独立软件，按原样提供，不附担保。请遵守当地无线电规定及硬件限制。",
            ),
          ) +
          '<p><a href="https://github.com/VailElla/LumaSync/issues/new" rel="noreferrer" ' +
          (link.native ? "" : 'target="_blank"') +
          ">" +
          t("Contact via GitHub Issues", "通过 GitHub Issues 联系") +
          "</a></p>" +
          '<a href="mailto:63608800+VailElla@users.noreply.github.com">63608800+VailElla@users.noreply.github.com</a>' +
          Object.entries(globalThis.legal || {})
            .map(
              ([k, v]) =>
                `<details><summary>${k}</summary><pre>${esc(v)}</pre></details>`,
            )
            .join(""),
      )
    );
  }
  function render() {
    document.documentElement.lang = t("en", "zh-CN");
    $("nav").innerHTML = Object.entries(tabs())
      .map(([k, [label]]) =>
        btn(
          k,
          `<svg viewBox="0 0 24 24"><path d="${icons[k]}"/></svg>${label}`,
          k === page ? "active" : "",
          k === page ? 'aria-current="page"' : "",
        ),
      )
      .join("");
    $("eyebrow").textContent = "LumaSync  /  " + t("Studio", "工作室");
    $("title").textContent = tabs()[page][1];
    $("panel").innerHTML = {
      groups,
      lights,
      timeline,
      scenes,
      devices,
      settings,
    }[page]();
    connection();
    monitor();
  }
  function read(id) {
    const el = $(id);
    if (!el.checkValidity()) {
      el.reportValidity();
      throw Error(t("Check input", "请检查输入"));
    }
    if (el.type === "checkbox") return el.checked;
    if (el.type === "number" || el.type === "range")
      return el.value === "" ? undefined : Number(el.value);
    return el.value.trim();
  }
  function updateLevel(key, v) {
    const g = state.groups[key];
    if (g.mode === "M")
      g.manual = Luma.clamp(-v, ...Luma.bounds(state.settings));
    else g.fec = Luma.clamp(v, -128, 127);
    $("read-" + key).textContent =
      g.mode === "M" ? power(g.manual) : fec(g.fec);
    $("level-" + key).value = g.mode === "M" ? -g.manual : g.fec;
  }
  document.addEventListener("input", (e) => {
    const el = e.target,
      [prefix, k] = el.id.split("-");
    if (prefix === "level") {
      updateLevel(k, Number(el.value));
      save();
    }
    if (prefix === "l" && el.type === "range") {
      state.light[k] = Number(el.value);
      $("out-" + el.id).textContent = el.value;
      $("glow").style.setProperty("--glow", glow(state.light));
      save();
    }
    if (el.id === "scene") {
      scene = el.value;
      presets.cancel();
    }
  });
  document.addEventListener("change", async (e) => {
    const el = e.target,
      [prefix, k] = el.id.split("-");
    try {
      if (el.id === "share") {
        if (!el.checked) {
          shared.share(false);
          return;
        }
        el.checked = false;
        ask(
          t(
            "Allow local CLI requests to write to this bridge?",
            "允许本机 CLI 向该桥接设备写入？",
          ),
          () => {
            shared.share(true);
            render();
          },
        );
        return;
      }
      if (el.id === "key-file") {
        const file = el.files[0];
        if (!file) return;
        try {
          if (file.size > 4096) throw Error();
          link.keys.import(JSON.parse(await file.text()));
        } catch {
          throw Error(t("Invalid key file", "密钥文件格式无效"));
        } finally {
          el.value = "";
        }
      } else if (el.id === "shot-group") {
        selected = read(el.id);
        return;
      } else if (prefix === "s") {
        state.settings[k] = read(el.id);
        Luma.applyLimits(state);
        if (k === "standardOnly") receiver = new Luma.Receiver();
      } else if (prefix === "l") {
        state.light[k] = read(el.id);
        save();
        return;
      } else if (prefix === "lamp" || prefix === "enabled") {
        state.groups[k][prefix] = el.checked;
        save();
        return;
      } else if (el.id === "active") state.active = Number(el.value);
      else if (el.id === "kind") {
        kind = el.value;
        profile = "Bridge";
        link.keys.clear();
      } else if (el.id === "profile") {
        profile = el.value;
        link.keys.clear();
      } else return;
      save();
      render();
    } catch (err) {
      toast(err.message);
    }
  });
  async function send(frame, confirm = false) {
    const session = link.kind,
      codec = link.codec,
      target = link.profile;
    const perform = async () => {
      if (
        session !== link.kind ||
        codec !== link.codec ||
        target !== link.profile ||
        !link.ready
      )
        throw Error(t("Connection changed", "连接已变化"));
      if (target === "Bridge") record("TX · " + Wire.hex(frame));
      else record("TX · " + frame.length + " bytes");
      await link.send(frame);
      toast(
        session === "mock"
          ? t("Simulator replied", "模拟器已响应")
          : t("Write requested", "已请求写入"),
      );
    };
    if (confirm)
      ask(
        t("Send to ", "确认发送至 ") +
          session +
          " / " +
          target +
          "?\n" +
          Wire.hex(frame),
        perform,
      );
    else await perform();
  }
  function preset(action, name) {
    presets.request(name, action, state);
    const exists = state.scenes.some((s) => s.name === name.trim());
    const verb =
      action === "delete"
        ? t("Delete", "删除")
        : exists
          ? t("Overwrite", "覆盖")
          : t("Save", "保存");
    ask(verb + " “" + name.trim() + "” ?", () => {
      presets.confirm(state);
      scene = "";
      save();
      render();
    });
  }
  async function action(id) {
    const [op, k, v] = id.split("-"),
      c = link.codec;
    if (Object.hasOwn(icons, id)) {
      page = id;
      presets.cancel();
      window.scrollTo(0, 0);
      render();
      return;
    }
    if (id === "enable") state.settings.continuous = true;
    else if (id === "reset")
      return ask(
        t(
          "Reset preferences, groups and current program? Saved scenes are kept.",
          "重置偏好、分组和当前程序？保留已保存场景。",
        ),
        async () => {
          shared?.share(false);
          await link.close();
          profile = "Bridge";
          kind = "ble";
          receiver = new Luma.Receiver();
          state = Luma.restore({ scenes: state.scenes });
          stepIndex = -1;
          save();
          render();
        },
      );
    else if (op === "mode") {
      state.groups[k].mode = v;
      Luma.applyLimits(state);
    } else if (op === "plus" || op === "minus") {
      updateLevel(k, Number($("level-" + k).value) + (op === "plus" ? 1 : -1));
      save();
      return;
    } else if (op === "tcm") {
      const result = receiver.tcm(
        k,
        Luma.bounds(state.settings)[1],
        state.settings.third,
      );
      if (result == null)
        return toast(
          t("No main exposure for this group", "此组尚无有效主曝光"),
        );
      Object.assign(state.groups[k], { manual: result, mode: "M" });
    } else if (id === "shot") {
      const shot = receiver.receive(
        selected,
        {
          standard: read("standard"),
          direct: read("direct"),
          phase: read("shot-phase"),
          cameraApplied: read("applied"),
          fec: state.groups[selected].fec,
        },
        state.settings.standardOnly,
      );
      save();
      $("result").textContent = shot
        ? selected + " · " + shot.path + " · " + shot.energy
        : t("No applicable command", "没有可用指令");
      return;
    } else if (id === "connect") {
      const value = (id) => ($(id) ? read(id) : "");
      await link.connect({
        kind,
        profile,
        scope: value("scope"),
        service: value("service"),
        write: value("write"),
        notify: value("notify"),
        path: value("path"),
      });
    } else if (id === "disconnect") {
      shared?.share(false);
      await link.close();
      kind = "ble";
      profile = "Bridge";
    } else if (op === "choose") {
      link.choose(Number(k));
      return;
    } else if (id === "keys") {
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
      return send(frame, true);
    } else if (id === "global")
      return send(c.encode(176, [read("bits"), read("mask")]));
    else if (id === "query") return send(c.encode(182, []));
    else if (["light", "color", "pulse"].includes(id)) {
      for (const k of Object.keys(Luma.lightDefaults))
        state.light[k] = read("l-" + k);
      save();
      return send(
        id === "light"
          ? c.light(state.light)
          : c.color(state.light, id === "pulse"),
        id === "pulse",
      );
    } else if (id === "sync")
      return send(
        c.encode(181, [
          ...Wire.le(read("pulse-ms") / 5),
          ...["peak", "peak-cct", "base", "base-cct", "flags"].map(read),
        ]),
      );
    else if (id === "new-step") stepIndex = -1;
    else if (op === "step") stepIndex = Number(k);
    else if (id === "save-step") {
      const st = { fade: read("fade"), wait: read("wait") };
      for (const key of [
        "ms",
        "mask",
        "gid",
        "mode",
        "dim",
        "cct",
        "hue",
        "sat",
        "fx",
        "variant",
      ])
        st[key] = read("st-" + key);
      const i = stepIndex < 0 ? state.steps.length : stepIndex;
      c.step(st, i);
      state.steps[i] = st;
      stepIndex = i;
    } else if (id === "remove-step")
      return ask(t("Remove step ", "移除步骤 ") + (stepIndex + 1) + "?", () => {
        state.steps.splice(stepIndex, 1);
        stepIndex = -1;
        save();
        render();
      });
    else if (id === "write-step")
      return send(c.step(state.steps[stepIndex], stepIndex));
    else if (op === "op") return send(c.transport(Number(k)));
    else if (id === "save") return preset("save", read("scene"));
    else if (["delete", "replace"].includes(op))
      return preset(op === "delete" ? "delete" : "save", state.scenes[k].name);
    else if (op === "load") {
      presets.cancel();
      const s = state.scenes[k];
      scene = s.name;
      stepIndex = -1;
      state = Luma.applyLimits({ ...state, ...Luma.snapshot(s) });
      toast(t("Scene loaded locally", "已载入本地场景"));
    }
    save();
    render();
  }
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-action]");
    origin = button?.getBoundingClientRect();
    const id = button?.dataset.action;
    if (id) action(id).catch((err) => toast(err.message));
  });
  window.addEventListener("pagehide", () => link.keys.clear());
  if (window.SharedStudio) {
    shared = new SharedStudio(
      () => ({ ...state, history: receiver.history }),
      (incoming) => {
        const prior = state,
          { history, ...studio } = incoming;
        state = Luma.restore(studio);
        receiver = new Luma.Receiver(history);
        if (stepIndex >= state.steps.length) stepIndex = -1;
        if (JSON.stringify(state) !== JSON.stringify(prior)) {
          if ($("dialog").open) cancel();
          render();
        }
      },
      (msg) => {
        record(msg);
        toast(msg);
      },
      link,
    );
    shared.sync().then(() => {
      if (!$("title").textContent) render();
    });
  } else render();
  if (!saved) toast(t("Check local storage", "请检查本地存储"));
});
