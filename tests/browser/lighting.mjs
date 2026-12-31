// SPDX-License-Identifier: Apache-2.0
// Run the actual packaged HTML, WebAssembly and event handlers. Only the native
// radio is replaced, so the fixture cannot send a command to nearby hardware.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright-core");
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => browser?.close());

const first = "F0BE080102010A01282B048B";
const second = "F0BE080102020A01342A023A";
const off = "F0BE080102030A000541016C";

async function studio(t, { choose = true } = {}) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: "zh-CN",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    window.writes = [];
    window.AndroidBridge = {
      postMessage(text) {
        const { op, channel, hex, generation, panelGeneration } = JSON.parse(text);
        const emit = (data) =>
          queueMicrotask(() => lumaEvent({ ...data, channel }));
        if (op === "scan")
          emit({
            type: "found",
            id: 0,
            name: channel === "light" ? "Desk" : "Panel",
          });
        if (op === "select")
          emit({ type: "ready", detected: channel === "light", generation: channel === "light" ? 5 : 3 });
        if (op === "write") writes.push({ channel, hex, generation, panelGeneration });
      },
    };
  });
  await page.goto(new URL("../../App/web/index.html", import.meta.url).href);
  const control = (id) => page.locator('[data-action="' + id + '"]').first();
  const click = (id) => control(id).click();
  const emit = (channel, hex) =>
    page.evaluate(
      ({ channel, hex }) => lumaEvent({ type: "data", channel, hex }),
      { channel, hex },
    );
  const status = async () =>
    emit(
      "light",
      await page.evaluate(() => {
        const codec = new Wire.SerialBridgeV1("include");
        return Wire.hex(
          codec.encode(185, [2, 7, 64, 0, 0, 0, 0, 0, 0, 10, 0, 1]),
        );
      }),
    );
  const writes = () =>
    page.evaluate(() =>
      window.writes.map((write) => {
        if (write.channel !== "light") throw Error("Unexpected panel write");
        return Wire.parse(write.hex);
      }),
    );
  const query = async () => {
    await click("query");
    assert.deepEqual((await writes())[0], [240, 182, 1, 0, 216]);
    await status();
    await control("adjust").waitFor();
  };
  const handheld = async () => {
    await click("handheld");
    await click("panel-scan");
    await click("pick-0");
    await control("follow").waitFor();
  };
  await click("discover");
  if (choose) {
    await click("choose-0");
    await control("query").waitFor();
  }
  return { page, click, control, emit, writes, status, query, handheld };
}

test("unsolicited telemetry cannot open controls before an explicit status query", async (t) => {
  const ui = await studio(t);
  await ui.status();
  assert.equal(await ui.control("adjust").count(), 0);
  assert.deepEqual(await ui.writes(), []);
  await ui.query();
  await ui.click("adjust");
  assert.equal(await ui.control("light").count(), 1);
});

test("the first output change survives navigation, manual send and dial forwarding", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.page.locator("#panel details summary").first().click();
  const gid = ui.page.locator("#l-gid");
  assert.equal(await gid.inputValue(), "10");
  await gid.fill("11");
  await ui.click("devices");
  await ui.click("adjust");
  assert.equal(await gid.inputValue(), "11");
  await ui.click("light");
  assert.deepEqual((await ui.writes())[1].slice(3, 5), [64, 11]);
  await ui.emit("light", "F0B1");
  await ui.handheld();
  await ui.click("follow");
  await ui.emit("panel", first);
  assert.deepEqual((await ui.writes())[2].slice(3, 5), [64, 11]);
});

test("starting a link discards a partial event received before confirmation", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.emit("panel", first.slice(0, 12));
  await ui.click("follow");
  await ui.emit("panel", first.slice(12));
  assert.equal((await ui.writes()).length, 1);
  await ui.emit("panel", second);
  assert.equal((await ui.writes())[1][6], 52);
});

