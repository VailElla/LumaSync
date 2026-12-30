// SPDX-License-Identifier: Apache-2.0
// Exercise the shipped UI and WASM through the native radio boundary. No
// Bluetooth adapter is used, even when a local developer has a paired lamp.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

async function choose(page, id, value) {
  await page.locator("#" + id).click();
  await page.locator(`#picker .choices button[value="${value}"]`).click();
}

const { chromium } = createRequire(import.meta.url)("playwright-core");
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => browser?.close());
const dim = "F0BE080102020A01342A023A";
const temp = "F0BE080102010A01282B048B";
const off = "F0BE080102030A000541016C";
const multiple = "F0BE080102010A01052E0712";

async function client(t, relay = false, locale = "zh-CN", apple = "", nativeFollow = false) {
  const page = await browser.newPage({
    locale,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(4500);
  await page.addInitScript(
    ({ relay, apple, nativeFollow }) => {
      window.lumaNativeFollow = nativeFollow;
      window.sent = [];
      window.requests = [];
      window.hold = false;
      window.respond = () => lumaEvent({
        type: "published", channel: "light",
        publication: requests.filter((r) => r.op === "write").at(-1)?.publication,
      });
      const mock = (body) => {
        const { channel, op, profile, hex } = body;
        window.requests.push(body);
        const emit = (data) =>
          queueMicrotask(() => lumaEvent({ channel, ...data }));
        if (op === "scan") {
          if (profile === "Direct" && !relay) emit({ type: "ready" });
          else
            emit({
              type: "found",
              name: channel === "panel" ? "Dial" : "Computer",
              id: 0,
            });
        }
        if (op === "select")
          emit({ type: "ready", generation: channel === "panel" ? 4 : undefined });
        if (op === "write" || op === "advertise") {
          if (channel !== "light" || op !== (relay ? "write" : "advertise"))
            throw Error("Output crossed to handheld or wrong transport");
          window.sent.push(Wire.parse(hex));
          if (!window.hold) emit({ type: "published", publication: body.publication });
        }
      };
      if (relay || apple) {
        let enabled = false;
        let seq = 7;
        const handlers = {
          lighting: { postMessage: mock },
          broadcast: {
            async postMessage(msg) {
              window.requests.push(msg);
              if (msg.op === "reserve") return { seq: seq++ };
              if (msg.op === "start") enabled = true;
              if (msg.op === "stop") enabled = false;
              if (msg.op === "publish") {
                if (window.failPublish) throw Error("Advertising failed");
                window.sent.push(msg.words);
                if (window.hold)
                  await new Promise((resolve) => { window.respond = resolve; });
              }
              return { relay: enabled };
            },
          },
        };
        if (apple === "mac") {
          handlers.desktop = {
            async postMessage(body) {
              const req = JSON.parse(body);
              return JSON.stringify({
                ok: true,
                result: req.reserve
                  ? { seq: seq++, expiresAt: Date.now() + 4000 }
                  : { revision: 1 },
              });
            },
          };
        }
        window.webkit = { messageHandlers: handlers };
        if (apple)
          localStorage.setItem(
            "lumasync.broadcast.v1",
            JSON.stringify({
              id: [18, 52, 86],
              group: 1,
              seq: 7,
              groups: [],
            }),
          );
      } else window.AndroidBridge = { postMessage: (s) => mock(JSON.parse(s)) };
    },
    { relay, apple, nativeFollow },
  );
  await page.goto(new URL("../../App/web/index.html", import.meta.url).href);
  const control = (id) => page.locator('[data-action="' + id + '"]').first();
  const click = (id) => control(id).click();
  const send = (hex) =>
    page.evaluate(
      (hex) => lumaEvent({ channel: "panel", type: "data", hex }),
      hex,
    );
  const packets = () => page.evaluate(() => sent);
  const sent = async (n) => {
    await page.waitForFunction((n) => window.sent.length >= n, n);
    const data = await packets();
    assert.equal(data.length, n);
    return data;
  };
  const open = async () => {
    await click(relay ? "direct-computer" : "direct");
    if (relay) await click("choose-0");
  };
  const pair = async () => {
    await open();
    assert.equal(await control("direct-save").count(), 0);
    assert.equal(await control("adjust").count(), 0);
    await click("direct-pair");
    assert.equal(await control("direct-save").count(), 0);
    await click("direct-test");
    await click("direct-save");
    await control("direct-on").waitFor();
  };
  const follow = async () => {
    await click("handheld");
    await click("panel-scan");
    await click("pick-0");
    await click("follow");
  };
  const ack = () => page.evaluate(() => respond());
  const hold = () => page.evaluate(() => (window.hold = true));
  return {
    page,
    click,
    control,
    send,
    sent,
    packets,
    open,
    pair,
    follow,
    ack,
    hold,
  };
}

for (const apple of ["ios", "mac"]) {
  test(
    apple +
      " uses short UUIDs locally without scanning and offers a separate computer route",
    async (t) => {
      const { page, pair, click, sent, control } = await client(
        t,
        false,
        "en-US",
        apple,
      );
      await control("direct-computer").waitFor();
      await pair();
      await click("direct-off");
      const [pairing, probe, off] = await sent(3);
      assert.deepEqual(
        pairing,
        [78, 0x807f, 0x2000, 0x0507, 0xdfff, 0xdefe, 0x3212, 0x7637, 0x2005],
      );
      assert.deepEqual(
        probe,
        [78, 0x807f, 0x2000, 0x0508, 0x1412, 0x2157, 0x2041, 0x2002, 0x2001],
      );
      assert.equal(off[6] ^ (off[2] + 2), 0x42);
      const requests = await page.evaluate(() => window.requests);
      assert.deepEqual(
        requests.map((r) => r.op),
        ["open", "publish", "publish", "publish"],
      );
      assert.deepEqual(
        requests.slice(1).map((r) => r.pair),
        [true, false, false],
      );
      assert.ok(requests.slice(1).every((r) => Number.isFinite(r.expiresAt)));
      await click("settings");
      if (apple === "mac") {
        await click("direct-relay");
        await page.getByText("Stop relay", { exact: true }).click();
        await page.getByText("Start relay", { exact: true }).waitFor();
        assert.deepEqual(
          await page.evaluate(() => requests.slice(-3).map((r) => r.op)),
          ["status", "start", "stop"],
        );
      } else assert.equal(await control("direct-relay").count(), 0);
    },
  );
}

test("iOS direct keeps a final zero slider value while a UUID list is on air", async (t) => {
  const ui = await client(t, false, "en-US", "ios");
  await ui.pair();
  await ui.hold();
  const drag = (levels) => ui.page.locator("#l-dim").evaluate((slider, levels) => {
    for (const level of levels) {
      slider.value = level;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    }
    slider.dispatchEvent(new Event("change", { bubbles: true }));
  }, levels);
  await drag([42]);
  await ui.sent(3);
  await drag([30, 15, 0]);
  await ui.ack();
  const words = (await ui.sent(4)).at(-1);
  assert.equal(words[6] ^ (words[2] + 2), 0x43);
  assert.equal(words[8] ^ (words[2] + 4), 0);
  await ui.ack();
  await ui.sent(4);
});

test("Mac radio loss clears relay status and cannot close a new session", async (t) => {
  const { page, open, click, control } = await client(t, false, "en-US", "mac");
  await open();
  await click("settings");
  await click("direct-relay");
  await page.getByText("Stop relay", { exact: true }).waitFor();
  const connection = await page.evaluate(() => {
    const { connection } = requests.find((r) => r.op === "open");
    lumaRelayChanged(false);
    lumaEvent({ type: "closed", connection });
    return connection;
  });
  assert.ok(Number.isInteger(connection));
  await page.getByText("Start relay", { exact: true }).waitFor();
  await click("devices");
  await open();
  await page.evaluate((connection) => lumaEvent({ type: "closed", connection }), connection);
  await click("direct-pair");
  await control("direct-test").waitFor();
  const published = await page.evaluate(() => requests.at(-1));
  assert.equal(published.op, "publish");
  assert.notEqual(published.connection, connection);
});

test("Apple publication failure cannot enable verification or retry through another radio", async (t) => {
  const { page, open, click, control } = await client(t, false, "en-US", "ios");
  await open();
  await page.evaluate(() => {
    window.failPublish = true;
  });
  await click("direct-pair");
  await page.waitForFunction(() => window.requests.length === 2);
  assert.equal(await control("direct-test").count(), 0);
  assert.equal(await control("direct-save").count(), 0);
  await click("disconnect");
  assert.deepEqual(await page.evaluate(() => requests.map((r) => r.op)), [
    "open",
    "publish",
    "close",
  ]);
});

for (const relay of [false, true]) {
  test(
    (relay ? "Apple relay" : "Android direct") +
      " pairs only on request, persists the confirmed group and separates power, dim and temperature",
    async (t) => {
      const { page, pair, sent, open, click, control } = await client(t, relay);
      await pair();
      const requests = await page.evaluate(() => window.requests);
      assert.equal(requests[0].profile, "Direct");
      if (relay) {
        assert.equal(
          requests[0].service,
          "a0788c80-c6fd-4c57-8d63-482fa2f3b913",
        );
        assert.equal(requests[0].write, "a0788c81-c6fd-4c57-8d63-482fa2f3b913");
      }
      const [binding, probe] = await sent(2);
      const uid = binding.slice(15, 18);
      assert.deepEqual(binding, [
        19,
        255,
        78,
        0,
        127,
        109,
        63,
        101,
        0,
        5,
        255,
        255,
        255,
        254,
        16,
        ...uid,
        1,
        0,
      ]);
      assert.deepEqual(probe, [
        19,
        255,
        78,
        0,
        127,
        109,
        63,
        101,
        1,
        5,
        ...uid,
        1,
        67,
        0,
        1,
        0,
        5,
        0,
      ]);
      assert.equal(await page.locator("#l-dim").inputValue(), "5");
      await click("direct-on");
      await page.locator("#l-dim").press("ArrowRight");
      await page.locator("#l-cct").press("End");
      await click("direct-off");
      assert.deepEqual(
        (await sent(6)).slice(2).map((p) => p.slice(14)),
        [
          [65, 0, 1, 1, 0, 0],
          [67, 0, 1, 0, 6, 0],
          [70, 0, 1, 100, 0, 0],
          [66, 0, 1, 1, 0, 0],
        ],
      );
      await page.reload();
      await open();
      await control("adjust").waitFor();
      await sent(0);
      await click("adjust");
      await click("direct-apply");
      const packets = await sent(2);
      assert.deepEqual(
        packets.map((p) => p.slice(8, 15)),
        [
          [6, 5, ...uid, 1, 70],
          [7, 5, ...uid, 1, 67],
        ],
      );
      assert.equal(await page.locator("#l-mask").count(), 0);
      assert.equal(await control("color").count(), 0);
      await click("devices");
      await page.locator("#lamp-options > summary").click();
      await page.locator("#lamp-group").fill("3");
      await page.locator("#lamp-group").press("Tab");
      await control("direct-pair").waitFor();
      assert.equal(await control("adjust").count(), 0);
      await click("direct-pair");
      assert.deepEqual((await sent(3)).at(-1).slice(14), [16, ...uid, 3, 0]);
    },
  );
}

test("disconnect before a pairing write completes cannot create a lamp or unlock the dial", async (t) => {
  const ui = await client(t);
  await ui.open();
  await ui.hold();
  await ui.click("direct-pair");
  await ui.sent(1);
  assert.equal(await ui.control("direct-test").count(), 0);
  await ui.page.evaluate(() =>
    lumaEvent({ channel: "light", type: "error", text: "Advertising failed" }),
  );
  await ui.open();
  await ui.ack();
  assert.equal(await ui.control("direct-save").count(), 0);
  assert.equal(await ui.control("adjust").count(), 0);
  await ui.sent(1);
});

test("handheld changes reach a paired light through the relay, never through the input", async (t) => {
  const ui = await client(t, true);
  await ui.pair();
  await ui.follow();
  await ui.send("F0BE");
  await ui.send("F0B1F0B9");
  await ui.send(temp.slice(0, 12));
  await ui.sent(2);
  await ui.send(temp.slice(12));
  await ui.send(temp);
  await ui.send(dim);
  await ui.send(off);
  const rows = await ui.sent(5);
  assert.deepEqual(
    rows.slice(2).map((p) => p.slice(13)),
    [
      [1, 70, 0, 1, 42, 0, 0],
      [1, 67, 0, 1, 0, 52, 0],
      [1, 66, 0, 1, 1, 0, 0],
    ],
  );
  await choose(ui.page, "panel-group", "11");
  await ui.click("follow");
  await ui.send(temp);
  await ui.sent(5);
  await ui.click("lights");
  assert.equal(await ui.page.locator("#l-dim").inputValue(), "52");
  assert.equal(await ui.page.locator("#l-cct").inputValue(), "43");
});

test("a full sequence turn on another group does not swallow the next power change", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.send(dim);
  await ui.sent(3);
  await ui.page.evaluate(() => {
    function turn(seq, group, on) {
      const body = [240, 190, 8, 1, 2, seq & 255, group, on, 52, 42, 1];
      const hex = Wire.hex([...body, Wire.maxim(body)]);
      lumaEvent({ channel: "panel", type: "data", hex });
    }
    // The last selected event was sequence 2. Only the final change is on A.
    for (let i = 3; i < 258; i++) turn(i, 11, 1);
    turn(2, 10, 0);
    turn(2, 10, 0);
  });
  const rows = await ui.sent(4);
  assert.deepEqual(
    rows.slice(2).map((p) => [p[13], p[14]]),
    [
      [1, 67],
      [1, 66],
    ],
  );
});

test("a late copy of the last off event cannot undo manual power after half a turn", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.send(off);
  await ui.sent(3);
  await ui.click("lights");
  await ui.click("direct-on");
  await ui.sent(4);
  await ui.page.evaluate(() => {
    for (let seq = 4; seq <= 132; seq++) {
      const body = [240, 190, 8, 1, 2, seq, 11, 1, 52, 42, 2];
      const hex = Wire.hex([...body, Wire.maxim(body)]);
      lumaEvent({ channel: "panel", type: "data", hex });
    }
  });
  await ui.send(off);
  const rows = await ui.sent(4);
  assert.deepEqual(
    rows.slice(2).map((p) => p[14]),
    [66, 65],
  );
});

