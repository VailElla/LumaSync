// SPDX-License-Identifier: Apache-2.0
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const url = new URL("../../App/web/index.html", import.meta.url).href;
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => browser?.close());

async function studio(t, locale = "en-US") {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: "light",
    locale,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(url);
  const click = (id) => page.locator(`[data-action="${id}"]`).first().click();
  const mode = (value) => page.locator(`[data-mode="${value}"]`).click();
  const verify = async (appearance, scheme) => {
    await page.waitForFunction(
      ([mode, color]) => {
        const root = document.documentElement;
        return root.dataset.appearance === mode && getComputedStyle(root).colorScheme === color;
      },
      [appearance, scheme],
    );
    assert.equal(
      await page.locator('meta[name="theme-color"]').getAttribute("content"),
      scheme === "light" ? "#f4f7fb" : "#0d1320",
    );
    const artwork = scheme === "dark" ? "lumasync-dark.svg" : "lumasync.svg";
    await page.waitForFunction((name) => {
      const brand = document.querySelector(".brand img");
      return brand.src.endsWith("/" + name) && brand.complete && brand.naturalWidth &&
        brand.src === document.querySelector('link[rel="icon"]').href &&
        getComputedStyle(document.querySelector(".eyebrow"), "::before").backgroundImage.includes(name);
    }, artwork);
    const active = page.locator(".appearance .active[aria-pressed=true]");
    if (await page.locator(".appearance").count())
      assert.equal(await active.getAttribute("data-mode"), appearance);
  };
  return { page, click, mode, verify };
}

test("auto repaints open pickers, focused input, icons and pending confirmations in place", async (t) => {
  const { page, click, verify } = await studio(t);
  const change = async (colorScheme) => {
    await page.emulateMedia({ colorScheme });
    await verify("auto", colorScheme);
  };
  await click("settings");
  await verify("auto", "light");
  await page.locator("#s-language").press("Enter");
  const selected = page.locator("#picker .active");
  const color = (locator) => locator.evaluate((el) => getComputedStyle(el).color);
  const icon = page.locator("nav .active svg");
  const initial = [await color(selected), await color(icon)];
  await change("dark");
  assert.equal(await selected.isVisible(), true);
  assert.equal(await selected.evaluate((el) => el === document.activeElement), true);
  await page.waitForTimeout(180); // button transition
  assert.notEqual(await color(selected), initial[0]);
  assert.notEqual(await color(icon), initial[1]);
  await page.keyboard.press("Escape");
  await click("scenes");
  const input = page.locator("#scene");
  await input.fill("Studio");
  const prior = await color(input);
  await change("light");
  assert.notEqual(await color(input), prior);
  assert.equal(await input.evaluate((el) => el === document.activeElement), true);
  assert.equal(await input.inputValue(), "Studio");
  await click("save");
  const dialog = page.locator("#dialog[open]");
  const prompt = await dialog.innerText();
  const ink = await color(dialog);
  await change("dark");
  assert.equal(await dialog.innerText(), prompt);
  assert.notEqual(await color(dialog), ink);
  await page.locator("#cancel").click();
  assert.equal(await page.locator("[data-action=delete-0]").count(), 0);
});

test("both manual choices survive restart, ignore system changes and return to auto", async (t) => {
  const { page, click, mode, verify } = await studio(t, "zh-CN");
  await click("settings");
  for (const value of ["dark", "light"]) {
    await mode(value);
    await verify(value, value);
    await page.emulateMedia({ colorScheme: value });
    await page.emulateMedia({ colorScheme: value === "light" ? "dark" : "light" });
    await verify(value, value);
    await page.reload();
    await click("settings");
    await verify(value, value);
  }
  await mode("auto");
  await verify("auto", "dark");
  await page.reload();
  await click("settings");
  await page.emulateMedia({ colorScheme: "light" });
  await verify("auto", "light");
  await page.evaluate(() => localStorage.setItem("lumasync.appearance", "invalid"));
  await page.reload();
  await verify("auto", "light");
});

test("a desktop selection updates another open window without discarding its menu", async (t) => {
  const { page, click, verify } = await studio(t);
  await click("settings");
  await page.locator("#s-language").click();
  const other = await page.context().newPage();
  await other.goto(url);
  await other.locator("[data-action=settings]").click();
  await other.locator("[data-mode=dark]").click();
  await verify("dark", "dark");
  assert.equal(await page.locator("#picker[open]").isVisible(), true);
  await other.close();
});