test("dial changes during a pending manual command coalesce and leave following on", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.click("follow");
  await ui.click("back");
  await ui.click("adjust");
  await ui.click("light");
  await ui.emit("panel", first);
  await ui.emit("panel", second);
  assert.equal((await ui.writes()).length, 2);
  await ui.emit("light", "F0B1");
  await ui.page.waitForFunction(() => writes.length === 3);
  assert.equal((await ui.writes())[2][6], 52);
  await ui.emit("light", "F0B1");
  await ui.emit("panel", off);
  assert.equal((await ui.writes())[3][5], 0);
});

async function editWhileFollowing(t) {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.click("follow");
  await ui.click("back");
  await ui.click("adjust");
  await ui.emit("panel", first);
  await ui.emit("panel", second);
  assert.equal((await ui.writes())[1][6], 40);
  const slider = ui.page.locator("#l-dim");
  await slider.fill("77");
  return { ...ui, slider };
}

test("applying 77% after a 40% write and a queued 52% dial change sends 77% next", async (t) => {
  const ui = await editWhileFollowing(t);
  await ui.click("light");
  assert.equal((await ui.writes()).length, 2);
  await ui.emit("light", "F0B1");
  assert.equal(await ui.slider.inputValue(), "77");
  assert.deepEqual((await ui.writes()).slice(1).map((w) => w[6]), [40, 77]);
  await ui.emit("light", "F0B1");
  await ui.click("devices");
  await ui.click("adjust");
  assert.equal(await ui.slider.inputValue(), "77");
  await ui.emit("panel", off);
  assert.equal((await ui.writes())[3][5], 0);
});

test("a dial turn after the manual click follows the queued manual write", async (t) => {
  const ui = await editWhileFollowing(t);
  await ui.click("light");
  await ui.emit("panel", off);
  await ui.emit("light", "F0B1");
  assert.equal((await ui.writes())[2][6], 77);
  assert.equal(await ui.slider.inputValue(), "77");
  await ui.emit("light", "F0B1");
  const writes = await ui.writes();
  assert.equal(writes.length, 4);
  assert.equal(writes[3][5], 0);
  await ui.emit("light", "F0B1");
  assert.equal(await ui.slider.inputValue(), "5");
  assert.equal(await ui.page.locator("#l-on").isChecked(), false);
});

test("older panel replies cannot replace a newer live slider target", async (t) => {
  const ui = await editWhileFollowing(t);
  await ui.emit("light", "F0B1");
  assert.equal((await ui.writes())[2][6], 77);
  assert.equal(await ui.slider.inputValue(), "77");
  await ui.emit("light", "F0B1");
  assert.equal(await ui.slider.inputValue(), "77");
  assert.equal((await ui.writes()).length, 3);
  await ui.click("light");
  assert.equal((await ui.writes())[3][6], 77);
});

test("disconnect during a dial write cancels a waiting manual command", async (t) => {
  const ui = await editWhileFollowing(t);
  await ui.click("light");
  await ui.page.evaluate(() => lumaEvent({ channel: "light", type: "closed" }));
  await ui.emit("light", "F0B1");
  assert.equal((await ui.writes()).length, 2);
  assert.equal(await ui.slider.inputValue(), "77");
  assert.equal(await ui.control("light").count(), 0);
});


test("disconnect drops a dial change queued while another command waits", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.click("follow");
  await ui.click("back");
  await ui.click("adjust");
  await ui.click("light");
  await ui.emit("panel", first);
  await ui.page.evaluate(() => lumaEvent({ channel: "panel", type: "closed" }));
  await ui.emit("light", "F0B1");
  assert.equal((await ui.writes()).length, 2);
});

test("changing the displayed group to zero invalidates an automatic binding to group A", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.click("follow");
  await ui.click("back");
  await ui.click("adjust");
  await ui.page.locator("#panel details summary").first().click();
  const gid = ui.page.locator("#l-gid");
  assert.equal(await gid.inputValue(), "10");
  await gid.fill("0");
  await gid.press("Tab");
  await ui.emit("panel", first);
  assert.equal((await ui.writes()).length, 1);
  await ui.click("light");
  assert.equal((await ui.writes())[1][4], 0);
});