test("an in-flight dial event cannot overwrite a later manual adjustment or replay after disconnect", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.hold();
  await ui.send(temp);
  await ui.send(dim);
  await ui.send(dim);
  await ui.click("lights");
  await ui.page.locator("#l-dim").evaluate((el) => {
    el.value = 77;
    for (const name of ["input", "change"])
      el.dispatchEvent(new Event(name, { bubbles: true }));
  });
  await ui.sent(3);
  await ui.ack();
  // The obsolete 52% dial value must never consume a radio window.
  assert.equal((await ui.sent(4)).at(-1)[18], 77);
  await ui.ack();
  assert.equal(await ui.page.locator("#l-dim").inputValue(), "77");
  await ui.send(multiple);
  assert.equal((await ui.sent(5)).at(-1)[14], 65);
  await ui.page.evaluate(() => lumaEvent({ type: "closed", channel: "panel" }));
  await ui.ack();
  await ui.sent(5);
  await ui.click("devices");
  await ui.click("disconnect");
  await ui.open();
  await ui.sent(5);
});

test("expired fields before a manual edit cannot cancel a later handheld off", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.hold();
  await ui.send(multiple);
  await ui.sent(3);
  await ui.click("lights");
  await ui.page.evaluate(() => {
    const now = Date.now();
    Date.now = () => now + 8100;
  });
  await ui.click("direct-on");
  await ui.send(off);
  await ui.ack();
  await ui.sent(4);
  await ui.ack();
  assert.deepEqual(
    (await ui.packets()).slice(2).map((p) => p[14]),
    [65, 65, 66],
  );
  await ui.ack();
});

