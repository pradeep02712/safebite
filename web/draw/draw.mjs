// Renders the pictures in web/public: every one, or only those named. Needs Chrome. A full set takes about an hour.
//   npm run draw -- butter-chicken rider
// SAMPLES=12 SCALE=0.5 OUT=some/folder gives a quick look without touching the app.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const { SAMPLES = 64, SCALE = 1, OUT } = process.env;
const wanted = process.argv.slice(2);
const bundle = await build({ entryPoints: [fileURLToPath(new URL("scene.js", import.meta.url))], bundle: true, write: false, format: "iife" });
const PER_BROWSER = 8, LIMIT = 5 * 60_000;

async function open() {
  const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  await page.evaluate(bundle.outputFiles[0].text);
  return { browser, page, drawn: 0 };
}
let studio = await open();
const all = await studio.page.evaluate(() => window.list());
const list = wanted.length === 0 ? all : wanted.flatMap((name) => all.filter((p) => p.name === name));

for (const { name, folder } of list) {
  for (let attempt = 1; ; attempt++) {
    // Graphics memory builds up, so the browser is replaced now and then
    if (studio.drawn === PER_BROWSER) {
      await studio.browser.close();
      studio = await open();
    }
    try {
      const drawing = studio.page.evaluate(([name, samples, scale]) => window.draw(name, samples, scale), [name, +SAMPLES, +SCALE]);
      const url = await Promise.race([drawing, new Promise((_, fail) => setTimeout(() => fail(new Error("Took too long")), LIMIT).unref())]);
      const file = OUT ? resolve(OUT, `${name}.webp`) : fileURLToPath(new URL(`../public/${folder}/${name}.webp`, import.meta.url));
      await mkdir(resolve(file, ".."), { recursive: true });
      await writeFile(file, Buffer.from(url.split(",")[1], "base64"));
      studio.drawn++;
      console.log(name);
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.log(`${name}: ${error.message.split("\n")[0]}. Trying again.`);
      await studio.browser.close().catch(() => {});
      studio = await open();
    }
  }
}
await studio.browser.close();
process.exit(0);
