#!/bin/sh
# Rebuilds dist/ from OpenTUI v0.9.19 and patches/. Needs Zig 0.17.1 and Bun on PATH.
# The WebAssembly layer comes from https://github.com/BLamy/opentui (MIT), moved to 0.9.19.
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
WORK=${1:-$(mktemp -d)/opentui}
[ -d "$WORK" ] || git clone -q --depth 1 --branch v0.9.19 https://github.com/anomalyco/opentui "$WORK"
cd "$WORK"
git apply --exclude='*.tar.gz' "$HERE/patches/opentui-0.9.19-wasm.patch"
bun install --frozen-lockfile
sh packages/native/scripts/prepare-zig-deps.sh
(cd packages/native/zig-deps/ghostty && patch -p1 < "$HERE/patches/ghostty-wasi-shm.patch")
(cd packages/native/zig-deps/yoga && patch -p1 < "$HERE/patches/yoga-wasm-no-exceptions.patch")
(cd packages/native && zig build -Dwasm=true -Doptimize=ReleaseFast)
bun "$HERE/bundle.ts" "$WORK"
