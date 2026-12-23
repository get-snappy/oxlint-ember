#!/bin/bash
# Builds dist/linux-x64 in Docker. It needs nothing but Docker, so a CI agent can run it directly.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p dist/linux-x64
docker build -f build/linux.Dockerfile -t oxlint-ember-linux-build build
docker run --rm --memory "${LINUX_MEMORY:-9g}" -e JOBS -e OXLINT_EMBER_CONTAINER=1 -e OXLINT_EMBER_WORK_DIR=/work \
  -v "$PWD:/package:ro" -v "$PWD/dist/linux-x64:/package/dist/linux-x64" \
  oxlint-ember-linux-build bash -c "
    node /package/build/build.mjs linux-x64 --force; status=\$?
    chown -R $(id -u):$(id -g) /package/dist/linux-x64
    exit \$status"