test("text, selection and control borders retain contrast in both palettes", async (t) => {
  const { page, click, mode } = await studio(t);
  await click("settings");
  for (const scheme of ["light", "dark"]) {
    await mode(scheme);
    const colors = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries(Array.from(style)
        .filter((key) => key.startsWith("--"))
        .map((key) => [key.slice(2), style.getPropertyValue(key).trim()]));
    });
    const luminance = (token) => {
      let hex = colors[token].slice(1);
      if (hex.length === 3) hex = hex.replace(/./g, "$&$&");
      const [r, g, b] = hex.match(/../g).map((byte) => {
        const c = parseInt(byte, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const [ink, surface, threshold = 4.5] of [
      ["text", "input"], ["body", "card"], ["muted", "soft"], ["muted", "bg"],
      ["accent", "selected"], ["accent-ink", "accent"], ["danger", "hover"],
      ["control", "input", 3], ["control", "card", 3], ["outline", "selected", 3],
    ]) {
      const a = luminance(ink), b = luminance(surface);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= threshold, `${scheme} ${ink} on ${surface}: ${ratio}`);
    }
  }
});

test("editing step timing preserves its own power and the selected step stays in view", async (t) => {
  const { page, click } = await studio(t);
  await click("lights");
  await click("enable");
  await page.locator("#l-on").check();
  await click("timeline");
  await click("save-step");
  await click("lights");
  await page.locator("#l-on").uncheck();
  await click("timeline");
  await page.locator("#st-seconds").fill("327.675");
  await click("save-step");
  const saved = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem("lumasync.studio.v1")).steps);
  const [step] = await saved();
  assert.equal(step.on, true);
  assert.equal(step.ms, 327675);
  for (let i = 1; i < 16; i++) {
    await click("new-step");
    await click("save-step");
  }
  assert.equal((await saved()).length, 16);
  assert.ok(await page.locator("[data-action=new-step]").isDisabled());
  assert.ok(await page.locator(".timeline .chosen").evaluate((button) => {
    const strip = button.parentElement.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    return rect.left >= strip.left - 1 && rect.right <= strip.right + 1;
  }));
});

test("a failed scene write never reports that the draft was saved on the device", async (t) => {
  const { page, click } = await studio(t);
  await click("scenes");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Quota exceeded"); };
  });
  await page.locator("#scene").fill("Temporary");
  await click("save");
  await page.locator("#confirm").click();
  assert.match(await page.locator("#toast").textContent(), /temporary/i);
  assert.ok(await page.locator("[data-action=load-0]").isVisible());
});