test("only the latest pending value per changed field is broadcast and power-off drops the rest", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.hold();
  await ui.send(multiple);
  await ui.send(dim);
  await ui.ack();
  assert.deepEqual((await ui.sent(4)).at(-1).slice(14), [70, 0, 1, 50, 0, 0]);
  await ui.send(off);
  await ui.ack();
  assert.deepEqual((await ui.sent(5)).at(-1).slice(14), [66, 0, 1, 1, 0, 0]);
  await ui.ack();
  await ui.sent(5);
});

test("a second trial uses a different level, saves the observed setting and never auto-pairs on reopen", async (t) => {
  const ui = await client(t);
  await ui.open();
  await ui.click("direct-pair");
  await ui.click("direct-test");
  await ui.click("direct-test");
  await ui.click("direct-save");
  assert.deepEqual(
    (await ui.sent(3)).map((p) => p[18]),
    [1, 5, 10],
  );
  assert.equal(await ui.page.locator("#l-dim").inputValue(), "10");
  await ui.click("devices");
  await ui.click("disconnect");
  await ui.open();
  await ui.sent(3);
});

test("power-on pairing, relay and lamp controls fit narrow phones, tablets and landscape windows", async (t) => {
  const failures = [];
  for (const relay of [false, true]) {
    for (const locale of ["en-US", "zh-CN"]) {
      const ui = await client(t, relay, locale);
      async function audit(key) {
        for (const [w, h] of [
          [320, 568],
          [390, 844],
          [440, 956],
          [507, 1112],
          [768, 1024],
          [834, 1210],
          [1032, 1376],
        ]) {
          for (const [width, height] of [
            [w, h],
            [h, w],
          ]) {
            await ui.page.setViewportSize({ width, height });
            const issues = await ui.page.evaluate(() => {
              const main = document.querySelector("main");
              const out = [];
              if (main.scrollWidth > main.clientWidth + 1) out.push("overflow");
              const buttons = [
                ...main.querySelectorAll("button,input,select,summary"),
              ].filter((el) => {
                // A collapsed disclosure can leave a layout box for its hidden input.
                const closed = el.closest("details:not([open])");
                return (
                  el.offsetHeight &&
                  (!closed || el === closed.querySelector("summary"))
                );
              });
              for (const el of buttons) {
                const box = el.getBoundingClientRect();
                const name = el.id || el.dataset.action || el.tagName;
                if (
                  box.left < -1 ||
                  box.right > innerWidth + 1 ||
                  box.height < 43.9
                )
                  out.push(name);
                if (
                  el.tagName === "BUTTON" &&
                  el.scrollWidth > el.clientWidth + 1
                )
                  out.push(name + " clipped");
              }
              main.scrollTop = main.scrollHeight;
              if (
                buttons.at(-1).getBoundingClientRect().bottom >
                main.getBoundingClientRect().bottom + 1
              )
                out.push("bottom");
              main.scrollTop = 0;
              return out;
            });
            if (issues.length)
              failures.push({ relay, locale, key, width, height, issues });
          }
        }
      }
      await ui.control("direct").waitFor();
      await audit("home");
      await ui.click(relay ? "direct-computer" : "direct");
      if (relay) {
        await audit("computer");
        await ui.click("choose-0");
      }
      await ui.click("direct-pair");
      await ui.click("direct-test");
      await audit("trial");
      await ui.page.locator("#lamp-options > summary").click();
      await audit("lamp group");
      await ui.click("direct-save");
      await audit("adjust");
      await ui.follow();
      await audit("handheld");
    }
  }
  assert.deepEqual(failures, []);
});

