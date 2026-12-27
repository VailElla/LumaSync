// SPDX-License-Identifier: Apache-2.0
// Exercise the shipped UI and WASM through the native radio boundary. No
// Bluetooth adapter is used, even when a local developer has a paired lamp.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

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

async function client(t, relay = false, locale = "zh-CN") {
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
  await page.addInitScript((relay) => {
    window.sent = [];
    window.requests = [];
    window.hold = false;
    window.respond = () => lumaEvent({ type: "published", channel: "light" });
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
      if (op === "select") emit({ type: "ready" });
      if (op === "write" || op === "advertise") {
        if (channel !== "light" || op !== (relay ? "write" : "advertise"))
          throw Error("Output crossed to handheld or wrong transport");
        window.sent.push(Wire.parse(hex));
        if (!window.hold) emit({ type: "published" });
      }
    };
    if (relay)
      window.webkit = { messageHandlers: { lighting: { postMessage: mock } } };
    else window.AndroidBridge = { postMessage: (s) => mock(JSON.parse(s)) };
  }, relay);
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
    await click("direct");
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
  await ui.page.locator("#panel-group").selectOption("11");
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
  assert.equal((await ui.sent(4)).at(-1)[18], 52);
  await ui.ack();
  assert.equal((await ui.sent(5)).at(-1)[18], 77);
  await ui.ack();
  assert.equal(await ui.page.locator("#l-dim").inputValue(), "77");
  await ui.send(multiple);
  assert.equal((await ui.sent(6)).at(-1)[14], 65);
  await ui.page.evaluate(() => lumaEvent({ type: "closed", channel: "panel" }));
  await ui.ack();
  await ui.sent(6);
  await ui.click("devices");
  await ui.click("disconnect");
  await ui.open();
  await ui.sent(6);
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
      await ui.click("direct");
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
