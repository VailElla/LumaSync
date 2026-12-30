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
