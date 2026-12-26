# vaseo version 1: spec

Written 2026-12-25. The user approved the proof and asked to start building, with changes to follow. Items marked **(default)** were chosen by the agent to keep moving; the user has not reviewed them one by one, and any can change.

**Built 2026-12-25.** Everything below is in the code. Checked with tests, Chromium, and a throwaway Paseo 0.19.2 daemon. Not yet checked: Safari on a real iPhone (dictation, keyboard, copying), a live agent turn, and a daemon newer than 0.19.2.

## What it is

A vim-style client for Paseo daemons. The same interface runs in a terminal (TypeScript, Bun, OpenTUI, React) and in a browser, where OpenTUI is compiled to WebAssembly. Scope, access and out-of-scope items are in [`map.md`](map.md).

## Look

- Layout A from the mockups: sidebar and tabs run edge to edge, separated by shade. **(default)**
- The sidebar collapses to layout C's strip of status marks. **(default)**
- The focused split uses the main background and an accent bar on its tab. Other splits are dimmed.
- Agent states: spinner working, `▲` waiting for you, `●` finished, `✗` failed, `○` idle. No Nerd Font needed.
- Mode label colours: blue Normal, green Insert, mauve Visual and Space, peach Terminal.

## Tabs and splits (default)

- Each workspace has its own tree of splits. Each split has its own tabs.
- Tab types: agent, terminal, file, diff, pull request.
- Closing a split's last tab closes the split. The last split stays and shows the agent picker.
- One agent or terminal may be open in two splits.
- On a narrow screen the focused split fills the space and every tab joins one strip. The tree is kept and returns when there is room.
- Layout is saved per device.

## Modes and keys (default)

- **Normal** everywhere at first. **Insert** in text fields. **Visual** selects lines to copy. **Terminal** passes keys to the shell. **Command** follows `:`.
- Movement: `j k`, counts, `gg G`, `Ctrl+D Ctrl+U`, `{ }` between messages, `/ n N` search, `]c [c` hunks, `gt gT 3gt` tabs.
- Leaving Terminal mode: `Ctrl+\` then `Ctrl+N`, as in Neovim.
- `Enter` sends from Insert mode. `o` in Normal mode adds a line. `Alt+Enter` and `Ctrl+J` are extras.
- Space menu: `w` windows, `a` agent, `s` search, `g` git, `t` terminal, `r` file tree, `h` hosts, `Space` jump to anything.
- No action may depend only on a `Ctrl`, `Alt` or `Shift+Enter` key.
- Every key can be remapped, with conflicts shown.

## Viewers (default)

- **Files:** tree and fuzzy picker, search within the file, read only. Large and binary files show a notice.
- **Diff:** unified, comparing uncommitted work, branch against base, or both.
- **Pull request:** checks with failures first, reviews, comments, merge state. patteo's existing "create pull request" stays.
- **Search inside files (`Space s g`):** runs `rg` in a terminal tab on the host, because Paseo has no such call.

## Worktrees

- The form asks for host, project, base branch, branch name, agent, agent mode and first message.
- **vaseo never sends `force: true` when archiving.** On daemon 0.19.2 that deletes uncommitted work without warning.
- Before archiving it checks for uncommitted changes and says what will happen. A blocked archive is reported, not hidden.

## Touch

As in the proof: bottom bar, one pane when narrow and two when wide, real text box for messages, swipe and long-press. Copying text by touch is the first addition.

## Web hosting and sign-in (default)

- `vaseo web` serves the app on this machine only. `vaseo web --tailscale` prints the `tailscale serve` commands and runs them only after the user confirms.
- The page and the daemon share one address: `/` for the app, `/ws` for the daemon. This needs no daemon setting changes.
- Passwords are stored per host in the browser, or in a `0600` file in the terminal version. "Forget this device" deletes them.
- Other hosts need their own HTTPS address and must allow the page's address.

## Settings sync (default)

- One chosen host keeps `~/.config/vaseo/sync.json`, with theme, keys, settings and the host list.
- Saves use the daemon's conflict check. The newest change to each setting wins.
- If that host is offline, vaseo uses its local copy.
- Passwords, tabs and splits are never written to it.

## Code

- One package. `src/platform/` holds everything that differs between terminal and browser.
- `src/paseo/` is the only code that uses Paseo's client. Versions are pinned.
- `vendor/opentui-web/` holds the built WebAssembly renderer, its patches and a rebuild script.
- `patteo` stays as a fetch-only remote.

## Build order

1. Foundation: name, upgrades, platform layer, web build.
2. Look and responsive layout.
3. Splits and mixed tabs.
4. Modes, Space menu, remapping.
5. Terminal tabs, worktrees, viewers.
6. Web hosting, sign-in, settings sync.
7. Checks in a terminal, Chromium at desktop and Duo sizes, and then on the user's devices.
