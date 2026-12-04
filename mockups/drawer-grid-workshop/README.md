# Drawer grid mockup: electronics-workshop theme (Three.js)

**This is a design mockup only.** It is not wired into the app (`frontend/` is unchanged) and uses built-in sample data, not the API.

## Open it
Open `index.html` directly in a browser (double-click or `file://`). It's one self-contained file with Three.js inlined, so it works offline with no server or build step.

- Hover a drawer to pull it out. Click, tap or press Enter to open its parts list (`#/drawer/<n>`), then use Back.
- `?adapt=0` turns off the adaptive-resolution governor and `?pr=1` forces a pixel ratio, for testing.
- Without WebGL it falls back to a plain card grid in the same theme.

## Contents
- `src/main.js`: the cabinet scene, drawer meshes, hover/open animation, hash routing, the parts list (DOM) and the fallback. `src/template.html`: page shell and CSS.
- `build.mjs`: bundles `src/` with only the Three.js classes used (esbuild) and inlines it into `index.html`. `node_modules` isn't committed; see NOTES.md.
- `demo-desktop.mp4`, `demo-phone.mp4`, `screenshots/`: recordings and phone/tablet/desktop captures.
- `NOTES.md`: size and performance notes (software-GL measurements on a build box, not a Raspberry Pi).
