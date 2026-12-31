// SPDX-License-Identifier: Apache-2.0
// A real file-backed desktop process and CLI share a browser session. The
// browser intercepts every radio operation, including status and publication.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const root = resolve(import.meta.dirname, "../..");
// Match verify.sh even when an unrelated cargo build left target/debug populated.
const exe =
  process.env.LUMA_TEST_EXE ||
  resolve(
    root, "rust/target",
    execFileSync("rustc", ["--print", "host-tuple"], { cwd: root, encoding: "utf8" }).trim(),
    "debug", process.platform === "win32" ? "lumasync.exe" : "lumasync",
  );
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => browser?.close());

async function fixture(t, { firstReservationAge = 0 } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "lumasync-test-"));
  const args = ["--json", "--state", join(folder, "test.json")];
  const server = spawn(exe, [...args, "serve"], { stdio: ["ignore", "pipe", "inherit"] });
  const exit = once(server, "close");
  const lines = createInterface({ input: server.stdout });
  const errors = [],
    packets = [],
    revoked = [],
    dropped = [],
    polls = [];
  let paused, context;
  t.after(async () => {
    try {
      paused?.resume();
      await context?.unrouteAll({ behavior: "wait" });
      await context?.close();
    } finally {
      lines.close();
      server.kill();
      try {
        await exit;
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    }
    assert.deepEqual(errors, []);
  });
  // Pipe chunks can split the JSON startup record at any byte.
  const url = await Promise.race([
    once(lines, "line", { signal: AbortSignal.timeout(10000) }).then(
      ([line]) => JSON.parse(line).result.url,
    ),
    exit.then(() => {
      throw Error("session server unavailable");
    }),
  ]);
  assert.equal(url, "http://127.0.0.1:43167/");
  context = await browser.newContext({ locale: "en-US" });
  const cli = (...cmd) =>
    JSON.parse(execFileSync(exe, [...args, ...cmd], { encoding: "utf8", timeout: 10000 }))
      .result;
  const status = () => cli("bridge", "status");
  const until = async (fn) => {
    for (let i = 0; i < 120; i++) {
      if (fn()) return;
      await wait(40);
    }
    throw Error("State did not settle: " + JSON.stringify(status()));
  };
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "Win32" });
    const key = "lumasync.broadcast.v1";
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          id: [18, 52, 86],
          group: 1,
          groups: [1, 2],
          seq: 255,
        }),
      );
  });
  // Delay responses after the real service processed a request. A paused
  // response must not leak the old command into any new lamp group.
  const pause = (match) => {
    const started = Promise.withResolvers();
    const released = Promise.withResolvers();
    const hold = {
      match,
      start: started.resolve,
      entered: started.promise,
      resume: released.resolve,
      released: released.promise,
    };
    paused = hold;
    return hold;
  };
  async function barrier(value) {
    if (!paused?.match(value)) return;
    const hold = paused;
    hold.match = () => false;
    hold.start();
    await hold.released;
    if (paused === hold) paused = null;
  }
  await context.route("**/broadcast", async (route) => {
    const req = route.request().postDataJSON();
    if (req.op === "publish") {
      // Wait *before* the transmitter starts, as when another write owns
      // the radio. Read the genuine service's reservation after the wait.
      await barrier({ waiting: true });
      if (Date.now() >= req.expiresAt)
        return route.fulfill({ json: { ok: false, error: "Delivery expired" } });
      if (req.publication) {
        const state = JSON.parse(
          await readFile(join(folder, "test.json"), "utf8"),
        );
        if (!state.publications?.[req.publication]) {
          dropped.push(req.publication);
          return route.fulfill({
            json: { ok: false, error: "Delivery expired" },
          });
        }
      }
      packets.push(req.packet);
      await barrier({ radio: true });
    } else assert.equal(req.op, "status");
    await route.fulfill({
      json: { ok: true, result: { available: true, status: "advertised" } },
    });
  });
  await context.route("**/session", async (route) => {
    const req = route.request().postDataJSON();
    // Record the outgoing owner before the CLI can observe the service's
    // committed state. Reading a response body may finish later.
    if (req.owner) polls.push(req);
    const response = await route.fetch();
    const body = await response.json();
    if (req.reserve && firstReservationAge) {
      // Align the first real service reservation with the simulated dial time.
      // Its ID remains live so the test can verify explicit cancellation.
      body.result.expiresAt -= firstReservationAge;
      firstReservationAge = 0;
      await barrier({ req, body });
      return route.fulfill({ response, json: body });
    }
    if (req.cancelPublication && body.ok) revoked.push(req.cancelPublication);
    await barrier({ req, body });
    await route.fulfill({ response });
  });
  async function open() {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    const click = (action) =>
      page
        .locator('[data-action="' + action + '"]')
        .first()
        .click();
    const share = async () => {
      await page.locator("#bridge-options > summary").click();
      await page.locator("#share").click();
      await page.locator("#confirm").click();
    };
    await page.goto(url);
    await click("direct");
    await page.locator("#bridge-options").waitFor({ state: "attached" });
    return { page, click, share };
  }
  return { cli, status, open, until, packets, pause, polls, revoked, dropped };
}