test("a delayed connection file cannot replace newer edits or an abandoned setup", async (t) => {
  const { page, click } = await studio(t);
  await click("setup");
  await page.locator("#manual summary").click();
  const importLater = () => page.evaluate(() => {
    const file = new File([], "studio.json");
    file.text = () => new Promise((resolve) => {
      window.finishImport = () => resolve(JSON.stringify({
        kind: "ble", scope: "include", service: "late", write: "late",
      }));
    });
    const input = document.getElementById("setup-file");
    const files = new DataTransfer();
    files.items.add(file);
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await importLater();
  await page.locator("#service").fill("new");
  await page.evaluate(() => finishImport());
  assert.equal(await page.locator("#service").inputValue(), "new");
  await importLater();
  await click("back");
  await page.evaluate(() => finishImport());
  await click("setup");
  assert.equal(await page.locator("#service").inputValue(), "new");
});

test("connection file import rejects non-text IDs without replacing the existing form", async (t) => {
  const { page, click } = await studio(t, "zh-CN");
  await click("setup");
  await page.locator("#manual summary").click();
  await page.locator("#service").fill("keep");
  for (const service of [123, {}, "   "]) {
    await page.locator("#setup-file").setInputFiles({
      name: "invalid.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ kind: "ble", scope: "include", service, write: "test" })),
    });
    await page.waitForFunction(() => !document.getElementById("setup-file").value);
    assert.equal(await page.locator("#service").inputValue(), "keep");
    assert.match(await page.locator("#toast").textContent(), /连接资料/);
  }
});

test("long scene names leave a distinct, reachable confirmation in short windows", async (t) => {
  for (const locale of ["en-US", "zh-CN"]) {
    const { page, click } = await studio(t, locale);
    await click("scenes");
    await page.locator("#scene").fill((locale === "en-US" ? "W" : "灯").repeat(80));
    for (const [width, height] of [[320, 280], [560, 230], [667, 320], [320, 568], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await click("save");
      const bounds = await page.evaluate(() => {
        const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
        const dialog = rect("#dialog"), save = rect("[data-action=save]"), confirm = rect("#confirm");
        const visible = (r) => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
        return {
          fits: visible(dialog) && visible(confirm) && visible(rect("#cancel")),
          distinct: confirm.bottom <= save.top || confirm.top >= save.bottom ||
            confirm.right <= save.left || confirm.left >= save.right,
          focus: document.activeElement.id,
        };
      });
      assert.deepEqual(bounds, { fits: true, distinct: true, focus: "cancel" },
        locale + " " + width + "x" + height);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("[data-action=delete-0]").count(), 0);
    }
  }
});

async function sharedStudio(t) {
  const { page, click } = await studio(t);
  await page.addInitScript(() => {
    window.SharedStudio = class {
      constructor(read, replace) {
        window.steps = () => read().steps.map((step) => step.ms);
        window.replaceStep = () =>
          replace(Luma.withStep(read(), 0, { ms: 5000, fade: false, wait: false }));
        window.replaceLight = (patch) =>
          replace({ ...read(), light: { ...read().light, ...patch } });
        window.replaceScenes = (names) => replace({
          ...read(), scenes: names.map((name) => ({ ...Luma.snapshot(read()), name })),
        });
        window.toggleEditor = () =>
          replace({ ...read(), settings: { ...read().settings, continuous: !read().settings.continuous } });
      }
      async sync() {}
      share(enabled) { this.sharing = enabled; }
      save() {}
    };
  });
  await page.reload();
  return { page, click };
}

test("live studio changes preserve the language picker and scene name being typed", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("settings");
  await page.locator("#s-language").click();
  await page.evaluate(() => replaceLight({ dim: 61 }));
  assert.ok(await page.locator("#picker").isVisible());
  await page.evaluate(() => toggleEditor());
  assert.ok(await page.locator("#s-continuous").isChecked());
  assert.ok(await page.locator("#picker").isVisible());
  await page.keyboard.press("Escape");
  await click("scenes");
  const name = page.locator("#scene");
  await name.fill("Studio");
  await name.evaluate((el) => el.setSelectionRange(0, 0));
  await page.evaluate(() => replaceLight({ dim: 62 }));
  await page.keyboard.type("My ");
  assert.equal(await name.inputValue(), "My Studio");
  await click("save");
  await page.evaluate(() => replaceLight({ dim: 63 }));
  assert.ok(await page.locator("#dialog").isHidden());
});

test("shared scene list changes keep the draft selection and cancel a deleted target", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("scenes");
  const name = page.locator("#scene");
  await name.fill("Warm studio");
  await name.evaluate((el) => el.setSelectionRange(0, 4));
  await page.evaluate(() => replaceScenes(["Outside", "Inside"]));
  assert.equal(await page.locator("[data-action^=load-]").count(), 2);
  await page.keyboard.type("Cold");
  assert.equal(await name.inputValue(), "Cold studio");
  await click("delete-0");
  assert.match(await page.locator("#prompt").textContent(), /Outside/);
  await page.evaluate(() => replaceScenes(["Inside"]));
  assert.ok(await page.locator("#dialog").isHidden());
  assert.equal(await page.locator("[data-action^=delete-]").count(), 1);
  await click("delete-0");
  assert.match(await page.locator("#prompt").textContent(), /Inside/);
  await page.locator("#cancel").click();
  await page.evaluate(() => replaceScenes([]));
  assert.ok(await page.getByText("No saved scenes", { exact: true }).isVisible());
  assert.equal(await name.inputValue(), "Cold studio");
});

test("scene decisions survive unrelated updates but expire when the target or saved look changes", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("scenes");
  await page.evaluate(() => replaceScenes(["Studio"]));
  const dialog = page.locator("#dialog");
  await click("delete-0");
  await page.evaluate(() => replaceLight({ dim: 35 }));
  assert.ok(await dialog.isVisible());
  await page.evaluate(() => replaceScenes(["Studio"]));
  assert.ok(await dialog.isHidden());
  await click("replace-0");
  await page.evaluate(() => toggleEditor());
  assert.ok(await dialog.isVisible());
  await page.evaluate(() => replaceStep());
  assert.ok(await dialog.isHidden());
  await click("delete-0");
  await page.evaluate(() => replaceLight({ dim: 55 }));
  await page.locator("#confirm").click();
  assert.equal(await page.locator("[data-action^=delete-]").count(), 0);
});