function panelEvent(
  seq,
  { group = 10, model = 2, dim = 38, cct = 46, on = 1, changed = 2 } = {},
) {
  const body = [
    0xf0,
    0xbe,
    8,
    1,
    model,
    seq & 255,
    group,
    on,
    dim,
    cct,
    changed,
  ];
  let crc = 0;
  for (const b of body) {
    crc ^= b;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0x8c : 0);
  }
  return Buffer.from([...body, crc])
    .toString("hex")
    .toUpperCase();
}

for (const relay of [false, true]) {
  const route = relay ? "Relay" : "Local";
  test(
    route +
      " · an earlier power notification cannot switch a lamp back on after off",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.follow();
      const on = panelEvent(255, { changed: 1 });
      await ui.send(on);
      await ui.send(panelEvent(0, { on: 0, changed: 1 }));
      await ui.send(on);
      assert.deepEqual(
        (await ui.packets()).slice(2).map((p) => p[14]),
        [65, 66],
      );
    },
  );

  test(
    route +
      " · keep input history while pausing or changing the selected group",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.follow();
      await ui.send(dim);
      await ui.click("follow");
      await ui.click("follow");
      await ui.send(dim);
      await choose(ui.page, "panel-group", "11");
      await ui.send(off);
      await choose(ui.page, "panel-group", "10");
      await ui.click("follow");
      await ui.send(off);
      await ui.send(panelEvent(4, { dim: 19 }));
      assert.deepEqual(
        (await ui.packets()).slice(2).map((p) => [p[14], p[18]]),
        [
          [67, 52],
          [67, 19],
        ],
      );
    },
  );

  test(
    route +
      " · a new off after a sustained dial sweep has its own delivery deadline",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.follow();
      await ui.hold();
      const packets = Array.from({ length: 25 }, (_, i) =>
        panelEvent(i, { dim: 1 + i }),
      );
      packets.push(panelEvent(25, { on: 0, changed: 1 }));
      await ui.page.evaluate(async (frames) => {
        // Let each individual publication return inside its deadline while
        // the full dial gesture lasts longer than any single command.
        const start = Date.now();
        let offset = 0;
        Date.now = () => start + offset;
        for (const hex of frames) {
          lumaEvent({ channel: "panel", type: "data", hex });
          offset += 350;
          if (offset > 350) respond();
          await new Promise((resume) => queueMicrotask(resume));
        }
      }, packets);
      const rows = (await ui.packets()).slice(2);
      assert.equal(rows.at(-1)[14], 66);
      assert.equal(rows.filter((p) => p[14] === 66).length, 1);
      await ui.ack();
      assert.match(await ui.control("follow").innerText(), /停止联动/);
    },
  );
}

