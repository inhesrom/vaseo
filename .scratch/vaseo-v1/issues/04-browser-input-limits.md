# Browser input limits

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Map: ../map.md

## Question

Which keys, clipboard actions and touch behaviours can a browser page rely on?

Cover Chrome, Safari and Firefox on macOS, Chrome on Linux, Safari on iPad with a keyboard, and Safari on iPhone, both as a normal tab and installed to the home screen:

1. Shortcuts the browser keeps, such as `Ctrl+W`, `Ctrl+T` and `Ctrl+N`, and whether full screen or an installed app changes that.
2. Clipboard reading and writing, and what needs HTTPS or a tap.
3. Opening the iPhone keyboard on demand, keeping it open while tapping a key bar, and autocorrect or dictation on hidden inputs.
4. Laying out above the on-screen keyboard.
5. Terminal-side equivalents: which key combinations need the Kitty keyboard protocol, and what is lost inside zellij.

## Answer

Findings, sources and device checklist: [`../research/browser-input-limits.md`](../research/browser-input-limits.md). Based on documentation and bug reports; nothing was run on a device.

1. **Shortcuts:** plain keys and Space sequences are the only base that works everywhere. Chrome on Linux keeps `Ctrl+W/T/N` and `Ctrl+Tab` in a normal tab, but releases them to an installed app or in full screen. On a Mac those shortcuts use `Cmd`, so `Ctrl+W/T/N` should reach the page.
2. **Clipboard:** needs HTTPS. Safari and Firefox also need a tap or key press for each copy, and may show a Paste prompt for reads. Copy requests from a remote program will usually be refused.
3. **iPhone keyboard:** opens only from a tap. The key bar must cancel both `pointerdown` and `mousedown`. Dictation replaces text instead of typing it, so the phone composer should be a real text box sent as a whole.
4. **Layout:** size the page from `visualViewport`. The newer `interactive-widget` setting arrived in Safari 27.3 and has a conflicting report.
5. **Terminals:** `Shift+Enter` and `Ctrl+Enter` need the Kitty keyboard protocol and may be lost inside zellij, so neither can be the only way to do something.

**Left for other tickets:** Browser proof runs the iPhone checklist. Key map decides the newline key and whether `Ctrl+W` is an extra.
