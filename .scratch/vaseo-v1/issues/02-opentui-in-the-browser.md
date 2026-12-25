# OpenTUI in the browser

Label: wayfinder:research
Type: research
Status: claimed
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
