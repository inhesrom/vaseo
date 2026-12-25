# Research: OpenTUI in the browser

Date: 2026-12-26. Ticket: `../issues/02-opentui-in-the-browser.md`.

Tags: **[V]** read directly in source or a first-party page. **[I]** my inference. Nothing was built or run.
Paths starting `blamy/`, `opentui/`, `patteo/` are under `/tmp/grill/`.

## Recommendation

**Port the BLamy fork's WASM layer onto a pinned upstream 0.9.x tag, preferably v0.9.19. Do not build on the fork as it stands, and do not use `opentui-web`.**

- The fork's design fits: it runs the real `CliRenderer` in the page, and the core WASM work is about 2,200 added lines.
- The fork cannot run patteo unchanged. It is on 0.8.0, and patteo uses a Markdown option (`renderBlock`) that arrived in 0.9.0.
- `opentui-web` has no React, renderables or tree-sitter. Its painters are useful as reference only.
- Upstream says browser support is not a focus, so vaseo would own this patch set.

| Judgement | Confidence |
| --- | --- |
| The fork's approach is the best starting point | High |
| It can be ported to 0.9.19 | Medium: Zig changed from 0.16 to 0.17.1 and nobody has published a 0.9 port |
| `@opentui/react` will run in the browser | Medium: no blocker found, but the fork's own site refuses to run it |
| Good enough on an iPhone | Low: no evidence for this stack, and touch input is missing |

**Proof order:** (1) build v0.9.19 to WASM, (2) render one `@opentui/react` component, (3) render patteo's Markdown and terminal pane, (4) test on a real iPhone. If step 1 or 2 fails, use the map's fallback of streaming the real TUI.

## 1. How each builds, loads and paints

| | BLamy fork | opentui-web | Upstream 0.9.19 |
| --- | --- | --- | --- |
| WASM target | `wasm32-wasi`, whole native library | `wasm32-freestanding`, compute subset | None |
| App API | Real `CliRenderer` | Own buffer and layout wrappers | Bun and Node only |
| Painter | ghostty-web | Nine variants | Real terminal |

**BLamy fork**

- [V] `bun run build:wasm` runs `zig build -Dwasm=true` in ReleaseFast (`blamy/packages/core/scripts/build.ts:342-349`). The build is single-threaded and starts from the normal library root (`blamy/packages/native/build.zig:837-870`).
- [V] A separate `Bun.build` step makes the browser bundle and swaps Node built-ins for shims (`blamy/packages/core/scripts/build.ts:423` onward).
- [V] The WASM must be installed before core is imported, because the FFI backend is chosen on first load (`blamy/packages/core/src/browser.ts:1-3`, `blamy/packages/core/src/platform/ffi.ts`, `loadBackend`).
- [V] Each FFI call copies JS views into WASM memory and back (`blamy/packages/core/src/platform/ffi-wasm.ts:1-4`).
- [V] The renderer writes ANSI to a small host interface: size, write, data, resize, and optional key, copy, focus and theme hooks (`blamy/packages/core/src/browser/renderer.ts`, `BrowserTerminalHost`).
- [V] The supplied host uses ghostty-web, which parses the ANSI and draws to a canvas (`blamy/packages/web/src/scripts/browser-terminal-session.ts`; `blamy/packages/web/package.json:44`).
- [I] The interface is small enough that xterm.js or a direct canvas painter could replace ghostty-web without touching core.

**opentui-web**