test("a status fragment from before a query cannot complete the handshake", async (t) => {
  const ui = await studio(t);
  const hex = await ui.page.evaluate(() =>
    Wire.hex(
      new Wire.SerialBridgeV1("include").encode(
        185,
        [2, 7, 64, 0, 0, 0, 0, 0, 0, 10, 0, 1],
      ),
    ).replaceAll(" ", ""),
  );
  await ui.emit("light", hex.slice(0, 12));
  await ui.click("query");
  await ui.emit("light", hex.slice(12));
  assert.equal(await ui.control("adjust").count(), 0);
  await ui.status();
  await ui.control("adjust").waitFor();
});

test("repeating a complete event from before linking never triggers a write", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.emit("panel", first);
  await ui.click("follow");
  await ui.emit("panel", first);
  assert.equal((await ui.writes()).length, 1);
  await ui.emit("panel", second);
  assert.equal((await ui.writes())[1][6], 52);
});

test("phone, tablet and split-view layouts keep controls reachable in both orientations", async () => {
  const failures = [];
  const dims = [
    [320, 568],
    [375, 667],
    [375, 812],
    [390, 844],
    [393, 852],
    [402, 874],
    [414, 896],
    [430, 932],
    [440, 956],
    [744, 1133],
    [768, 1024],
    [810, 1080],
    [820, 1180],
    [834, 1194],
    [834, 1210],
    [1024, 1366],
    [1032, 1376],
    [507, 1112],
    [360, 780],
    [412, 915],
  ];

  for (const lang of ["zh-CN", "en-US"]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: lang,
      hasTouch: true,
      isMobile: true,
    });
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => failures.push([lang, e.message]));
    await page.goto(new URL("../../App/web/index.html", import.meta.url).href);
    await page.locator("[data-action=discover]").waitFor();
    for (const [w, h] of dims) {
      for (const [width, height] of [
        [w, h],
        [h, w],
      ]) {
        await page.setViewportSize({ width, height });
        const run = await page.evaluate(
          async ({ width, height }) => {
            const main = document.querySelector("main");
            const nav = document.querySelector("nav");
            const click = (id) =>
              document.querySelector('[data-action="' + id + '"]').click();
            const reports = {};
            const visible = (q) =>
              [...document.querySelectorAll(q)].filter(
                (el) => el.offsetHeight > 0 && el.getClientRects().length,
              );
            const test = (key) => {
              const issues = [];
              const a = main.getBoundingClientRect(),
                b = nav.getBoundingClientRect();
              if (
                Math.abs(innerWidth - width) > 2 ||
                Math.abs(innerHeight - height) > 2
              )
                issues.push("bad viewport " + innerWidth + "x" + innerHeight);
              if (
                main.scrollWidth > main.clientWidth + 1 ||
                document.body.scrollWidth > innerWidth + 1
              )
                issues.push("overflow");
              if (
                b.right > innerWidth + 1 ||
                b.bottom > innerHeight + 1 ||
                b.left < -1 ||
                b.top < -1 ||
                (b.top < a.bottom - 1 && b.right > a.left + 1)
              )
                issues.push("nav overlap");
              for (const el of visible(
                "button,summary,select,input,label,h1,h2,p,small",
              )) {
                const r = el.getBoundingClientRect();
                const id =
                  el.id ||
                  el.dataset.action ||
                  el.innerText?.slice(0, 16) ||
                  el.tagName;
                if (r.left < -1 || r.right > width + 1)
                  issues.push("edge " + id + " " + r.left + "-" + r.right);
                if (
                  el.matches(
                    "button,summary,select,input[type=range],input[type=text],input[type=number],label:has(input[type=checkbox])",
                  ) &&
                  r.height < 43.9
                )
                  issues.push("short " + id + " " + r.height);
                if (
                  el.matches("button,summary,label,h1,h2,p,small") &&
                  el.scrollWidth > el.clientWidth + 2 &&
                  el.clientWidth
                )
                  issues.push("clipped " + id);
              }
              if (key === "home" && width < 540 && height >= 640) {
                const last = document
                  .querySelector("[data-action=handheld]")
                  .getBoundingClientRect();
                if (last.bottom > a.bottom + 1)
                  issues.push("handheld off initial viewport");
              }
              main.scrollTop = main.scrollHeight;
              const last = visible(
                "main button,main details summary,main input",
              ).at(-1);
              if (last && last.getBoundingClientRect().bottom > a.bottom + 1)
                issues.push("cannot reach final control");
              main.scrollTop = 0;
              reports[key] = issues;
            };
            click("devices");
            test("home");
            click("setup");
            test("setup");
            document.getElementById("manual").open = true;
            test("manual");
            if (width <= 440) {
              const scope = document.getElementById("scope").getBoundingClientRect();
              const kind = document.getElementById("kind").getBoundingClientRect();
              if (scope.top < kind.bottom || scope.width < width - 90)
                reports.manual.push("narrow checksum picker");
            }
            click("back");
            click("handheld");
            test("panel");
            click("back");
            click("lights");
            if (document.querySelector("[data-action=enable]")) click("enable");
            test("lights");
            for (const e of document.querySelectorAll("main details"))
              e.open = true;
            test("lights-advanced");
            click("timeline");
            if (!document.querySelector(".timeline")) click("save-step");
            test("sequence");
            click("scenes");
            test("scenes");
            click("settings");
            test("settings");
            click("devices");
            return reports;
          },
          { width, height },
        );
        for (const [key, errors] of Object.entries(run))
          if (errors.length) failures.push([lang, width, height, key, errors]);
      }
    }
    await page.close();
  }
  assert.deepEqual(failures, []);
});

