# Browser proof

Label: wayfinder:prototype
Type: prototype
Status: resolved
Blocked by: 02, 03
Map: ../map.md

## Question

Does patteo's real interface run acceptably in a browser against a live daemon?

Build a throwaway page that loads the UI in WebAssembly, signs in to the user's daemon, streams a live conversation and accepts typing. Try it in desktop Chrome and on the user's iPhone in Safari.

Record: whether it renders correctly, typing delay, scrolling with a long conversation, download size, startup time, whether the phone keyboard works, and every change needed to OpenTUI or patteo. Ask the user before any daemon or Tailscale change.

On the iPhone, run the checklist at the end of `../research/browser-input-limits.md`, in a Safari tab and from the home screen. Include dictation.

Work in this order, and stop at the first step that cannot be made to work:

1. Build OpenTUI 0.9.19 to WebAssembly with the fork's changes. Needs Zig 0.17.1 and Bun, neither of which was on the user's PATH at charting.
2. Render one `@opentui/react` component and give it input.
3. Render patteo's streaming Markdown and its terminal pane.
4. Connect to the daemon, then test on the iPhone.

If step 1 or 2 fails, go straight to Web route verdict with streaming as the expected answer. Details: `../research/opentui-in-the-browser.md`.

Use `@getpaseo/client` 0.22.4. Before connecting, ask the user to approve any `daemon.hostnames`, allowed-origin or `tailscale serve` change the test page needs, and note the version the running daemon reports. Load WebAssembly from bytes, because the daemon serves `.wasm` with the wrong type.

## Comments

**2026-12-25: steps 1 to 3 pass; step 4 is waiting for the user.** Results, screenshots and code: [`../prototypes/browser/README.md`](../prototypes/browser/README.md).

- The two biggest unknowns are settled: OpenTUI 0.9.19 builds to WebAssembly, and `@opentui/react` runs in a browser. patteo's source needed no changes.
- Still unknown: feel in a real browser, Safari, the iPhone, and a live daemon.
- Proposed step 4 setup, needing approval: one `tailscale serve` HTTPS port on the Mac mini, with `/` going to the proof page and `/ws` to the daemon. Page and daemon then share an address already in `daemon.hostnames`, so the daemon's settings should not need to change. Confirm that `tailscale serve` keeps the `Host` header.
- The user has Zen (Firefox-based) and Safari on this Mac, not Chrome. Test those.

**2026-12-25: step 4 address is up, with the user's approval.** `https://mac-mini.tailce0ee2.ts.net:8444` is tailnet only: `/` is the demo, `/live/` signs in to the daemon, `/ws` goes to the daemon. No daemon settings changed. The daemon accepted the page's origin and refused an unrelated one, so `tailscale serve` keeps the `Host` header.

Remove it after testing: `tailscale serve --https=8444 off`.

**2026-12-25: first user feedback, and a touch version.** The user reached the pages, said it was a good start, and said it was not touch friendly. A touch version is now at the same address. Still needed from a real device: typing feel, dictation, keyboard behaviour, a signed-in session, and Safari. Touch design moved to [Touch interface](15-touch-interface.md).

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

Passed in Chromium on the Mac at desktop and iPhone Duo sizes. The user opened the pages, found the first version a good start, and after the touch version said "looks fine for now". Safari, dictation, typing feel and a signed-in session were not reported on individually, so they stay as checks for the build.

Detail: [`../spec.md`](../spec.md).
