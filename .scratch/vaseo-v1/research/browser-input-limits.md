# Research: browser input limits

Checked against sources available in late December 2026 (Safari 27.3, Chrome 159, Firefox 162). Nothing here was run on a device.

Labels: **[D]** documented by a spec, vendor page or browser source. **[R]** reported by a bug or another project. **[I]** my inference.

## Summary

Unmodified keys are the only safe base, so Space leader sequences suit every client. In a normal tab on Linux, Chrome keeps `Ctrl+W/T/N` and `Ctrl+Tab`; an installed Chrome app or full screen releases them. On a Mac those shortcuts use `Cmd`, so `Ctrl+letter` is mostly free. On iPhone, open the keyboard from a tap, cancel both `pointerdown` and `mousedown` on the key bar, and treat text input as edits, not keystrokes.

## Practical rules

### Default keys

1. Make every action reachable by Space sequences in Normal mode, using plain letters, digits and `Esc`. **[I]**
2. Never make these the only route to an action **[I]**, from the table and sections 1 and 5:
   - `Ctrl+W/T/N`, their Shift forms, `Ctrl+Tab`, `Ctrl+PageUp/PageDown`: taken in Linux Chrome tabs.
   - Any `Cmd` or `Alt` combination: browser on Mac and iPad, AeroSpace on this Mac.
   - `Ctrl+P/T/N/S/H/G`: used by zellij, per `map.md`.
   - `Shift+Enter`, `Ctrl+Enter`, `Ctrl+Shift+letter`, `Alt+Shift+letter`: unreliable in terminals, worse in zellij.
   - `Ctrl+I`, `Ctrl+M`, `Ctrl+[`: same bytes as Tab, Enter and Esc without the Kitty protocol.
3. Use `<leader>w` for windows instead of vim's `Ctrl+W`. Allow `Ctrl+W` as an extra where it arrives. **[I]**
4. `Enter` sends in Insert mode. Give newline a plain route as well: `o` in Normal mode, and a key bar button. **[I]**
5. `Ctrl+D/U/F/B/R/O/L/V` can be extras. The page must call `preventDefault()` on Linux, where some open browser features. **[I]**
6. In terminal tabs, offer "send key" for `Ctrl+W/T/N`, and suggest installing the app in Chrome on Linux. **[I]**
7. Have the remapping screen warn when a chosen key is reserved in the current browser. **[I]**

### Phone key bar

1. Include `Esc`, `Tab`, sticky `Ctrl`, arrows, Space leader, newline, Paste, and show/hide keyboard. **[I]**
2. Call `preventDefault()` on both `pointerdown` and `mousedown`. Act on `click` or `pointerup`. (Section 3)
3. Send bar keys straight to the app. Do not create fake keyboard events or move focus. **[I]**
4. Call `textarea.focus()` synchronously inside the tap, before any `await`. **[I]**
5. Keep the textarea inside the visible area. Hide it with transparent colours, not `opacity: 0` or an off-screen position. (Section 3)
6. Use a real multi-line `<textarea>` for the phone composer, and send its value as a whole. Do not turn it into keystrokes. **[I]**
7. Paste must be its own button, because reading the clipboard can show a system prompt. (Section 2)

## Shortcuts by browser

"Yes" means the page receives the key and can cancel the browser action.

| Shortcut | Chrome Linux, tab | Chrome Linux, installed or full screen | Chrome Mac, tab | Firefox Mac, tab | Safari Mac, tab | Safari iPad, keyboard |
|---|---|---|---|---|---|---|
| Letters, Space, digits | Yes [I] | Yes [I] | Yes [I] | Yes [I] | Yes [I] | Yes with focus; test |
| `Esc` | Yes [I] | Installed yes; full screen needs keyboard lock [D] | Yes [I] | Yes [I] | Yes [I] | Test |
| `Ctrl+W/T/N` | **No** [D] | Yes [D] | Yes [I] | Yes [I] | Yes [I] | Test |
| `Ctrl+Shift+W/T/N` | **No** [D] | Yes [D] | Yes [I] | Yes [I] | Yes [I] | Test |
| `Cmd+W/T/N` | n/a | n/a | **No** [D] | **No** [D] | **No** [R] | **Assume no**; test |
| `Ctrl+Tab` | **No** [D] | Yes [D] | **No** [D] | **No** [R] | Assume no; test | Assume no; test |
| `Ctrl+PageUp/PageDown` | **No** [D] | Yes [D] | **No** [D] | **No** [D] | Test | Test |
| `Ctrl+F/P/S/L/R/K/J/H/U/D` | Yes, must cancel [D] | Yes, must cancel [D] | Yes [I] | Yes [I] | Yes [I] | Test |
| `Alt+1..9` | Yes, must cancel [D] | Yes, must cancel [D] | AeroSpace | AeroSpace | AeroSpace | Test |
| `Cmd+C/V` | n/a | n/a | Use copy and paste events | Same | Same | Same |
| `Cmd+Tab`, `Cmd+Space`, Globe keys | n/a | n/a | **No** (OS) | **No** (OS) | **No** (OS) | **No** (OS) |

