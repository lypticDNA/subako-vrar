# subako-vrar
A space for building AR and VR environments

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

## Roadmap

1. Blank world (this directory) — step into an empty space.
2. Auto-updating shell — fetches `registry/manifest.json`, lists micro-apps in-world.
3. Micro-app SDK — manifest schema + API for web-based micro-apps to join the world.
4. In-world development — editor + REPL micro-app with hot-reload, so you can build
   inside the world itself.