test("changing the lamp during a pending trial leaves the new group ready for pairing", async (t) => {
  const ui = await client(t);
  await ui.open();
  await ui.hold();
  await ui.click("direct-pair");
  await ui.sent(1);
  await ui.page.locator("#lamp-options > summary").click();
  await ui.page.locator("#lamp-group").fill("2");
  await ui.page.locator("#lamp-group").press("Tab");
  await ui.ack();
  assert.equal(await ui.control("direct-save").count(), 0);
  assert.equal(await ui.control("direct-test").count(), 0);
  assert.equal(await ui.control("direct-pair").isEnabled(), true);
  await ui.click("direct-pair");
  assert.equal((await ui.sent(2)).at(-1)[18], 2);
  await ui.ack();
});

for (const relay of [false, true]) {
  test(
    (relay ? "Relay" : "Local") +
      " · ignore native events already posted by an old connection",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.follow();
      await ui.click("panel-close");
      await ui.click("panel-scan");
      await ui.click("pick-0");
      await ui.click("follow");
      const [old, current] = await ui.page.evaluate(() =>
        requests
          .filter((m) => m.channel === "panel" && m.op === "scan")
          .map((m) => m.connection),
      );
      await ui.page.evaluate(
        ({ old, current, multiple, off }) => {
          lumaEvent({
            channel: "panel",
            connection: old,
            type: "data",
            hex: multiple,
          });
          lumaEvent({ channel: "panel", connection: old, type: "closed" });
          lumaEvent({
            channel: "panel",
            connection: current,
            type: "data",
            hex: off,
          });
        },
        { old, current, multiple, off },
      );
      assert.deepEqual(
        (await ui.packets()).slice(2).map((p) => p[14]),
        [66],
      );
      assert.notEqual(old, current);
    },
  );

  test(
    (relay ? "Relay" : "Local") +
      " · a fresh dim cannot extend a stale temperature command",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.follow();
      await ui.hold();
      await ui.send(multiple);
      await ui.page.evaluate((hex) => {
        const now = Date.now();
        Date.now = () => now + 8100;
        lumaEvent({ channel: "panel", type: "data", hex });
        respond();
      }, dim);
      const sent = await ui.sent(4);
      assert.deepEqual(
        sent.slice(2).map((p) => [p[14], p[18]]),
        [
          [65, 0],
          [67, 52],
        ],
      );
      await ui.ack();
    },
  );
}

