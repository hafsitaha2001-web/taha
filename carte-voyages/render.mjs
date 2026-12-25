// Usage : node render.mjs prive/voyages.json [--stills]
import { build } from "esbuild";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
const ici = fileURLToPath(new URL(".", import.meta.url)); process.chdir(ici);
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = createRequire("/opt/")(process.env.PLAYWRIGHT || "playwright")); }
const args = process.argv.slice(2), stills = args.includes("--stills");
const fichier = args.find((a) => a.endsWith(".json")) ; if (!fichier) { console.error("Usage : node render.mjs prive/voyages.json [--stills]"); process.exit(1); }
const data = JSON.parse(readFileSync(fichier)), nom = fichier.split("/").pop().replace(/\.json$/, "");
mkdirSync("sortie", { recursive: true });

const js = (await build({ stdin: { contents: 'import {creerScene} from "./src/scene.js"; window.creerScene = creerScene;', resolveDir: ici }, bundle: true, write: false, format: "iife", minify: true })).outputFiles[0].text;
const lire = (p) => readFileSync(`node_modules/${p}`), P = "@fontsource/alexandria/files/alexandria";
const css = [700, 800, 900].flatMap((w) => ["arabic", "latin"].map((s) =>
  `@font-face{font-family:Alexandria;font-weight:${w};src:url(data:font/woff2;base64,${lire(`${P}-${s}-${w}-normal.woff2`).toString("base64")});${s === "arabic" ? "unicode-range:U+0600-06FF,U+0750-077F,U+FB50-FDFF,U+FE70-FEFF" : ""}}`)).join("");
const nav = await chromium.launch();
const page = async () => {
  const p = await nav.newPage(); p.on("pageerror", (e) => { console.error(e); process.exit(1); });
  await p.setContent(`<style>${css}</style><canvas id=c></canvas>`);
  await p.addScriptTag({ content: js });
  const infos = await p.evaluate(async ([d, a, b]) => {
    await Promise.all([700, 800, 900].flatMap((w) => [document.fonts.load(`${w} 50px Alexandria`, "كم مراكش"), document.fonts.load(`${w} 50px Alexandria`, "0123 km")]));
    window.s = creerScene(document.getElementById("c"), d, a, b);
    window.jpg = async (t) => { s.image(t); const bl = await new Promise((r) => c.toBlob(r, "image/jpeg", .95)); const u = new Uint8Array(await bl.arrayBuffer()); let x = ""; for (let i = 0; i < u.length; i += 32768) x += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(x); };
    const { image, ...i } = s; return i;
  }, [data, JSON.parse(lire("world-atlas/countries-50m.json")), JSON.parse(lire("world-atlas/countries-10m.json"))]);
  return { p, infos, img: async (t) => Buffer.from(await p.evaluate((t) => jpg(t), t), "base64") };
};
const un = await page(), { DUREE, FPS, FIN, etapes } = un.infos;
writeFileSync(`sortie/${nom}.chrono.json`, JSON.stringify(un.infos, null, 1));
console.log(`${DUREE.toFixed(1)} s, ${un.infos.total} km, ${un.infos.nVilles} villes, ${un.infos.nPays} pays`);

if (stills) {
  const e = etapes, mi = (x, u) => x.t0 + (x.t1 - x.t0) * u;
  const T = [0, .6, 2.3, mi(e[0], .6), mi(e[1], .5), e[1].t1 + .2, mi(e[3], .55), mi(e[6], .5), mi(e[8], .5), e[8].t1 + .1, FIN + .9, FIN + 4];
  const t0 = Date.now();
  for (const [i, t] of T.entries()) { const a = Date.now(); writeFileSync(`sortie/still_${String(i).padStart(2, "0")}.jpg`, await un.img(t)); process.stdout.write(`${t.toFixed(1)}s:${Date.now() - a}ms `); }
  console.log("ms/image", (Date.now() - t0) / T.length);
} else {
  const total = Math.round(DUREE * FPS), k = Math.min(cpus().length, 8), pages = [un, ...await Promise.all(Array.from({ length: k - 1 }, page))];
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", `sortie/${nom}.muet.mp4`], { stdio: ["pipe", "inherit", "inherit"] });
  const fini = new Promise((r, x) => ff.on("close", (c) => c ? x(new Error(`ffmpeg ${c}`)) : r()));
  const pret = new Map(); let suivant = 0, ecrit = 0;
  await Promise.all(pages.map(async (pg) => {
    while (suivant < total) {
      const i = suivant++; pret.set(i, await pg.img(i / FPS));
      while (pret.has(ecrit)) { const b = pret.get(ecrit); pret.delete(ecrit++); if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once("drain", r)); if (ecrit % 150 === 0) console.log(`${ecrit}/${total}`); }
    }
  }));
  ff.stdin.end(); await fini; console.log(`OK sortie/${nom}.muet.mp4`);
}
await nav.close();
