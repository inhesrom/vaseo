# OpenTUI in the browser

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Map: ../map.md

## Question

What would it take to run an OpenTUI 0.9.x React app inside a browser, and which starting point is best?

Compare the `BLamy/opentui` fork (WASM build, based on 0.8.0), `rbbydotdev/opentui-web`, and porting the WASM changes onto upstream `anomalyco/opentui`. Answer from source:

1. How each builds and loads the WASM renderer, and what paints the cells (Ghostty, xterm.js, canvas).
2. The size and nature of the fork's changes, and how hard they are to carry forward to 0.9.x.
3. What does not work in the browser: tree-sitter, markdown, selection, mouse, images, embedded terminals.
4. Evidence for iPhone Safari support, plus download size and startup cost.
5. Whether patteo's `patches/@opentui%2Fcore@0.9.7.patch` is still needed.
6. Any upstream plans for official browser support.

## Answer

Findings and sources: [`../research/opentui-in-the-browser.md`](../research/opentui-in-the-browser.md). Read from source; nothing was built or run.

**Best starting point:** move the BLamy fork's WebAssembly layer onto a pinned upstream release, preferably 0.9.19. The fork itself is on 0.8.0 and cannot run patteo unchanged. `opentui-web` covers too little.

1. **Painting:** the fork runs OpenTUI's real renderer in the page, and ghostty-web draws the result.
2. **Porting:** the core change is about 2,200 added lines. The hard part is native code, because upstream moved from Zig 0.16 to 0.17.1 just after the fork's last sync.
3. **Gaps:** `@opentui/react`, which patteo is built on, is unproven in the browser, and the fork's own site refuses to run it. Touch input is missing. Files, clipboard and process calls need browser versions.
4. **iPhone:** no evidence that the full stack works. Expect at least 5 MB before compression, without app code or grammars.
5. **patteo's patch:** very likely unnecessary from 0.9.9. Keep its streaming-list test as the check.
6. **Upstream:** a maintainer said browser use "isn't really a focus", so vaseo would maintain this layer.

**Left for other tickets:** Browser proof tests the port in steps. Web route verdict weighs the upkeep.
