#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f web-bundle.zip
# Flattened root layout — what the shell APK serves at http://127.0.0.1:8081/
# ("/" -> index.html; main.js imports ./vendor/three.module.js; manifest at ./manifest.json).
(cd world && zip -r ../web-bundle.zip .)
(cd sdk && zip -r ../web-bundle.zip .)
(cd micro-apps && zip -r ../web-bundle.zip .)
(cd registry && zip ../web-bundle.zip manifest.json)
# Repo-style paths — manifest entries (micro-apps/<id>/index.js) and the apps'
# own imports (../../sdk/subako.js) resolve against these on the flattened layout.
zip -r web-bundle.zip sdk micro-apps
echo "Created web-bundle.zip (flattened root + repo-style sdk/ and micro-apps/)"
echo "Upload it as an asset on a GitHub Release (e.g. tag v0.3.3), then point"
echo "registry/manifest.json -> bundleUrl at that asset and bump -> version."