- [V] It offers ghostty-web, xterm.js, canvas 2D, WebGL2 and WebGPU, most with a worker version. Its author calls it a proof of concept, recommends ghostty for real use, and says the canvas versions lack drag selection ([README](https://github.com/rbbydotdev/opentui-web)).
- [V] Its loader exposes only cell-buffer and edit-buffer functions ([wasm.ts](https://github.com/rbbydotdev/opentui-web/blob/main/packages/opentui-browser/src/wasm.ts)).
- [V] Last push was 2026-05-20, and GitHub detects no licence at the repo root ([API](https://api.github.com/repos/rbbydotdev/opentui-web)). Check licensing before copying code.

## 2. Size of the fork's changes, and carrying them to 0.9.x

[V] The fork is 12 commits ahead and 390 behind; the merge base is `cb3d425` from 2026-10-30 ([compare](https://github.com/BLamy/opentui/compare/anomalyco:main...BLamy:main)).

| Commit | Lines | Needed? |
| --- | --- | --- |
| [`45d6db5`](https://github.com/BLamy/opentui/commit/45d6db50284dfbf6b30d7be2a83bd51102e6add4) WASM build, FFI backend, shims | +2040 / -68 | Yes |
| [`7f477ab`](https://github.com/BLamy/opentui/commit/7f477ab1a5450d6a07997c7a2b847e0e86706a75) core tests against WASM | +23 / -4 | Yes |
| [`17f9f25`](https://github.com/BLamy/opentui/commit/17f9f252b4f14a88006be89145923c810d338843) tree-sitter worker | +120 / -31 | Yes |
| [`9035d16`](https://github.com/BLamy/opentui/commit/9035d16de33475920d4d64f6e9ad48a912dbd470) shim and asset URL fixes | Not measured | Core parts only |
| [`3e1a0e7`](https://github.com/BLamy/opentui/commit/3e1a0e78073543008851b1b92eff6ee60be881a2) open-ink, shared React runtime | +4480 / -322 | Probably not |
| Docs site and CI commits | Not measured | No |

[V] Most of the core change is new files. Edits to existing files are small: `zig.ts` +22/-10, `ffi.ts` +33/-4, `worker.ts` +38/-1, `build.zig` +47/-3 (compare above).

**What makes the port harder**

1. [V] The commit straight after the merge base moved upstream to Zig 0.17 and patched the vendored Ghostty and uucode ([`269db3e`](https://github.com/anomalyco/opentui/commit/269db3ee43519e7a334f8569588d55ffdca9954b)). The fork uses 0.16.0; upstream now needs 0.17.1 (`blamy/.zig-version`, `opentui/.zig-version`).
2. [V] The fork replaces the vendored Zig dependency archive to add a Ghostty WASI patch. [I] That archive must be rebuilt, not merged.
3. [V] 0.9.0 moved Markdown to native code and removed the old input parser ([0.9.0 API diff](https://github.com/anomalyco/opentui/commit/0c48678dddcc6a371c0783f26735f5ed788f8ccb)). [I] New native code needs a fresh check for 64-bit assumptions, threads and 64-bit atomics.
4. [V] The WASM `ptr()` throws for ordinary JS memory (`blamy/packages/core/src/platform/ffi-wasm.ts:306-310`), and there are 64 callback slots (`blamy/packages/native/src/wasm-abi.zig`, `CALLBACK_SLOT_COUNT`). [I] New 0.9 calls that embed JS pointers in structs would fail.

[V] Upstream still has the same seams: one FFI module and one worker module (`opentui/packages/core/src/platform/ffi.ts`, `worker.ts`). [I] The TypeScript side should port easily; the native side holds the risk.

[I] Upkeep is a real cost: upstream went from 0.9.7 to 0.9.19 in four weeks. Pin a version and upgrade on purpose.

## 3. What does and does not work in the browser

The fork's docs claim layout, text, input, selection, scrolling and highlighting work, and list OS processes, SSH, audio output and FFmpeg video as unavailable ([browser page](https://blamy.github.io/opentui/docs/getting-started/browser/)).

| Feature | State | Evidence |
| --- | --- | --- |
| **`@opentui/react`** | **Unproven** | [V] The example runner throws "@opentui/react examples do not run in the browser yet" (`blamy/packages/web/src/scripts/example-runtime.ts:88-89`). JSX demos use open-ink instead. |
| Tree-sitter | Works in fork | [V] Own worker bundle and asset URLs. Default grammars are JS, TS, TSX, Markdown and Zig only. |
| Markdown | Unproven on 0.9 | [V] Fork has the old `marked` version with `renderNode` (`blamy/packages/core/src/renderables/Markdown.ts:118`); patteo passes `renderBlock` (`patteo/src/ui/agent/Markdown.tsx:60`). |
| Mouse | Desktop only | [V] The host listens for mouse and wheel, with no touch or pointer events (`blamy/packages/web/src/scripts/browser-terminal-session.ts:384-390`). |
| Selection | Claimed | [V] Copy goes through `navigator.clipboard`. [I] Test drag carefully: the host sends motion with the `m` suffix, which SGR normally uses for release. |
| Images | Likely coarse blocks | [V] Falls back to blocks without Kitty or Sixel (`blamy/packages/core/src/renderables/Image.ts:20-30`). [I] Whether ghostty-web advertises either is unchecked. |
| Embedded terminals | Compiled in, untested here | [V] Ghostty VT is enabled for WASI (`blamy/packages/native/build.zig:471-472`) and the deployed WASM exports `ot_embedded_terminal_*`. |

**Why React may still work.** [V] `@opentui/react` imports `@opentui/core` statically (`blamy/packages/react/src/reconciler/host-config.ts:1`), but core must load after the WASM. [I] Installing the WASM first, then dynamically importing the whole app against one shared core bundle, should solve this.

**patteo's terminal pane** uses `EmbeddedTerminalRenderable` (`patteo/src/ui/workspace/TerminalPane.tsx:13,78`). [I] In the browser its output is parsed twice: once by Ghostty inside OpenTUI, once by ghostty-web. Test this under heavy output.

**patteo code that needs a browser version [V]:**

- Startup uses `parseArgs`, `process.exit` and `createCliRenderer` (`patteo/src/index.tsx`).
- Settings, themes and hosts use the filesystem (`patteo/src/config/settings.ts`, `hosts.ts`). The fork's `fs` shim finds no files, drops writes, and lacks `readdirSync` and `renameSync`.
- Clipboard uses `Bun.spawn` (`patteo/src/util/clipboard.ts`).

patteo's diff colours come from the daemon, not tree-sitter (`patteo/src/ui/changes/syntax.ts:1-5`), so they need no grammar download.

## 4. iPhone Safari, download size and startup

**iPhone: no evidence for the full stack.**

- [V] The fork's CI runs the core tests against WASM under Bun on Linux, not in a browser ([`7f477ab`](https://github.com/BLamy/opentui/commit/7f477ab1a5450d6a07997c7a2b847e0e86706a75)).
- [V] ghostty-web merged iPhone keyboard support after its author tested on an iPhone ([PR #76](https://github.com/coder/ghostty-web/pull/76)).
- [V] The fork asks for `^0.3.0`, which excludes 0.4.0. The 0.3.0 source has no touch code; [0.4.0](https://github.com/coder/ghostty-web/blob/v0.4.0/lib/terminal.ts) focuses its text area on `touchend`. Use 0.4.0 or later.
- [V] ghostty-web's December input work still says physical iOS keyboards need checking ([#267](https://github.com/coder/ghostty-web/pull/267), [#270](https://github.com/coder/ghostty-web/pull/270)).
- [I] We must write touch scrolling, long-press selection, the key bar and resizing around the on-screen keyboard.

**Size, uncompressed**

| Asset | Bytes | Source |
| --- | --- | --- |
| Fork `opentui.wasm` | About 3.6 MB **[I]** | Estimated from fetching the [deployed file](https://blamy.github.io/opentui/opentui/opentui.wasm) as text; measure it |
| opentui-web WASM (subset) | 302,707 | [GitHub API](https://api.github.com/repos/rbbydotdev/opentui-web/contents/packages/opentui-browser/src) |
| ghostty-web 0.3.0 JS + WASM | 1,213,359 + 415,487 | [jsDelivr](https://data.jsdelivr.com/v1/packages/npm/ghostty-web@0.3.0?structure=flat) |
| web-tree-sitter 0.25.10 WASM | 205,488 | [jsDelivr](https://data.jsdelivr.com/v1/packages/npm/web-tree-sitter@0.25.10?structure=flat) |
| All six default grammars | 4,810,537 | [jsDelivr](https://data.jsdelivr.com/v1/packages/npm/@opentui/core@0.9.19?structure=flat) |

[I] Expect at least 5 MB uncompressed before app code and grammars. Savings to try: ReleaseSmall, compression, long-lived caching, and loading grammars on demand.

**Startup:** no published timing found. [V] The loader downloads the whole WASM file before compiling it (`blamy/packages/core/src/browser/wasm.ts:22-31`). [I] `WebAssembly.compileStreaming` is an easy improvement.

## 5. Is patteo's 0.9.7 patch still needed?

**Yes on 0.9.7 and 0.9.8. Very likely no from 0.9.9.**

- [V] patteo's test says the patch fixes `updateList` reading an item not yet shown while a list streams (`patteo/test/render-regressions.test.tsx:154-155`).
- [V] Upstream describes the same crash, says 0.9.4 to 0.9.8 have it, and fixed it in [PR #2199](https://github.com/anomalyco/opentui/pull/2199). The next release was [v0.9.9](https://github.com/anomalyco/opentui/commit/c93d6f5a57c6d206399d2506aa7e05153b88ffd5).
- [V] In 0.9.19 lists are laid out in one pass after the changed blocks are shown (`opentui/packages/core/src/renderables/Markdown.ts:817-827`).
- [V] 0.9.19 does not have patteo's extra null checks (same file, line 1258). [I] They look like defence against the same bug, but patteo also guards missing `_doc.blocks` entries, which the PR does not mention.

**Action:** move to 0.9.19, delete the patch, and keep patteo's streaming-list test as the check.

## 6. Upstream plans for browser support

**None found, and a maintainer has said no for now.**

- [V] simonklee, 2026-11-01: "Browser execution isn't really a focus". The request was closed as not planned ([#1127](https://github.com/anomalyco/opentui/issues/1127)).
- [V] The roadmap, closed 2026-12-16, has no browser item ([#821](https://github.com/anomalyco/opentui/issues/821)).
- [V] Official runtime docs list Bun and Node only ([runtime support](https://opentui.com/docs/getting-started/runtime-support/)).
- [V] I found two upstream PRs by BLamy, both closed unmerged with empty descriptions ([#867](https://github.com/anomalyco/opentui/pull/867), [#872](https://github.com/anomalyco/opentui/pull/872)). I found no upstream proposal for the current WASM layer.
- [I] Small neutral fixes, such as removing 64-bit assumptions, may be accepted and would shrink our patch.

## Contradictions

- The fork's docs mention "supported React" examples, but its runner rejects `@opentui/react`. I trust the code.
- The fork's README says it tracks 0.8.0, while early commits show 0.6.7 in the lockfile. It was later merged forward, so port from the final tree, not commit by commit.

## Only a hands-on test can answer

1. Does v0.9.19 compile to `wasm32-wasi` with Zig 0.17.1 and the fork's changes?
2. Does `@opentui/react` render, update and take input in a browser?
3. Do native Markdown and `renderBlock` work under WASM, including streamed lists?
4. Do drag selection, copy and wheel scrolling work in Safari and Chrome?
5. Does a busy terminal pane keep up while being parsed twice?
6. On a real iPhone: keyboard, touch scrolling, selection, memory use and recovery after backgrounding.
7. Actual compressed download, cold and warm startup, and typing delay.
8. Does patteo's streaming-list test pass on 0.9.19 without the patch?

Not checked: whether `@getpaseo/client` runs in a browser. The proof depends on it, so confirm it separately.