test("desktop appearance selects the matching manifest, tab and Windows resource", async (t) => {
  const f = await fixture(t);
  const { page, click } = await f.open();
  await click("settings");
  for (const [mode, scheme] of [
    ["dark", "dark"],
    ["light", "light"],
    ["auto", "light"],
  ]) {
    const change = page.waitForResponse((reply) =>
      reply.url().endsWith("/appearance") && reply.request().postData() === mode);
    await page.locator(`[data-mode="${mode}"]`).click();
    assert.equal((await change).status(), 200);
    const manifest = await page.locator('link[rel="manifest"]').getAttribute("href");
    assert.equal(manifest, scheme + ".webmanifest");
    const response = await page.request.get(new URL(manifest, page.url()).href);
    const { icons } = await response.json();
    const file = scheme === "dark" ? "lumasync-dark.svg" : "lumasync.svg";
    assert.equal(icons[0].src, file);
    assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"), file);
    assert.equal(icons[1].purpose, "monochrome");
    assert.equal(icons[1].src, "lumasync-mask.svg");
  }
});

test("queued power-off belongs to exactly one sharing session, even with a delayed poll and immediate re-share", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await ui.share();
  await f.until(() => f.status().ready && f.polls.length);
  const oldOwner = f.polls.at(-1).owner;
  const hold = f.pause(({ req }) => req?.owner === oldOwner && !req.release);
  await hold.entered;
  const tx = f.cli("--live", "direct", "off");
  assert.equal(tx.status, "queued");
  await ui.page.locator("#lamp-options > summary").click();
  await ui.page.locator("#lamp-group").fill("2");
  await ui.page.locator("#lamp-group").press("Tab");
  await ui.share();
  hold.resume();
  await f.until(() => {
    const { ready, last } = f.status();
    return f.packets.length || (ready && last?.status === "expired");
  });
  assert.equal(f.packets.length, 0, "group 1 command reached group 2");
  assert.ok(f.polls.some((r) => r.release && r.owner === oldOwner));
  assert.notEqual(oldOwner, f.polls.at(-1).owner);
  f.cli("--live", "direct", "dim", "5");
  await f.until(() => f.status().last?.status === "advertised");
  assert.deepEqual(
    f.packets.map((p) => [p[13], p[14], p[18]]),
    [[2, 67, 5]],
  );
});

test("two active windows reserve different sequence bytes and do not roll them back on group changes", async (t) => {
  const f = await fixture(t);
  const a = await f.open(),
    b = await f.open();
  await a.page.bringToFront();
  await a.click("adjust");
  await b.page.bringToFront();
  await b.click("adjust");
  // Edge can suspend animation frames in a background tab. Trigger the two
  // real buttons in the same turn, without waiting for their paint cycles.
  const activate = (page, action) =>
    page.locator('[data-action="' + action + '"]').evaluate((button) => {
      if (!button.getClientRects().length || button.disabled)
        throw Error("Lamp control unavailable");
      button.click();
    });
  await Promise.all([
    activate(a.page, "direct-on"),
    activate(b.page, "direct-off"),
  ]);
  await f.until(() => f.packets.length >= 2);
  assert.deepEqual(
    f.packets.map((p) => p[8]).sort((x, y) => x - y),
    [0, 255],
  );
  await a.page.bringToFront();
  await a.click("devices");
  await a.page.locator("#lamp-options > summary").click();
  await a.page.locator("#lamp-group").fill("2");
  await a.page.locator("#lamp-group").press("Tab");
  await b.page.bringToFront();
  await b.click("direct-on");
  await f.until(() => f.packets.length === 3);
  assert.deepEqual(f.packets[2].slice(8, 14), [1, 5, 18, 52, 86, 1]);
});