test("Android output recovery clears the pending ACK and requires a fresh status", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.handheld();
  await ui.click("follow");
  await ui.emit("panel", first);
  await ui.emit("panel", second);
  assert.deepEqual(
    await ui.page.evaluate(() => writes.map((w) => [w.generation, w.panelGeneration ?? null])),
    [[5, null], [5, 3]],
  );
  await ui.emit("light", "F0");
  await ui.page.evaluate(() => lumaEvent({ channel: "light", type: "reconnecting" }));
  await ui.click("back");
  assert.match(await ui.page.locator("#panel").innerText(), /正在重新连接/);
  await ui.page.evaluate(() =>
    lumaEvent({ channel: "light", type: "ready", detected: true, generation: 6 }),
  );
  await ui.emit("light", "B1");
  await ui.emit("panel", off);
  assert.equal((await ui.writes()).length, 2);
  assert.equal(await ui.control("adjust").count(), 0);
  await ui.click("query");
  await ui.status();
  await ui.control("adjust").waitFor();
  await ui.click("handheld");
  assert.match(await ui.control("follow").innerText(), /开始联动/);
  assert.equal((await ui.writes()).length, 3);
  assert.equal(await ui.page.evaluate(() => writes.at(-1).generation), 6);
});

test("874×402 landscape keeps navigation inside the safe area after rotation", async (t) => {
  const page = await browser.newPage({
    viewport: { width: 402, height: 874 },
    isMobile: true,
    hasTouch: true,
    locale: "en-US",
  });
  t.after(() => page.close());
  const session = await page.context().newCDPSession(page);
  const insets = (left, right, bottom) =>
    session.send("Emulation.setSafeAreaInsetsOverride", {
      insets: { left, right, bottom, top: 0 },
    });
  await page.goto(new URL("../../App/web/index.html", import.meta.url).href);
  await page.locator("nav button").first().waitFor();
  await page.setViewportSize({ width: 874, height: 402 });
  for (const left of [0, 62, 0, 62]) {
    await insets(left, 62, 21);
    const boxes = await page.evaluate(() => {
      const rect = (el) => el.getBoundingClientRect().toJSON();
      return {
        main: rect(document.querySelector("main")),
        nav: rect(document.querySelector("nav")),
        buttons: Array.from(document.querySelectorAll("nav button"), rect),
      };
    });
    const { main, nav, buttons } = boxes;
    assert.equal(buttons.length, 5);
    assert.ok(nav.left >= left && nav.right <= main.left);
    assert.ok(nav.top >= 0 && nav.bottom <= 402 - 21);
    assert.ok(main.width > 0 && main.right <= 874);
    for (const button of buttons) {
      assert.ok(button.left >= left && button.right <= main.left);
      assert.ok(button.height >= 44 && button.bottom <= 402 - 21);
    }
  }
});