test("input preview distinguishes controller reports, a different group and a selected event", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.click("handheld");
  await ui.click("panel-scan");
  await ui.click("pick-0");
  const value = () => ui.page.locator("#panel-value").innerText();
  const reports = await ui.page.evaluate(() => {
    const codec = new Wire.SerialBridgeV1("include");
    return [185, 186].map((cmd) =>
      Wire.hex(codec.encode(cmd, Array(12).fill(0))),
    );
  });
  for (const report of reports) {
    await ui.send(report);
    assert.match(await value(), /只收到主控回报/);
  }
  await ui.send(panelEvent(1, { group: 11 }));
  assert.match(await value(), /主控 B 组.*A 组/);
  await choose(ui.page, "panel-group", "11");
  const preview = panelEvent(2, { group: 11, dim: 61 });
  await ui.send(preview);
  assert.match(await value(), /主控 B 组.*61%/);
  await ui.click("follow");
  await ui.send(preview);
  await ui.send(panelEvent(3));
  await ui.sent(2);
  await ui.send(panelEvent(4, { group: 11, dim: 70 }));
  assert.deepEqual(
    (await ui.sent(3)).at(-1).slice(13),
    [1, 67, 0, 1, 0, 70, 0],
  );
});

test("returning to a saved lamp never repeats pairing or moves a binding across groups", async (t) => {
  const ui = await client(t, true);
  await ui.pair();
  await ui.follow();
  await ui.click("back");
  await ui.page.locator("#lamp-options > summary").click();
  await ui.page.locator("#lamp-group").fill("0");
  await ui.page.locator("#lamp-group").press("Tab");
  const saved = ui.page.locator("#saved-lamp");
  assert.equal(await saved.getAttribute("value"), "");
  await ui.click("direct-pair");
  await ui.click("direct-test");
  await ui.click("direct-save");
  await ui.click("devices");
  assert.equal(await saved.getAttribute("value"), "0");
  await choose(ui.page, "saved-lamp", "1");
  await ui.send(off);
  await ui.sent(4);
  await ui.click("adjust");
  await ui.click("direct-on");
  assert.deepEqual(
    (await ui.sent(5))
      .slice(2)
      .map((p) => [p[14], p[14] === 16 ? p[18] : p[13]]),
    [
      [16, 0],
      [67, 0],
      [65, 1],
    ],
  );
});

test("iOS foreground UUID output still follows locally and releases on hide", async (t) => {
  const ui = await client(t, false, "en-US", "ios", true);
  await ui.pair();
  await ui.follow();
  await ui.send(dim);
  const words = (await ui.sent(3)).at(-1);
  assert.equal(words[3], 0x0509);
  assert.equal(words[6] ^ (words[2] + 2), 0x43);
  assert.equal(await ui.page.evaluate(() => requests.some((r) => r.op === "follow")), false);
  await ui.page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await ui.send(off);
  assert.equal(await ui.page.evaluate(() => requests.at(-1).op), "close");
  await ui.sent(3);
});