test("forgetting a lamp in another window revokes sharing and a waiting publication", async (t) => {
  const f = await fixture(t);
  const a = await f.open(), b = await f.open();
  await a.page.bringToFront();
  await a.share();
  await f.until(() => f.status().ready);
  await a.click("adjust");
  const hold = f.pause(({ waiting }) => waiting);
  await a.click("direct-on");
  await hold.entered;
  await b.page.bringToFront();
  await b.page.locator("#lamp-options > summary").click();
  await b.click("direct-forget");
  await b.page.locator("#confirm").click();
  await a.page.bringToFront();
  await a.page.locator("[data-action=direct-on]").waitFor({ state: "detached" });
  await f.until(() => f.revoked.length && !f.status().ready);
  hold.resume();
  await f.until(() => f.dropped.length || f.packets.length);
  assert.deepEqual(f.dropped, f.revoked);
  assert.deepEqual(f.packets, []);
  await a.click("devices");
  assert.ok(await a.page.locator("[data-action=direct-pair]").isVisible());
  assert.equal(await a.page.locator("#share").count(), 0);
});

test("removing a different saved group keeps the current output and its sharing session", async (t) => {
  const f = await fixture(t);
  const a = await f.open(), b = await f.open();
  await a.page.bringToFront();
  await a.share();
  await f.until(() => f.status().ready);
  const before = f.polls.at(-1).owner;
  await b.page.bringToFront();
  await b.page.locator("#lamp-options > summary").click();
  await b.page.locator("#lamp-group").fill("2");
  await b.page.locator("#lamp-group").press("Tab");
  await b.page.locator("#lamp-options > summary").click();
  await b.click("direct-forget");
  await b.page.locator("#confirm").click();
  await a.page.bringToFront();
  await a.page.locator("#saved-lamp").waitFor({ state: "detached" });
  assert.equal(await a.page.locator("#lamp-group").inputValue(), "1");
  assert.ok(await a.page.locator("#share").isChecked());
  assert.equal(f.polls.at(-1).owner, before);
  await a.click("adjust");
  await a.click("direct-off");
  await f.until(() => f.packets.length === 1);
  assert.deepEqual(f.packets[0].slice(13, 15), [1, 66]);
});

test("scene save and delete success wait for the matching studio response", async (t) => {
  const f = await fixture(t);
  const { page, click } = await f.open();
  await click("scenes");
  await page.locator("#scene").fill("Reading");
  for (const [action, message] of [["save", "Scene saved"], ["delete-0", "Scene deleted"]]) {
    const hold = f.pause(({ req }) => req?.changes?.some((c) => c.path[0] === "scenes"));
    await click(action);
    await page.locator("#confirm").click();
    await hold.entered;
    assert.ok(!(await page.locator("#toast").textContent()).includes(message));
    hold.resume();
    await page.locator("#toast").filter({ hasText: message }).waitFor();
    assert.deepEqual(Object.keys(f.cli("preset", "list")), action === "save" ? ["Reading"] : []);
  }
});

test("a conflicting scene save cannot report success or overwrite another window", async (t) => {
  const f = await fixture(t);
  const { page, click } = await f.open();
  await click("scenes");
  await page.locator("#scene").fill("Reading");
  await click("save");
  await page.evaluate(() => {
    const toast = document.querySelector("#toast");
    window.reportedSuccess = false;
    new MutationObserver(() => {
      if (toast.textContent.includes("Scene saved")) window.reportedSuccess = true;
    }).observe(toast, { childList: true });
  });
  await page.route("**/session", async (route) => {
    const req = route.request().postDataJSON();
    if (req.changes?.some((c) => c.path[0] === "scenes")) {
      const change = f.cli("preset", "save", "Other");
      f.cli("preset", "confirm", change.token);
    }
    await route.fallback();
  });
  await page.locator("#confirm").click();
  await page.locator("#toast").filter({ hasText: /conflict|changed elsewhere/i }).waitFor();
  await page.locator("#panel h2").filter({ hasText: "Other" }).waitFor();
  assert.deepEqual(Object.keys(f.cli("preset", "list")), ["Other"]);
  assert.equal(await page.evaluate(() => reportedSuccess), false);
});

