# Browser proof

Label: wayfinder:prototype
Type: prototype
Status: open
Blocked by: 02, 03
Map: ../map.md

## Question

Does patteo's real interface run acceptably in a browser against a live daemon?

Build a throwaway page that loads the UI in WebAssembly, signs in to the user's daemon, streams a live conversation and accepts typing. Try it in desktop Chrome and on the user's iPhone in Safari.

Record: whether it renders correctly, typing delay, scrolling with a long conversation, download size, startup time, whether the phone keyboard works, and every change needed to OpenTUI or patteo. Ask the user before any daemon or Tailscale change.

On the iPhone, run the checklist at the end of `../research/browser-input-limits.md`, in a Safari tab and from the home screen. Include dictation.
