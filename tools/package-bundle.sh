#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f web-bundle.zip
(cd world && zip -r ../web-bundle.zip .)
(cd sdk && zip -r ../web-bundle.zip .)
(cd micro-apps && zip -r ../web-bundle.zip .)
(cd registry && zip ../web-bundle.zip manifest.json)
echo "Created web-bundle.zip (world + sdk + micro-apps + manifest.json at zip root)"
echo "Upload it as an asset on a GitHub Release (e.g. tag v0.2.0), then point"
echo "registry/manifest.json -> bundleUrl at that asset and bump -> version."
