# Subako Reality
A space for building AR and VR environments (repo: `subako-vrar`)

## Blank world (Phase 1)

`world/` is a minimal WebXR "blank world" for the PICO 4 Ultra: an empty space with a
floor grid, sky, spawn point, thumbstick locomotion (left stick moves, right stick
snap-turns). Three.js is vendored under `world/vendor/`, so it works offline.

### Run it on the headset

WebXR requires a secure context (HTTPS or `localhost`). Two options:

**Option A — local, via USB (fastest iteration):**

```bash
adb reverse tcp:8080 tcp:8080   # headset's localhost:8080 -> your machine
python3 -m http.server 8080      # from the repo root
```

Open `http://localhost:8080/world/` in the PICO Browser, tap **Enter VR**.

**Option B — Hostinger (HTTPS, stable URL for shell + registry):**

Upload the repo contents to the Hostinger site (e.g. `public_html/subako/`), then open
`https://<your-hostinger-domain>/subako/world/` in the PICO Browser. Hostinger gives a
real HTTPS endpoint, so WebXR works over Wi-Fi with no cables, and every upload refreshes
what the headset sees — this is where the auto-updating shell and `registry/manifest.json`
will live long-term.

**Option C — GitHub Pages (HTTPS fallback):**

Enable Pages (repo **Settings > Pages > Source: Deploy from a branch**, branch `main`,
folder `/root`), then open `https://lypticdna.github.io/subako-vrar/world/` in the
PICO Browser.

## Phase 2 — sideloadable hybrid APK shell

`shell-android/` is a sideloadable Android app (PICO OS is Android-based) that removes
the web-server step entirely:

1. On launch it unpacks the bundled `world/` (compiled into the APK assets) into private
   storage and serves it on `http://127.0.0.1:8081/` with a built-in web server.
   `127.0.0.1` is a secure context, so WebXR works in the PICO Browser.
2. It auto-launches the PICO Browser straight into the world — tap the app icon, that's it.
3. In the background it fetches `registry/manifest.json` from this repo's `main` branch.
   If `version` is newer, it downloads `bundleUrl` (a zip of `world/` attached to a GitHub
   Release — build it with `tools/package-bundle.sh`), swaps it in atomically, and the next
   launch uses the new world. If `apkVersionCode` exceeds the installed APK, it downloads
   `apkUrl` and prompts an in-place APK update via the system installer.

### Build and sideload

```bash
# in Android Studio: open shell-android/ (wrapper is generated on first sync)
# or from a terminal with the Android SDK installed:
cd shell-android && ./gradlew assembleDebug   # after generating the wrapper
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Enable "install unknown apps" for the installer if prompted on PICO OS.

### Publish an update

```bash
tools/package-bundle.sh                       # produces web-bundle.zip
gh release create v0.2.0 web-bundle.zip --repo lypticDNA/subako-vrar
# then edit registry/manifest.json: bump version, set bundleUrl (and apk fields if the APK changed)
```

## Phase 3 — micro-app SDK + in-world launcher

- `registry/manifest.json` → `apps[]` is the micro-store index. Each entry:
  `{ id, name, version, description, entry }` where `entry` is an ES module URL
  (relative entries resolve against the manifest location).
- `sdk/subako.js` — micro-app contract: the module's default export is
  `defineApp({ mount(api) })`. The shell calls `mount({ THREE, scene, group, onFrame })`;
  whatever the app adds to `group` appears in the world, and `onFrame(cb)` registers
  per-frame callbacks.
- `micro-apps/hello-world/` — sample micro-app (spinning torus knot).
- `micro-apps/orb-playground/` — interactive physics toy: point a controller and pull the
  trigger to spawn or fling bouncing orbs (mouse click in 2D mode).
- `micro-apps/hand-tracking/` — Hand Lab: the shell requests the WebXR `hand-tracking`
  feature, and the app renders live per-hand skeletons, a pinch/gesture readout panel,
  and a gold orb you can pinch-drag and throw.
- `micro-apps/ar-scan/` — AR Scan: an "Enter AR" passthrough mode (`immersive-ar` with
  hit-test/anchors/plane/mesh/depth features) that renders the room scan live and lets
  the trigger place an anchored platform to bounce orbs on.
- Fix: `loadManifest()` previously returned early when the local `manifest.json` loaded
  (the APK case), so the in-world app panel was never built — apps now always render.
- `world/main.js` — fetches the manifest (local `manifest.json` first, GitHub raw as
  fallback), renders an in-world MICRO-APPS panel in front of spawn, and launches apps
  via controller trigger raycast; the 2D overlay also lists apps as buttons.
- The APK bundles `world/`, `sdk/`, `micro-apps/` and `registry/manifest.json`
  (see `assets.srcDirs` in `shell-android/app/build.gradle`), and
  `tools/package-bundle.sh` packs the same layout into the update zip.

### Add a micro-app

1. Create `micro-apps/<id>/index.js` using `sdk/subako.js`.
2. Add an entry to `registry/manifest.json` → `apps[]`.
3. Bump `version`, rebuild the bundle, publish a Release, update `bundleUrl`.

## Phase 4 — in-world development (Dev Studio)

`micro-apps/dev-studio/` is itself a micro-app that turns the world into a development
environment:

- In VR: a console panel + QWERTY keyboard rendered in-world. Point a controller at a key
  and pull the trigger to "press" it. `RUN` evaluates the code with
  `{ THREE, scene, group, onFrame }` in scope and **hot-reloads** the live scene —
  the previous output is torn down and re-run, so you iterate while standing in the world.
- In 2D (browser/desktop): a synced textarea editor panel appears top-right; typing there
  updates the in-VR console, and its Run button hot-reloads too.
- Errors are caught and shown in red in the in-world console.

The world shell passes `controllers` to `mount(api)` so micro-apps can do their own
raycast interaction.

## Roadmap

1. Blank world (`world/`) — step into an empty space.
2. Auto-updating shell — hybrid APK + `registry/manifest.json` driving updates.
3. Micro-app SDK + in-world launcher.
4. In-world development — Dev Studio micro-app (above).
5. Next: persist dev-studio sketches as new micro-apps (save to registry), multiplayer
   presence, and a native OpenXR performance tier.
