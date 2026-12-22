// Renders the pictures in web/public: every one, or only those named. Needs Chrome. A full set takes about 20 minutes.
//   npm run draw -- butter-chicken rider
import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const SAMPLES = 60;
const wanted = process.argv.slice(2);
const bundle = await build({ entryPoints: [new URL("scene.js", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")], bundle: true, write: false, format: "iife" });
const browser = await chromium.launch({ channel: "chrome", args: ["--ignore-gpu-blocklist"] });
const page = await browser.newPage();
await page.evaluate(bundle.outputFiles[0].text);

for (const { name, folder } of await page.evaluate(() => window.list())) {
  if (wanted.length > 0 && !wanted.includes(name)) continue;
  const url = await page.evaluate(([name, samples]) => window.draw(name, samples), [name, SAMPLES]);
  const file = new URL(`../public/${folder}/${name}.webp`, import.meta.url);
  await mkdir(new URL(".", file), { recursive: true });
  await writeFile(file, Buffer.from(url.split(",")[1], "base64"));
  console.log(name);
}
await browser.close();
