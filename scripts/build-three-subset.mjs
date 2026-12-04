// Rebuilds frontend/vendor/three-subset.module.min.js: only the three.js classes the cabinet uses,
// bundled as one ES module so the LAN-served app has no CDN dependency.
// Usage: npm i --no-save three@0.170.0 esbuild && node scripts/build-three-subset.mjs
import { build } from "esbuild";
const entry = `
export { WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, Raycaster, Vector2, Vector3, MathUtils,
  Mesh, Group, BoxGeometry, ExtrudeGeometry, Shape, PlaneGeometry, CapsuleGeometry, CircleGeometry,
  MeshLambertMaterial, MeshPhongMaterial, MeshBasicMaterial, CanvasTexture, SRGBColorSpace, AdditiveBlending, DoubleSide, Color } from "three";
export { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
`;
await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: "js" },
  bundle: true, minify: true, format: "esm", target: "es2020", legalComments: "none",
  outfile: "frontend/vendor/three-subset.module.min.js",
  banner: { js: "/* three.js r170 subset (https://threejs.org) | Copyright 2010-2024 Three.js Authors | MIT License, see LICENSE-three.txt */" },
});
console.log("wrote frontend/vendor/three-subset.module.min.js");