test("iOS hands the route to the app and never sends buffered input twice", async (t) => {
  const ui = await client(t, true, "en-US", "", true);
  await ui.pair();
  await ui.follow();
  const binding = await ui.page.evaluate(() => requests.find((r) => r.op === "follow"));
  assert.equal(binding.route.direct, true);
  assert.equal(binding.route.panelGroup, 10);
  assert.equal(binding.route.output.group, 1);
  assert.equal(binding.route.output.id.length, 3);
  await ui.send(multiple);
  assert.equal((await ui.packets()).length, 2);
  await ui.page.reload();
  await ui.page.evaluate(async (binding) => {
    await lumaReady;
    lumaEvent({ ...binding, type: "resumed" });
  }, binding);
  await ui.click("handheld");
  await ui.send(dim);
  await ui.click("follow");
  assert.deepEqual(await ui.packets(), []);
  assert.deepEqual(await ui.page.evaluate(() => requests.map((r) => r.op)), ["resume", "stop"]);
});

test("iOS relay expiry rejects only its own request and keeps following", async (t) => {
  const ui = await client(t, true, "en-US", "", true);
  await ui.pair();
  await ui.follow();
  await ui.click("lights");
  await ui.hold();
  await ui.click("direct-on");
  await ui.sent(3);
  await ui.click("direct-off");
  const expire = await ui.page.evaluate(() => {
    const publication = requests.filter((r) => r.op === "write").at(-1).publication;
    lumaEvent({ type: "deliveryExpired", publication });
    return publication;
  });
  assert.ok(expire);
  await ui.sent(4);
  await ui.click("direct-on");
  await ui.page.evaluate((publication) => {
    lumaEvent({ type: "published", publication });
    lumaEvent({ type: "deliveryExpired", publication });
  }, expire);
  assert.equal((await ui.packets()).length, 4);
  await ui.page.evaluate(() => {
    const publication = requests.filter((r) => r.op === "write").at(-1).publication;
    lumaEvent({ type: "published", publication });
  });
  await ui.sent(5);
  assert.equal(await ui.page.evaluate(() => requests.some((r) => ["stop", "close"].includes(r.op))), false);
});