test("Settings offers feedback and Star links without replacing the studio", async (t) => {
  const repo = "https://github.com/VailElla/LumaSync";
  for (const native of [false, true]) {
    const page = await browser.newPage({ locale: native ? "zh-CN" : "en-US" });
    t.after(() => page.close());
    if (native) {
      await page.addInitScript(() => {
        window.AndroidBridge = { postMessage() {} };
      });
    }
    await page.goto(new URL("../../App/web/index.html", import.meta.url).href);
    await page.locator("nav [data-action=settings]").click();
    for (const [url, name] of [
      [repo + "/issues/new", native ? /反馈问题或提建议/ : /Report a problem or suggest an idea/],
      [repo, /Star/],
    ]) {
      const link = page.getByRole("link", { name });
      assert.ok(await link.isVisible());
      assert.equal(await link.getAttribute("href"), url);
      assert.equal(await link.getAttribute("target"), native ? null : "_blank");
      assert.match(await link.getAttribute("rel"), /\bnoreferrer\b/);
    }
  }
});

test("a controller drag sends before release, coalesces while awaiting ACK and keeps zero", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.page.locator("#l-on").check();
  await ui.page.evaluate(() => {
    window.preview = (id, value, final = false) => {
      const el = document.getElementById("l-" + id);
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (final) el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    preview("dim", 1);
    preview("dim", 9);
    preview("dim", 100);
  });
  assert.deepEqual((await ui.writes())[1].slice(3, 8), [64, 10, 1, 1, 46]);
  assert.equal((await ui.writes()).length, 2);
  await ui.emit("light", "F0B1");
  await ui.page.waitForFunction(() => writes.length === 3);
  assert.equal((await ui.writes())[2][6], 100);
  await ui.page.evaluate(() => {
    preview("dim", 0, true);
    preview("cct", 27);
    preview("cct", 65, true);
  });
  await ui.emit("light", "F0B1");
  assert.deepEqual((await ui.writes())[3].slice(3, 8), [64, 10, 1, 0, 65]);
  await ui.emit("light", "F0B1");
  assert.equal((await ui.writes()).length, 4);
  assert.equal(await ui.page.locator("#l-dim").inputValue(), "0");
});

test("loading another output's scene discards the previous slider queue", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.click("scenes");
  await ui.page.locator("#scene").fill("Group A");
  await ui.click("save");
  await ui.page.locator("#confirm").click();
  await ui.click("lights");
  await ui.page.locator("#panel details summary").first().click();
  await ui.page.locator("#l-gid").fill("11");
  const slider = ui.page.locator("#l-dim");
  await slider.fill("60");
  await slider.fill("90");
  assert.equal((await ui.writes())[1][4], 11);
  await ui.click("scenes");
  await ui.click("load-0");
  assert.equal(await ui.page.locator("#l-gid").inputValue(), "10");
  await ui.emit("light", "F0B1");
  assert.equal((await ui.writes()).length, 2);
});

test("offline art resolves in wide and compact layouts under both appearances", async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(new URL("../../App/web/index.html", import.meta.url).href);
  await page.locator(".fixture").waitFor();
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction(
      (scheme) => document.documentElement.dataset.scheme === scheme, colorScheme,
    );
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const style = await page.evaluate(async () => {
        const brand = document.querySelector(".brand img");
        const fixture = getComputedStyle(document.querySelector(".fixture"));
        const lights = new Image();
        lights.src = fixture.backgroundImage.match(/^url\("(.+)"\)$/)[1];
        await Promise.all([brand.decode(), lights.decode()]);
        return {
          scheme: getComputedStyle(document.documentElement).colorScheme,
          favicon: document.querySelector('link[rel="icon"]').href === brand.src,
          illustration: lights.naturalWidth > lights.naturalHeight,
          overflow: document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth,
        };
      });
      assert.deepEqual(style, { scheme: colorScheme, favicon: true, illustration: true, overflow: false });
    }
  }
});