test("a delivery that expires in transit never reaches the radio", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await ui.share();
  await f.until(() => f.status().ready);
  const hold = f.pause(({ body }) => !!body?.result?.delivery);
  f.cli("--live", "direct", "off");
  await hold.entered;
  assert.equal(f.status().last.status, "dispatched");
  await wait(4250);
  assert.equal(f.status().last.status, "unknown");
  const prior = f.polls.length;
  hold.resume();
  await f.until(() => f.polls.length > prior);
  assert.deepEqual(f.packets, []);
});

test("a CLI request that expires behind a manual write is discarded, not sent late", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await ui.share();
  await f.until(() => f.status().ready);
  await ui.click("adjust");
  const hold = f.pause(({ radio }) => radio);
  await ui.click("direct-on");
  await hold.entered;
  f.cli("--live", "direct", "off");
  const issued = Date.now();
  await f.until(() => f.status().last?.status === "dispatched");
  await wait(Math.max(0, issued + 8150 - Date.now()));
  assert.equal(f.status().last.status, "unknown");
  hold.resume();
  await f.until(
    () =>
      f.packets.length > 1 ||
      f.polls.some((r) => r.receipt?.status === "failed"),
  );
  assert.deepEqual(
    f.packets.map((p) => p[14]),
    [65],
  );
});

test("a dispatched command cannot move with its window while the radio reservation is in flight", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await ui.share();
  await f.until(() => f.status().ready);
  const hold = f.pause(({ req }) => !!req?.reserve?.ticket);
  f.cli("--live", "direct", "off");
  await hold.entered;
  assert.equal(f.status().last.status, "dispatched");
  await ui.page.locator("#lamp-options > summary").click();
  await ui.page.locator("#lamp-group").fill("2");
  await ui.page.locator("#lamp-group").press("Tab");
  await ui.share();
  await f.until(() => {
    const { ready, last } = f.status();
    return ready && last?.status === "unknown";
  });
  f.cli("--live", "direct", "dim", "5");
  await f.until(() => f.status().last?.status === "dispatched");
  hold.resume();
  await f.until(() => f.status().last?.status === "advertised");
  assert.ok(await ui.page.locator("#toast").isHidden());
  assert.deepEqual(
    f.packets.map((p) => [p[13], p[14], p[18]]),
    [[2, 67, 5]],
  );
});

for (const source of ["manual", "handheld"]) {
  test(
    "a queued " +
      source +
      " write is withdrawn when its connection closes before the adapter is free",
    async (t) => {
      const f = await fixture(t);
      const ui = await f.open();
      const hold = f.pause(({ waiting }) => waiting);
      if (source === "manual") {
        await ui.click("adjust");
        await ui.click("direct-off");
        await hold.entered;
        await ui.click("devices");
        await ui.click("disconnect");
      } else {
        await ui.page.evaluate(() => {
          let changed;
          const notify = {
            addEventListener: (_, cb) => {
              changed = cb;
            },
            startNotifications: async () => {},
          };
          const device = {
            id: "fixture",
            name: "Handheld",
            addEventListener: (_, cb) => {
              window.dropHandheld = cb;
            },
            gatt: {
              connect: async () => ({
                getPrimaryService: async () => ({
                  getCharacteristic: async () => notify,
                }),
              }),
              disconnect: () => {},
            },
          };
          Object.defineProperty(navigator, "bluetooth", {
            value: { requestDevice: async () => device },
          });
          window.turn = () =>
            changed({
              target: {
                value: new DataView(
                  Uint8Array.from(Wire.parse("F0BE080102020A01342A023A"))
                    .buffer,
                ),
              },
            });
        });
        await ui.click("handheld");
        await ui.click("panel-scan");
        await ui.click("follow");
        await ui.page.evaluate(() => turn());
        await hold.entered;
        await ui.page.evaluate(() => dropHandheld());
      }
      await f.until(() => f.revoked.length === 1);
      hold.resume();
      await f.until(() => f.dropped.length || f.packets.length);
      assert.deepEqual(f.dropped, f.revoked);
      assert.deepEqual(f.packets, []);
      if (source === "manual") await ui.click("direct");
      else await ui.click("back");
      await ui.click("adjust");
      await ui.click("direct-on");
      await f.until(() => f.packets.length === 1);
      assert.equal(f.packets[0][14], 65);
    },
  );
}