test("a shared brightness change updates readouts without dropping another output edit", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("lights");
  await click("enable");
  await page.locator("#panel details summary").first().click();
  const group = page.locator("#l-gid");
  await group.fill("256");
  await page.evaluate(() => replaceLight({ dim: 93, hue: 313, on: true, gid: 12 }));
  assert.equal(await page.locator("#l-dim").inputValue(), "93");
  assert.equal(await page.locator("#out-l-dim").textContent(), "93");
  assert.equal(await page.locator("#out-l-hue").textContent(), "313°");
  assert.ok(await page.locator("#l-on").isChecked());
  assert.equal(await group.inputValue(), "256");
  assert.ok(await group.evaluate((el) => el === document.activeElement && !el.validity.valid));
  await group.fill("11");
  await group.press("Tab");
  await click("timeline");
  assert.equal(await page.locator("#st-gid").inputValue(), "11");
  await click("save-step");
  const duration = page.locator("#st-seconds");
  await duration.fill("");
  await page.evaluate(() => replaceLight({ dim: 12 }));
  assert.equal(await duration.inputValue(), "");
  assert.ok(await duration.evaluate((el) => el === document.activeElement));
  await click("save-step");
  assert.match(await page.locator("#toast").textContent(), /highlighted/);
});

test("when another window replaces a step, an in-progress edit cannot overwrite it", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("timeline");
  await click("enable");
  await click("save-step");
  const duration = page.locator("#st-seconds");
  await duration.fill("3.5");
  await page.evaluate(() => replaceStep());
  assert.equal(await duration.inputValue(), "3.5");
  assert.equal(await page.locator(".timeline .chosen").count(), 0);
  assert.match(await page.locator("#toast").textContent(), /changed elsewhere/);
  await click("save-step");
  assert.deepEqual(await page.evaluate(() => steps()), [5000, 3500]);
});

test("clearing a step field to retype it freezes the whole draft during shared edits", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("timeline");
  await click("enable");
  await page.evaluate(() => replaceLight({ gid: 11, dim: 60 }));
  await page.locator("#panel details summary").last().click();
  const group = page.locator("#st-gid");
  await group.fill("");
  await page.evaluate(() => replaceLight({ gid: 12, dim: 90 }));
  assert.equal(await group.inputValue(), "");
  assert.equal(await page.locator("#st-dim").inputValue(), "60");
  await group.fill("13");
  await click("save-step");
  assert.equal(await group.inputValue(), "13");
  assert.equal(await page.locator("#st-dim").inputValue(), "60");
});

test("a replaced step keeps incomplete fields and later edits without silently saving old values", async (t) => {
  const { page, click } = await sharedStudio(t);
  await click("timeline");
  await click("enable");
  await click("save-step");
  const seconds = page.locator("#st-seconds");
  await seconds.fill("");
  await page.locator("#fade").check();
  await page.locator("#st-dim").fill("83");
  await page.locator("#panel details summary").last().click();
  const group = page.locator("#st-gid");
  await group.fill("256");
  await page.evaluate(() => replaceStep());
  assert.equal(await seconds.inputValue(), "");
  assert.equal(await group.inputValue(), "256");
  assert.ok(await group.evaluate((el) => el === document.activeElement));
  assert.ok(await page.locator("#fade").isChecked());
  assert.equal(await page.locator("#st-dim").inputValue(), "83");
  await click("save-step");
  assert.deepEqual(await page.evaluate(() => steps()), [5000]);
  await seconds.fill("2.5");
  await group.fill("12");
  await click("save-step");
  assert.deepEqual(await page.evaluate(() => steps()), [5000, 2500]);
  assert.equal(await group.inputValue(), "12");
  assert.ok(await page.locator("#fade").isChecked());
});

test("a browser without Bluetooth discovery offers a supported route for both roles", async (t) => {
  const { page, click } = await studio(t, "zh-CN");
  await page.addInitScript(() => Object.defineProperty(navigator, "bluetooth", { value: undefined }));
  await page.reload();
  await click("discover");
  const warning = page.locator("#panel .warning");
  assert.match(await warning.textContent(), /浏览器.*Web Bluetooth/);
  await click("handheld");
  await click("panel-scan");
  assert.match(await warning.textContent(), /浏览器.*Web Bluetooth/);
  await click("lights");
  await click("enable");
  assert.ok(await page.locator("#l-dim").isVisible());
});