test("a reply unlocks controls rebuilt while applying, without losing the new edit", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.click("light");
  const apply = ui.control("light");
  assert.ok(await apply.isDisabled());
  await ui.click("scenes");
  await ui.click("lights");
  assert.ok(await apply.isDisabled());
  await ui.page.locator("#panel details summary").first().click();
  const gid = ui.page.locator("#l-gid");
  await gid.fill("12");
  await ui.emit("light", "F0B1");
  assert.ok(await apply.isEnabled());
  assert.ok(await ui.page.locator("#feedback").isHidden());
  assert.ok(await gid.isVisible());
  assert.equal(await gid.inputValue(), "12");
  await ui.click("light");
  assert.equal((await ui.writes()).at(-1)[4], 12);
  await ui.emit("light", "F0B1");
});

test("changing the output cancels an apply waiting for a preview, even after returning to the same group", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  const slider = ui.page.locator("#l-dim");
  await slider.fill("31");
  await ui.click("light");
  assert.equal((await ui.writes()).length, 2);
  await ui.page.locator("#panel details summary").first().click();
  const gid = ui.page.locator("#l-gid");
  for (const group of ["11", "10"]) {
    await gid.fill(group);
    await gid.press("Tab");
  }
  await slider.fill("68");
  await ui.emit("light", "F0B1");
  await ui.page.waitForFunction(() => writes.length === 3);
  assert.deepEqual((await ui.writes())[2].slice(3, 7), [64, 10, 0, 68]);
  await ui.emit("light", "F0B1");
  assert.ok(await ui.control("light").isEnabled());
});

test("an invalid output cannot be used to start a handheld binding", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.page.locator("#panel details summary").first().click();
  const gid = ui.page.locator("#l-gid");
  await gid.fill("256");
  await ui.click("handheld");
  assert.ok(await gid.isVisible());
  assert.match(await ui.page.locator("#toast").textContent(), /检查/);
  await gid.fill("12");
  await ui.handheld();
  await ui.click("follow");
  await ui.emit("panel", first);
  assert.deepEqual((await ui.writes())[1].slice(3, 5), [64, 12]);
  await ui.emit("light", "F0B1");
});

test("a late status query unlocks the already open editor and applies the detected scale", async (t) => {
  const ui = await studio(t);
  await ui.click("settings");
  await ui.page.locator("#s-continuous").check();
  await ui.click("devices");
  await ui.click("query");
  await ui.click("lights");
  assert.equal(await ui.control("light").count(), 0);
  await ui.page.locator("#l-dim").fill("47");
  assert.equal((await ui.writes()).length, 1);
  await ui.status();
  assert.ok(await ui.control("light").isVisible());
  assert.equal(await ui.page.locator("#l-dim").getAttribute("max"), "100");
  assert.equal(await ui.page.locator("#out-l-cct").textContent(), "4600 K");
  assert.equal(await ui.page.locator("#l-gid").inputValue(), "10");
  await ui.click("light");
  assert.deepEqual((await ui.writes())[1].slice(3, 9), [64, 10, 0, 47, 46, 1]);
  await ui.emit("light", "F0B1");
});

test("a delayed status reply cannot silently replace an unfinished address with group A", async (t) => {
  const ui = await studio(t);
  await ui.click("query");
  await ui.click("lights");
  await ui.click("enable");
  await ui.page.locator("#panel details summary").first().click();
  const group = ui.page.locator("#l-gid");
  await group.fill("256");
  await ui.status();
  await ui.control("light").waitFor();
  assert.equal(await group.inputValue(), "256");
  assert.ok(await group.evaluate((el) => el === document.activeElement));
  await ui.page.locator("#l-dim").fill("55");
  await ui.click("light");
  assert.equal((await ui.writes()).length, 1);
  await group.fill("12");
  await ui.click("light");
  assert.deepEqual((await ui.writes()).at(-1).slice(3, 5), [64, 12]);
  await ui.emit("light", "F0B1");
});

