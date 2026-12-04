# Workshop cabinet (Three.js) — notes
Mockup only; nothing committed. Open `index.html` directly (offline, single file). Source: `src/main.js` + `src/template.html`; `node build.mjs` bundles only the Three.js classes used (esbuild; run `npm i three@0.170.0 esbuild` next to it and point the paths in build.mjs at that node_modules) and inlines them.
URL flags for testing: `?adapt=0` turns off the adaptive pixel-ratio governor, `?pr=1` forces a pixel ratio.

| | old (beige) | new (workshop) |
|---|---|---|
| index.html | 717,952 B (181 KB gz) | 542,027 B (142 KB gz) |
| draw calls / frame | 270 | ~97 |
| real-time shadow map | 2048² PCF | none (baked blobs) |
| label textures | 16 canvases | 1 atlas 2048×512 |
| textures uploaded | 17 (16 labels + shadow map) | 2 (atlas + blob) |
Perf numbers are Chromium + SwiftShader (software GL) on the build box, NOT a Raspberry Pi or phone.
