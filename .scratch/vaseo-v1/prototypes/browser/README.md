# Browser proof

Throwaway code for [Browser proof](../../issues/05-browser-proof.md). It runs patteo's real interface in a browser through OpenTUI compiled to WebAssembly.

| | |
|---|---|
| ![Conversation](shots/conversation.png) | ![Diff](shots/diff.png) |
| ![Terminal](shots/terminal.png) | <img src="shots/phone.png" alt="Phone size, emulated in Chromium" width="300"> |

## Results so far (2026-12-25, Mac mini, headless Chromium 1.65.1 build)

| Step | Result |
|---|---|
| 1. Build OpenTUI 0.9.19 to WebAssembly | **Works.** Four small merge conflicts, one enum rename and one C++ guard. 7,590 of 7,643 core tests pass, 33 fail, 12 skipped |
| 2. `@opentui/react` in the page | **Works.** State, text input, `Ctrl+W`, mouse wheel |
| 3. patteo with demo data | **Works.** Streaming markdown, tables, diff, and a terminal given 20,000 lines. No page errors |
| 4. Live daemon and iPhone | **Not run.** The sign-in form and Paseo client load, tested only against a closed port |

- **Download:** 2.9 MB gzipped, of which the OpenTUI WebAssembly is 1.2 MB (4.1 MB uncompressed).
- **First paint:** 270 ms from a server on the same machine, so without real network time.
- **Main-thread work per keystroke:** 2.0 ms with a short conversation, 1.8 ms with 400 messages, 3.4 ms with 2,000.
- **Main-thread work per wheel step:** 12.3 ms with 400 messages.
- **While idle:** about 13% of the main thread, with spinners on screen. Check this on the phone's battery.

**Not measured: typing delay and frame rate.** A blank page reached only 11 to 13 frames a second in this headless setup, so those numbers mean nothing here. Judge them in a real browser.

**The 33 failing tests** are mostly about process exit (13), terminal detection (10), and workers. They were grouped by name, not investigated one by one. Check the Yoga callback and `NativeImage` failures before relying on this.

## Changes needed

- **OpenTUI:** `patches/opentui-0.9.19-wasm.patch`, moved from BLamy/opentui (MIT), and `patches/yoga-wasm-no-exceptions.patch`.
- **patteo:** none in its source. It typechecks and passes the same tests with OpenTUI 0.9.19 and Paseo client 0.22.4, without its old OpenTUI patch. The page supplies a small replacement for `node:fs`.
- **Mouse drag:** the fork's terminal host sent drag movement as button releases. `src/host.ts` fixes that; dragging is untested.

## Known gaps

- WebKit was not tested: macOS stopped Playwright's copy from launching. No iPhone simulator is installed.
- patteo's columns are too cramped at phone width. The approved narrow layout addresses this.
- Scrollbars show thin gaps between cells.
- The key bar is minimal, and touch scrolling is not written.

## Run it

Working copies live in `~/.local/share/vaseo-proof`, and Zig 0.17.1 and Bun 1.4.2 in `~/.local/share/vaseo-tools`.

```sh
export PATH=~/.local/share/vaseo-tools/bin:$PATH
cd ~/.local/share/vaseo-proof/web
bun build.ts src/patteo.tsx dist        # demo data, at /
bun build.ts src/live.tsx dist/live     # real daemon, at /live/
bun serve.ts 8099             # then open http://127.0.0.1:8099/
```

To rebuild from nothing: clone OpenTUI at `v0.9.19`, apply the first patch, run `packages/native/scripts/prepare-zig-deps.sh`, apply `ghostty-wasi-shm.patch` in `zig-deps/ghostty` and the Yoga patch in `zig-deps/yoga`, then run `zig build -Dwasm=true -Doptimize=ReleaseFast` in `packages/native`.