test("iOS handheld off supersedes unsent slider updates without a page replay", async (t) => {
  const ui = await client(t, true, "en-US", "", true);
  await ui.pair();
  await ui.follow();
  await ui.click("lights");
  await ui.hold();
  const range = ui.page.locator("#l-dim");
  await range.evaluate((el) => {
    for (const level of [40, 80]) {
      el.value = level;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await ui.sent(3);
  await ui.send(off);
  await range.dispatchEvent("change");
  await ui.ack();
  await ui.page.waitForTimeout(100);
  await ui.sent(3);
});

test("Android keeps a hidden session live and drops the binding on link loss", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden" });
    Object.defineProperty(document, "hidden", { value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await ui.send(dim);
  assert.equal((await ui.sent(3)).at(-1)[14], 67);
  assert.equal(await ui.page.evaluate(() => requests.at(-1).panelGeneration), 4);
  await ui.hold();
  await ui.send(multiple);
  await ui.sent(4);
  await ui.send(temp.slice(0, 12));
  await ui.page.evaluate(() =>
    lumaEvent({ channel: "panel", type: "reconnecting" }),
  );
  assert.match(await ui.page.locator("#panel").innerText(), /正在重新连接/);
  await ui.page.evaluate(() => lumaEvent({ channel: "light", type: "discarded" }));
  await ui.send(off);
  await ui.page.evaluate(() => lumaEvent({ channel: "panel", type: "ready", generation: 5 }));
  await ui.send(temp.slice(12));
  await ui.send(dim);
  assert.match(await ui.control("follow").innerText(), /开始联动/);
  assert.equal((await ui.packets()).length, 4);
  await ui.click("follow");
  await ui.send(off);
  assert.equal((await ui.sent(5)).at(-1)[14], 66);
  assert.equal(await ui.page.evaluate(() => requests.at(-1).panelGeneration), 5);
  await ui.page.evaluate(() => {
    for (const channel of ["panel", "light"]) lumaEvent({ channel, type: "closed" });
  });
  await ui.send(dim);
  await ui.ack();
  assert.equal((await ui.packets()).length, 5);
  await ui.control("panel-scan").waitFor();
});

for (const relay of [false, true]) {
  const route = relay ? "Apple relay" : "Android direct";
  test(
    route +
      " · slider previews precede release and a slow radio gets only the latest values",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.hold();
      const drag = (id, values, release = false) =>
        ui.page.locator("#l-" + id).evaluate(
          (el, { values, release }) => {
            for (const value of values) {
              el.value = value;
              el.dispatchEvent(new Event("input", { bubbles: true }));
            }
            if (release)
              el.dispatchEvent(new Event("change", { bubbles: true }));
          },
          { values, release },
        );
      await drag("dim", [1, 2, 3, 4, 5]);
      assert.equal((await ui.sent(3)).at(-1)[18], 1);
      await ui.ack();
      assert.equal((await ui.sent(4)).at(-1)[18], 5);
      await drag("dim", [8, 9, 10, 50, 100], true);
      await drag("cct", [27, 28, 37, 48, 65], true);
      await ui.ack();
      assert.equal((await ui.sent(5)).at(-1)[18], 100);
      await ui.ack();
      assert.deepEqual(
        (await ui.sent(6)).at(-1).slice(14),
        [70, 0, 1, 100, 0, 0],
      );
      await drag("dim", [5, 2, 1, 0], true);
      await ui.ack();
      assert.deepEqual(
        (await ui.sent(7)).at(-1).slice(14),
        [67, 0, 1, 0, 0, 0],
      );
      await ui.ack();
      await ui.sent(7);
      assert.equal(await ui.page.locator("#out-l-dim").textContent(), "0%");
    },
  );

  test(
    route +
      " · one burst retains the newest panel change per field, including zero",
    async (t) => {
      const ui = await client(t, relay);
      await ui.pair();
      await ui.follow();
      await ui.hold();
      const zero = panelEvent(5, { dim: 0 });
      await ui.send(
        [
          panelEvent(1, { dim: 100 }),
          panelEvent(2, { cct: 27, changed: 4 }),
          panelEvent(3, { dim: 5 }),
          panelEvent(4, { cct: 65, changed: 4 }),
          zero,
          zero,
        ].join(""),
      );
      assert.deepEqual(
        (await ui.sent(3)).at(-1).slice(14),
        [70, 0, 1, 100, 0, 0],
      );
      await ui.ack();
      assert.deepEqual(
        (await ui.sent(4)).at(-1).slice(14),
        [67, 0, 1, 0, 0, 0],
      );
      await ui.send(panelEvent(6, { dim: 0 }));
      await ui.ack();
      await ui.sent(4);
    },
  );
}

test("dragging temperature with the pointer down sends paced previews and commits the endpoint", async (t) => {
  const ui = await client(t, true);
  await ui.pair();
  const range = ui.page.locator("#l-cct");
  const { x, y, width, height } = await range.boundingBox();
  const move = (fraction) =>
    ui.page.mouse.move(x + fraction * width, y + height / 2);
  await move(0.1);
  await ui.page.mouse.down();
  await ui.sent(3);
  await move(0.6);
  await ui.sent(4);
  await move(0.999);
  await ui.page.mouse.up();
  const packets = (await ui.sent(5)).slice(2);
  assert.ok(packets.every((p) => p[14] === 70));
  assert.ok(packets[0][17] < packets[1][17]);
  assert.equal(packets[2][17], 100);
});

test("a release cannot replay a slider preview superseded by handheld power-off", async (t) => {
  const ui = await client(t);
  await ui.pair();
  await ui.follow();
  await ui.click("lights");
  await ui.hold();
  const range = ui.page.locator("#l-dim");
  await range.evaluate((el) => {
    for (const level of [40, 80]) {
      el.value = level;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await ui.send(off);
  await range.dispatchEvent("change");
  await ui.ack();
  assert.equal((await ui.sent(4)).at(-1)[14], 66);
  await ui.ack();
  await ui.sent(4);
});

test("previews respect 50 ms and a distinct release value bypasses the delay", async (t) => {
  const ui = await client(t);
  await ui.pair();
  const clock = ui.page.clock;
  const now = Date.now();
  await clock.install({ time: now });
  await clock.pauseAt(now + 1000);
  const edit = (value, event = "input") =>
    ui.page.locator("#l-dim").evaluate(
      (el, { value, event }) => {
        el.value = value;
        el.dispatchEvent(new Event(event, { bubbles: true }));
      },
      { value, event },
    );
  const levels = async () => (await ui.packets()).slice(2).map((p) => p[18]);
  await edit(1);
  await edit(10);
  await edit(20);
  await clock.runFor(49);
  assert.deepEqual(await levels(), [1]);
  await clock.runFor(1);
  assert.deepEqual(await levels(), [1, 20]);
  await edit(70);
  await edit(0, "change");
  await clock.runFor(100);
  assert.deepEqual(await levels(), [1, 20, 0]);
});
