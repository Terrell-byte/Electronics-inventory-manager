// Bundles src/main.js (+ only the parts of three.js it imports) and inlines the result into index.html.
import { build } from "esbuild";
import fs from "node:fs";
import zlib from "node:zlib";
const here = new URL(".", import.meta.url).pathname;
const r = await build({ entryPoints: [here + "src/main.js"], bundle: true, minify: true, format: "iife", target: "es2020",
  write: false, legalComments: "none", treeShaking: true,
  define: { "process.env.NODE_ENV": '"production"' } });
const js = r.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
const html = fs.readFileSync(here + "src/template.html", "utf8").replace("/*__BUNDLE__*/", () => js);
fs.writeFileSync(here + "index.html", html);
const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
console.log(JSON.stringify({ bundleJS: js.length, bundleGz: gz(js), indexHtml: Buffer.byteLength(html), indexGz: gz(html) }));
