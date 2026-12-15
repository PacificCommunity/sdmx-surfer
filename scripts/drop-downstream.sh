#!/usr/bin/env bash
# Deletes, from the checkout at <directory>, everything downstream of the
# packages: the PDH app at the root, its scripts and tests, and the Country
# Snapshots plugin. What remains is what the package repository will hold
# after the split (core, UI, the reference app, the example consumer, the
# shared tooling), so the package checks run on it prove they need nothing
# else (.github/workflows/package-checks.yml).
#
#   scripts/drop-downstream.sh <directory>
#
# Destructive: point it at a disposable copy, never at a working checkout.
# Run it after `npm ci`; it also removes the workspace link to the plugin.

set -euo pipefail

[ $# -eq 1 ] || { echo "usage: $0 <directory>" >&2; exit 2; }
DIR="$(cd "$1" && pwd)"
[ -f "$DIR/package.json" ] && [ -d "$DIR/packages/core" ] || { echo "$DIR is not a Data Surfer checkout" >&2; exit 2; }

DOWNSTREAM=(
  # The PDH app.
  app profiles content public models data
  surfer.config.ts surfer.agent.ts surfer.stack.ts surfer.routes.ts
  next.config.ts proxy.ts instrumentation-client.ts vercel.json vitest.config.ts
  # Its scripts, which use Country Snapshots or the PDH profile.
  scripts/augment-country-snapshot-types.ts scripts/consolidate-country-snapshot-indicators.ts
  scripts/import-country-snapshots.ts scripts/generate-dataflow-dimensions.ts
  scripts/provenance-coverage.mts scripts/build-index.ts scripts/build-wordmarks.py
  # Its tests, and Country Snapshots' tests and package.
  tests/pdh tests/country-snapshots
  packages/country-snapshots node_modules/@sdmx-surfer/country-snapshots
)
for path in "${DOWNSTREAM[@]}"; do rm -rf "${DIR:?}/$path"; done
echo "Removed the PDH app, its scripts and tests, and Country Snapshots from $DIR."
