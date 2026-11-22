#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Copies the shared sources in from upstream's tfjs-node, as upstream's
# tfjs-node-gpu/prep-gpu.sh does for its GPU package. The package keeps only
# what differs (package.json, binding.gyp, scripts/), so upstream fixes to
# the sources arrive with each merge. The copies are git-ignored.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
upstream=../../tfjs-node

rm -rf src binding test_objects tsconfig.json tsconfig.test.json
cp -R "${upstream}/src" src
cp -R "${upstream}/binding" binding
cp -R "${upstream}/test_objects" test_objects
cp "${upstream}/tsconfig.json" "${upstream}/tsconfig.test.json" .