test("a group typed just before a status reply is committed when the user leaves the field", async (t) => {
  const ui = await studio(t);
  await ui.click("query");
  await ui.click("lights");
  await ui.click("enable");
  await ui.page.locator("#panel details summary").first().click();
  const group = ui.page.locator("#l-gid");
  await group.fill("13");
  await ui.status();
  await ui.control("light").waitFor();
  assert.equal(await group.inputValue(), "13");
  await group.press("Tab");
  await ui.page.locator("#l-dim").fill("59");
  await ui.page.waitForFunction(() => writes.length === 2);
  assert.deepEqual((await ui.writes())[1].slice(3, 7), [64, 13, 0, 59]);
  await ui.emit("light", "F0B1");
});

test("a controller receipt updates a new sequence step only until editing begins", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.handheld();
  await ui.click("follow");
  await ui.click("timeline");
  const dim = ui.page.locator("#out-st-dim");
  await ui.emit("panel", first);
  assert.equal(await dim.textContent(), "0%");
  await ui.emit("light", "F0B1");
  assert.equal(await dim.textContent(), "40%");
  assert.equal(await ui.page.locator("#out-st-cct").textContent(), "4300 K");
  await ui.page.locator("#st-seconds").fill("2.5");
  await ui.emit("panel", off);
  await ui.emit("light", "F0B1");
  assert.equal(await dim.textContent(), "40%");
  await ui.click("save-step");
  const { light, steps: [step] } = await ui.page.evaluate(() =>
    JSON.parse(localStorage.getItem("lumasync.studio.v1")));
  assert.deepEqual([step.on, step.dim, step.cct, step.ms], [true, 40, 43, 2500]);
  assert.deepEqual([light.on, light.dim, light.cct], [false, 5, 65]);
  assert.equal((await ui.writes()).length, 3);
});

test("invalid output fields block both previews and manual sends to the old group", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("adjust");
  await ui.page.locator("#panel details summary").first().click();
  const gid = ui.page.locator("#l-gid");
  for (const value of ["", "-1", "256", "2.5"]) {
    await gid.fill(value);
    await ui.page.locator("#l-dim").fill("33");
    await ui.click("light");
    assert.equal((await ui.writes()).length, 1);
    assert.match(await ui.page.locator("#toast").textContent(), /检查/);
  }
  await gid.fill("0");
  await ui.page.locator("#l-dim").fill("35");
  await ui.page.waitForFunction(() => writes.length === 2);
  assert.deepEqual((await ui.writes())[1].slice(3, 5), [64, 0]);
  await ui.emit("light", "F0B1");
});

test("switching language updates the existing log and stopping follow clears its listening message", async (t) => {
  const ui = await studio(t);
  await ui.query();
  await ui.click("settings");
  await ui.page.locator("#s-language").click();
  await ui.page.locator('#picker button[value="en"]').click();
  await ui.click("devices");
  assert.equal(await ui.page.locator("#monitor summary").textContent(), "Connection log");
  await ui.handheld();
  await ui.click("follow");
  assert.match(await ui.page.locator("#feedback").textContent(), /Listening/);
  await ui.click("follow");
  assert.ok(await ui.page.locator("#feedback").isHidden());
});

test("updating discovery results preserves focus and a tap already in progress", async (t) => {
  const ui = await studio(t, { choose: false });
  const desk = ui.control("choose-0");
  const found = (id) => ui.page.evaluate((id) => {
    lumaEvent({ type: "found", channel: "light", id, name: "Light " + id });
  }, id);
  await desk.focus();
  await found(1);
  assert.ok(await desk.evaluate((button) => button === document.activeElement));
  await desk.hover();
  await ui.page.mouse.down();
  await found(2);
  await ui.page.mouse.up();
  assert.ok(await ui.control("query").isVisible());
  assert.equal(await ui.page.locator("#panel h2").first().textContent(), "Desk");
  assert.deepEqual(await ui.writes(), []);
});