Main sources: Chrome [accelerator table](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/accelerator_table.cc) and [command controller](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/browser_command_controller.cc); Firefox [key set](https://github.com/mozilla-firefox/firefox/blob/main/browser/base/content/browser-sets.inc.xhtml); [Fullscreen issue 260](https://github.com/whatwg/fullscreen/issues/260). iPhone has no column: these keys matter only with a paired keyboard, so apply the iPad column and test.

## 1. Shortcuts the browser keeps

**Chrome**
- [D] The reserved commands are close tab or window, new tab, window or incognito window, restore tab, next or previous tab, and quit. ([source](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/accelerator_table.cc))
- [D] In app windows, "no keys are reserved". In full screen, everything except the full-screen and quit commands goes to the page. On a Mac this depends on the toolbar being hidden. ([source](https://github.com/chromium/chromium/blob/main/chrome/browser/ui/browser_command_controller.cc))
- [R] VS Code uses this: its installed web app handles `Ctrl+W` and `Ctrl+N`. ([PR 164981](https://github.com/microsoft/vscode/pull/164981))

**Firefox**
- [D] New window, new tab, close, private window and quit are marked `reserved="true"`. Find, print, save and reload are not. ([source](https://github.com/mozilla-firefox/firefox/blob/main/browser/base/content/browser-sets.inc.xhtml))
- [D] The reserved entries use the `accel` modifier, which that file's comments show as `Cmd` on Mac. [I] So `Ctrl+W/T/N` should reach the page on a Mac.
- [D] Tab switching with `Ctrl+PageUp/PageDown` ignores the page's `preventDefault()`. ([bug 1008772](https://bugzilla.mozilla.org/show_bug.cgi?id=1008772))
- [D] Desktop Firefox needs an extension to install web apps. ([MDN](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Installing))

**Safari on Mac**
- [R] The page cannot catch `Cmd+T` in a tab but can in full screen, and Chrome behaves the same. ([issue 260](https://github.com/whatwg/fullscreen/issues/260))
- [D] WebKit itself offers key combinations to the page first. ([WebViewImpl.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/mac/WebViewImpl.mm)) [I] The tab limit therefore comes from the Safari app.
- [D] Apple's list for Dock web apps does not say whether a page can take `Cmd+W`. ([Apple](https://support.apple.com/guide/safari/keyboard-and-other-shortcuts-for-web-apps-ibrw3ceda9e7/mac)) Test it.
- [R] `Ctrl+Cmd+N/T/W` reached the page in Chrome 156 and Safari 27.2 on macOS 27.2. ([Hermes PR](https://github.com/NousResearch/hermes-agent/pull/145572)) A possible optional Mac binding.

**Full screen and keyboard lock**
- [D] `requestFullscreen({ keyboardLock: "browser" })` is in the Fullscreen standard, Safari 26.4 and Firefox 151. ([spec PR](https://github.com/whatwg/fullscreen/pull/232), [Safari](https://developer.apple.com/documentation/safari-release-notes/safari-26_4-release-notes), [Firefox](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/151))
- [D] Chrome's older `navigator.keyboard.lock()` works only in full screen started by the page. ([Chrome](https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock))
- [D] With the lock, a short `Esc` reaches the page and a long press leaves full screen. ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen), [spec PR](https://github.com/whatwg/fullscreen/pull/232)) [I] Without it, `Esc` leaves full screen, which breaks vim use.
- [R] iPhone Safari has no full screen for ordinary page elements. ([bug 206854](https://bugs.webkit.org/show_bug.cgi?id=206854))

**iPad with a keyboard**
- [D] Apple lists `Cmd+W`, `Cmd+M`, `Cmd+Tab`, `Cmd+Space` and Globe combinations as system-wide shortcuts. ([Apple](https://support.apple.com/en-us/102393))
- [R] code-server says its home-screen app can use `Cmd+W`, but lists `Cmd+N` as opening a browser window. ([docs](https://coder.com/docs/code-server/ipad))
- [R] Safari reports `Ctrl+C` as key code 13 (Enter) on iPad and iPhone hardware keyboards. xterm.js has a workaround marked for 7.0.0. ([issue 5721](https://github.com/xtermjs/xterm.js/issues/5721)) [I] Read `key`, `code` and `ctrlKey`, never `keyCode` alone.
- [R] Some Apple keyboards lack `Esc`; users remap another key. ([code-server](https://coder.com/docs/code-server/ipad)) [I] Offer an on-screen `Esc` on iPad too.

## 2. Clipboard

| | Chrome | Safari and Firefox |
|---|---|---|
| Needs HTTPS | Yes [D] | Yes [D] |
| Write text | User action, or `clipboard-write` permission [D] | User action every time [D] |
| Read text | Permission prompt, then remembered [D] | User action, then a small "Paste" button; skipped for text copied from the same site [D] |

Source: [MDN Clipboard API](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API). WebKit gives the same rules and says tapping elsewhere rejects the read. ([WebKit](https://webkit.org/blog/10855/async-clipboard-api/))

- [D] `Cmd+V` or the system Paste command counts as consent in Safari. ([WebKit](https://webkit.org/blog/10855/async-clipboard-api/)) [I] Handle the `paste` event first; use `readText()` only for the Paste button.
- [D] Safari 27.2 and 27.3 each fixed clipboard calls failing on the first attempt. ([27.2](https://developer.apple.com/documentation/safari-release-notes/safari-27_2-release-notes), [27.3](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)) [I] Keep a retry path.
- [R] Safari rejected `readText()` after a press longer than about 750 ms on iOS 16.4. ([bug 258068](https://bugs.webkit.org/show_bug.cgi?id=258068)) [I] Do not put Paste behind a long press.
- [I] Copy requests from a remote program (OSC 52) arrive without a tap, so Safari and Firefox will usually refuse them. Show a "Copy" button instead.
- [I] `tailscale serve` over HTTPS meets the secure requirement; plain HTTP to a tailnet address does not.

## 3. iPhone keyboard, key bar and text correction

**Opening it**
- [D] By default WebKit shows the keyboard for a focused field when the user is interacting, or when focus moves while the keyboard is already up. `inputmode="none"` suppresses it. ([WKContentViewInteraction.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/ios/WKContentViewInteraction.mm)) [I] It cannot open on page load or when an agent starts waiting.
- [R] A textarea at `left: -9999px` did not open the keyboard, and `opacity: 0` blocked the Paste menu. ([wterm issue 32](https://github.com/vercel-labs/wterm/issues/32))
- [R] iOS 18 had a bug where installed apps showed no keyboard at all. ([bug 279904](https://bugs.webkit.org/show_bug.cgi?id=279904)) Test installed mode separately.

**Keeping it open**
- [D] Safari 27 fixed `preventDefault()` on `pointerdown` not stopping `mousedown` on iOS. ([release notes](https://developer.apple.com/documentation/safari-release-notes/safari-27-release-notes)) [R] A second report followed in October 2026, also marked fixed. ([bug 329600](https://bugs.webkit.org/show_bug.cgi?id=329600))
- [R] Base UI hit the same focus loss on iOS 26.4 and later, and fixed it by cancelling both events. ([PR 4578](https://github.com/mui/base-ui/pull/4578))

**Autocorrect and dictation**
- [D] WebKit turns `autocorrect="off"` into the system "no autocorrection" setting, and turns off smart quotes when spell checking is off. ([source](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/ios/WKContentViewInteraction.mm)) xterm.js sets `autocorrect`, `autocapitalize`, `autocomplete` and `spellcheck` off. ([source](https://github.com/xtermjs/xterm.js/blob/master/src/browser/CoreBrowserTerminal.ts))
- [I] Those attributes do not turn off dictation.
- [R] Dictation sends `insertText` events that replace a selected range, not new characters. Treating them as typing repeats the text. ([gmux PR 20](https://github.com/gmuxapp/gmux/pull/20))
- [R] xterm.js still has this open: dictating one sentence produced repeated fragments, while a plain `<textarea>` got it right. ([issue 6078](https://github.com/xtermjs/xterm.js/issues/6078))
- [R] Cancelling every `keydown` also breaks hold-to-delete on iOS. ([wterm issue 32](https://github.com/vercel-labs/wterm/issues/32))
- [R] gmux's EditContext replacement was called "pretty broken" by its author. ([issue 215](https://github.com/gmuxapp/gmux/issues/215)) Avoid it for version 1.
- [I] For terminal tabs, compare the textarea before and after each `input` event, then send deletions plus the changed text.
- [R] ghostty-web merged iPhone keyboard support, but a tester said Android only opened the keyboard. ([PR 76](https://github.com/coder/ghostty-web/pull/76))

## 4. Layout above the keyboard

- [D] Safari 27.3 (14 December 2026) added `interactive-widget`. `resizes-content` shrinks the layout and lifts bottom-fixed items; the default, `resizes-visual`, covers them. ([WebKit](https://webkit.org/blog/18661/webkit-features-for-safari-27-3/))
- [R] A beta tester said `resizes-content` left the input hidden. No reply confirms a fix. ([bug 259770](https://bugs.webkit.org/show_bug.cgi?id=259770))
- [D] `visualViewport` gives the visible `height` and `offsetTop`, with `resize` and `scroll` events. ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport))
- [D] The VirtualKeyboard API is still only a request in WebKit's tracker. ([bug 230225](https://bugs.webkit.org/show_bug.cgi?id=230225)) Do not rely on it.
- [R] On iOS 27.2, an installed app stayed about 50 px short and scrolled after the keyboard closed, until force-quit. ([bug 329518](https://bugs.webkit.org/show_bug.cgi?id=329518))

**Suggested layout [I]:** set `interactive-widget=resizes-content`. Size one root element from `visualViewport.height`, offset it by `offsetTop`, and update on both events. Put the key bar in normal flow at the bottom of that root, not `position: fixed`. Recalculate terminal rows once the size settles. Keep input text at 16 px or more, a common way to avoid focus zoom (not verified here).

## 5. Terminal equivalents

**What needs the Kitty protocol** ([spec](https://sw.kovidgoyal.net/kitty/keyboard-protocol/))

| Keys | Without it [D] |
|---|---|
| `Shift+Enter`, `Ctrl+Enter` | Same as Enter |
| `Ctrl+I`, `Ctrl+M`, `Ctrl+[` | Same as Tab, Enter, Esc |
| `Ctrl+Shift+letter` | Often the same as `Ctrl+letter` |
| `Esc` alone | Told apart from sequences by timing |
| `Cmd` (super) combinations, key release | Not available |

- [D] Supported by Ghostty, kitty, WezTerm, Alacritty, iTerm2, foot and others. ([spec](https://sw.kovidgoyal.net/kitty/keyboard-protocol/)) xterm.js merged it for 7.0.0. ([PR 5600](https://github.com/xtermjs/xterm.js/pull/5600))
- [D] OpenTUI reports whether a key came from the `kitty` or `raw` path and can detect zellij. ([keys](https://opentui.com/docs/core-concepts/keyboard/), [capabilities](https://opentui.com/docs/reference/terminal-capabilities/)) [I] Use both to hide key hints that will not work.

**What zellij loses**
- [D] `support_kitty_keyboard_protocol` is on by default when the outer terminal supports it. ([options](https://zellij.dev/documentation/options.html))
- [R] Its maintainer says zellij implements only the first level, "disambiguate escape codes". ([issue 3789](https://github.com/zellij-org/zellij/issues/3789)) [I] So no key-release events or alternate-key reports.
- [R] In zellij 0.45.1 with Ghostty, `Shift+Enter` and `Ctrl+Enter` became plain Enter in a pane that had not requested the protocol. An older comment says they worked inside Neovim, which can request it. ([issue 3540](https://github.com/zellij-org/zellij/issues/3540)) [I] They may work if vaseo requests the protocol; test it.
- [R] `Alt+Shift+key` arrives as `Alt+key` in panes that have not requested the protocol. ([issue 5191](https://github.com/zellij-org/zellij/issues/5191))
- [D] zellij's "Unlock-First" preset leaves only `Ctrl+G` to enter its modes. ([presets](https://zellij.dev/documentation/keybinding-presets.html)) Optional advice for users, not something vaseo should require.
- [D] Clipboard writes through OSC 52 work; reads return empty by default since 0.45.0. ([compatibility](https://zellij.dev/documentation/compatibility.html)) [I] Rely on the terminal's own paste.

## Conflicting evidence

- **Safari `Cmd` keys:** WebKit passes them to the page first, yet testers cannot catch `Cmd+T` in a tab. Follow the testers.
- **`pointerdown` on iOS:** listed as fixed in Safari 27, then reported again in October 2026. Cancelling both events covers either case.
- **`resizes-content`:** Apple says it works in 27.3; a beta tester disagreed. Keep the `visualViewport` fallback.

## Must be checked on a real iPhone or iPad

Run each in a Safari tab **and** from the home screen, on the user's iOS version.

1. Key bar taps keep the keyboard open, including fast repeats and sticky `Ctrl`.
2. One tap opens the keyboard from closed, and again after switching apps.
3. Dictation, predictive text, swipe typing, accents and hold-to-delete, in both the composer and a terminal tab.
4. The key bar sits directly above the keyboard, and the layout recovers after closing it and after rotation.
5. The Paste button prompt, long-press Paste, and copying agent output.
6. iPad keyboard: `Esc`, `Ctrl+C`, `Ctrl+W/T/N`, `Ctrl+Tab`, `Cmd+W/T/N`, arrows and key repeat.
7. iPad full screen: whether `keyboardLock` works and whether `Esc` stays in the page.
8. iPad with a keyboard attached: whether the key bar still has a sensible position.

Also untested, on a computer: `Cmd+W` in a Safari Dock app, `Ctrl+Tab` in a Safari tab, `Ctrl+W/T/N` in Mac Firefox, and `Shift+Enter` in vaseo inside zellij.
