---
status: sop
desk_test: none
sources: [recorder/package.json, recorder/src-tauri/tauri.conf.json, recorder/scripts/dev-app.mjs]
updated: 2026-10-13
---
# Build and ship the recorder

## 1. The commands

From `tracker/recorder`:

```
npm install
npm run dev:app        # dev: a free port from 1420 up, the .dev identifier and data folder
npm run release        # the NSIS installer
```

The installer lands in `src-tauri/target/release/bundle/nsis/`. Copy it to
`tracker/installers/` (gitignored), as DeetsRGB and DeetsAirplay do.

## 2. Before a release

1. `npx tsc --noEmit`, `npx vite build`, `cargo check` in `src-tauri/`.
2. Bump `version` in `package.json`, `src-tauri/Cargo.toml` and
   `src-tauri/tauri.conf.json` together.
3. A release is the owner's call (LESSONS.md §2.3).

## 3. Not built yet

- No code signing, no updater, no release notes. Bring the fork when the
  tracker goes to anyone but the owner.
- The tray icons are DeetsRGB's, copied as placeholders.