async function connectHandheld(ui) {
  await ui.page.evaluate(() => {
    // A browser can return the same BluetoothDevice for both selections.
    // Hold callback copies to model events dispatched before cancellation.
    const connections = [];
    const device = {
      id: "reused-handheld",
      name: "Dial",
      addEventListener: (_, close) => connections.push({ close }),
      gatt: {
        connect: async () => ({
          getPrimaryService: async () => ({
            getCharacteristic: async () => ({
              addEventListener: (_, notify) => {
                connections.at(-1).notify = notify;
              },
              startNotifications: async () => {},
            }),
          }),
        }),
        disconnect: () => {},
      },
    };
    Object.defineProperty(navigator, "bluetooth", {
      value: { requestDevice: async () => device },
    });
    window.inject = (index, frame) => {
      if (!frame) return connections[index].close();
      const value = new DataView(Uint8Array.from(Wire.parse(frame)).buffer);
      connections[index].notify({ target: { value } });
    };
  });
  await ui.click("handheld");
  await ui.click("panel-scan");
  await ui.click("follow");
}

for (const stage of ["reservation", "adapter"]) {
  test("a fresh off survives an expired " + stage + " wait", async (t) => {
    const age = 8100;
    const f = await fixture(t, { firstReservationAge: age });
    const ui = await f.open();
    await connectHandheld(ui);
    const hold = f.pause(({ req, waiting }) =>
      stage === "reservation" ? req?.reserve : waiting,
    );
    await ui.page.clock.setFixedTime(new Date(Date.now() - age));
    await ui.page.evaluate(() => inject(0, "F0BE080102020A01342A023A"));
    await hold.entered;
    await ui.page.clock.setFixedTime(new Date());
    await ui.page.evaluate(() => inject(0, "F0BE080102030A000541016C"));
    hold.resume();
    await f.until(() => f.packets.length);
    assert.deepEqual(f.packets.map((p) => [p[13], p[14]]), [[1, 66]]);
    await f.until(() => f.revoked.length === 1);
  });
}

test("old Web Bluetooth callbacks cannot publish after reconnecting the same handheld", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await connectHandheld(ui);
  await ui.click("panel-close");
  await ui.click("panel-scan");
  await ui.click("follow");
  await ui.page.evaluate(() => {
    inject(0, "F0BE080102010A01052E0712");
    inject(0);
    inject(1, "F0BE080102030A000541016C");
  });
  await f.until(() => f.packets.length > 0);
  assert.deepEqual(
    f.packets.map((p) => p[14]),
    [66],
  );
  assert.equal(
    await ui.page.locator('[data-action="follow"]').innerText(),
    "Stop following",
  );
});

test("loading a scene revokes a waiting preview and keeps explicit desktop sharing", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await ui.share();
  await f.until(() => f.status().ready);
  await ui.click("scenes");
  await ui.page.locator("#scene").fill("Reading");
  await ui.click("save");
  await ui.page.locator("#confirm").click();
  await ui.page.locator("#toast").filter({ hasText: "Scene saved" }).waitFor();
  await ui.click("lights");
  const hold = f.pause(({ waiting }) => waiting);
  await ui.page.locator("#l-dim").fill("80");
  await hold.entered;
  await ui.click("scenes");
  await ui.click("load-0");
  await f.until(() => f.revoked.length === 1);
  hold.resume();
  await f.until(() => f.dropped.length === 1);
  assert.deepEqual(f.dropped, f.revoked);
  assert.deepEqual(f.packets, []);
  assert.equal(f.status().ready, true);
  f.cli("--live", "direct", "dim", "21");
  await f.until(() => f.status().last?.status === "advertised");
  assert.deepEqual(f.packets.map((p) => p[18]), [21]);
  assert.equal(await ui.page.locator("#l-dim").inputValue(), "21");
});

test("a Windows slider revokes a stale adapter wait and releases only the final zero", async (t) => {
  const f = await fixture(t);
  const ui = await f.open();
  await ui.click("adjust");
  const hold = f.pause(({ waiting }) => waiting);
  const range = ui.page.locator("#l-dim");
  await range.evaluate((el) => {
    el.value = 100;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await hold.entered;
  await range.evaluate((el) => {
    for (const level of [80, 50, 9, 1, 0]) {
      el.value = level;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await f.until(() => f.revoked.length === 1);
  hold.resume();
  await f.until(() => f.packets.length);
  assert.deepEqual(f.dropped, f.revoked);
  assert.deepEqual(
    f.packets.map((p) => p.slice(14)),
    [[67, 0, 1, 0, 0, 0]],
  );
});
