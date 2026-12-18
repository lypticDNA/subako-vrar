#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f web-bundle.zip
zip -r web-bundle.zip world
echo "Created web-bundle.zip"
echo "Upload it as an asset on a GitHub Release (e.g. tag v0.1.0), then point"
echo "registry/manifest.json -> bundleUrl at that asset and bump -> version."
