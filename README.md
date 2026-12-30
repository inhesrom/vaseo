# vaseo

A vim-style client for [Paseo](https://paseo.sh) that looks and works the same in a terminal and in a web browser. Private, and early.

It runs on the Paseo daemon you already have, so sessions are shared with the Paseo apps.

## Install it

For macOS and Linux (glibc), x64 and arm64. The repository is private, so `curl` needs a GitHub token that can read it; `gh auth token` prints one.

```sh
export GH_TOKEN="$(gh auth token)"
curl -fsSL -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github.raw" \
  https://api.github.com/repos/inhesrom/vaseo/contents/install.sh | sh
```

This puts `vaseo` in `~/.local/bin` and the web client in `~/.local/share/vaseo`. To upgrade, run `vaseo update` (it finds the token the same way) and restart vaseo; versions before that command upgrade by running the installer again. Add `-s -- --version 0.1.0` after `sh` to pick a version, or `-s -- --help` for the rest.

## Run it from source

Needs [Bun](https://bun.sh) 1.4.2 or newer.

```sh
bun install
bun src/index.tsx            # in the terminal
bun run build:web
bun src/index.tsx web        # in a browser, at http://127.0.0.1:8099/
```

Add `?demo` to the address to try it with sample data and no daemon.

### From your phone or another machine

`vaseo web` listens on this machine only. To publish it to your tailnet, not the internet:

```sh
bun src/index.tsx web --tailscale 8444   # shows the command and asks first
```

The daemon must accept your machine's `ts.net` name (`daemon.hostnames` in Paseo's config), and should have a password. Turn it off with `tailscale serve --https=8444 off`.

## Use it

Keys follow Neovim. The line above the status bar shows what the keys do in the pane you are in (turn it off with Settings, Appearance, Key hints). `Space` opens a popup of what comes next, and `?` lists everything, and typing there filters it. A click focuses any pane, and opens a link in a conversation: a web address in your browser, a workspace file in a tab, at its line if the link has one. In Normal mode the green cursor line shows where you are in a conversation, file, diff or pull request, and moves as in vim.

| Keys | Do |
| --- | --- |
| `Tab` / `Shift+Tab` | Next / previous pane. While writing a message, `Shift+Tab` changes the agent's mode instead |
| `Space Space` | Jump to any workspace, agent, terminal or file |
| `Space a a` / `Space a s` | New agent / open another agent |
| `I` or `Space a i` | Import a session that was started outside Paseo |
| `Space s f` / `Space s g` / `/` | Find a file / search inside files / search this tab |
| `Space w v` / `Space w s` | Split side by side / one above the other |
| `+`, then `n` / `t` / `f` | New tab: agent / terminal / file |
| `Space o`, or `s` in the sidebar | Group workspaces by project, by status, or not at all |
| In the sidebar | `x` hides a workspace, `U` lists the hidden ones, `u` unhides one. `r` marks as read, `R` as unread. `c` renames. `m` has the rest, with the same keys |
| `Space b r`, or right-click a tab | Rename an agent or terminal |
| `Space u` | How much of each subscription is used, and when it resets |
| `Space h h` | Edit hosts: add, change address, name or password, reconnect, remove, switch |
| `gt` `gT` `3gt` | Change tabs |
| `N` or `Space n` / `A` | New workspace / add a folder |
| `Space g d` / `Space g p` / `Space g w` | Changes / pull request / new worktree |
| `5j` `2k` `10G` | A number repeats a move, in lists too |
| In a file | Read-only, with vim's keys: `w b e` `0 ^ $` `f t ;` `{ }` `H M L` `zz` `*`, `v` and `V` to select, `yy` or `y` and a move to copy. Long lines scroll sideways with `Shift+←` `Shift+→`, `zh` `zl`, a trackpad or `Shift` and the wheel; in a diff they wrap. `:q` or `x` closes it |
| `i`, `Esc` | Write a message / back to Normal mode |
| `/`, `Tab` | In a message: vaseo's commands and the agent's own commands and skills / complete one. In the middle of a message, its skills |
| `F2`, or `Ctrl+\` then `Ctrl+N` | Leave a terminal |

- The sidebar lists the workspaces of every host together; a project that is on several hosts is shown once. Opening a workspace makes its host the active one. Add a folder (`A`) starts on the active host; `↑` `↓` there choose another, such as the machine you are on.
- Set up Paseo on this machine, in the hosts list (`Space h h`) while Paseo does not answer here, installs it with npm and starts it. It shows the commands and asks first, and never uses `sudo`. It needs Node.js 22.16 or newer. Paseo then runs until the machine restarts. The web client cannot do this.
- New workspace (`N`, or `+` in the sidebar) takes a project, a folder or a repository to clone, on any host. A host that is not connected is listed too, with what it needs; The machine vaseo runs on is always among them, as `local`, and vaseo can set Paseo up there. It works in a new worktree from a branch or pull request, an existing worktree, or the project directory, and starts an agent, a terminal or nothing. A project that is not on the chosen host is cloned there first. Searching GitHub and pull requests needs a signed-in `gh` on that host; `owner/name` and git addresses can always be typed.
- Import session lists the conversations that Claude Code, Codex and the other agents keep on the host and that are not in Paseo yet: those of this workspace's folder, or of every folder with `^A`. Type to search titles and prompts, `←` `→` to see one agent's, `^R` to look again. `Enter` makes the session an agent with its history, in the workspace of its folder; from New workspace (`^O`) it gets a new workspace. An agent whose list cannot be read says why, and `Enter` on it tries again.
- A new agent tab starts with the model and thinking level last used in that workspace. `←` and `→` change them.
- Images in a conversation are drawn with Kitty or Sixel graphics where the terminal has them, and with coloured blocks elsewhere. Click or tap one to see it larger. Remote images stay links, so an answer cannot make vaseo contact a server.
- Next to an agent's model is how much of the subscription it runs on is used, such as `5h 34%  wk 78%`. The host has to have usage turned on in Paseo.
- Markdown and HTML files open as the document they describe; `r` switches to the source and back. In a diff or the Changes list, `o` opens a changed Markdown file that way.
- `o` opens an HTML file as the real page, also from a diff or the Changes list. In a terminal that is your browser, where the page's scripts run. The web client shows it without scripts or anything from the network, because it shares an address with your daemon.
- Read marks and names are the daemon's, so the Paseo apps show them too. Hiding is only on this device.
- Code blocks have a copy button in their top right corner. It copies the code as written, not as wrapped on screen.
- The files panel starts open. Close and open it with its arrow or `C`; each device remembers.
- After `/clear` the conversation starts on an empty screen, here and after a restart. The daemon keeps the earlier messages: Settings, Appearance, Clear screen on /clear shows them again.
- Drag a tab along the bar to put it somewhere else; hold it at `‹` or `›` to go past the tabs that do not fit. Each device keeps its own order.
- Closing an agent's tab (`x`) archives the agent, as in Paseo, and asks first while it is working. A subagent's or terminal's tab is only hidden on this device, and what is in it keeps running. To stop an agent's turn, press `^X`, type `/stop`, or click `■ stop` next to what it is doing.
- Archived agents are deleted for good after 7 days, whichever app archived them. Settings, Agents changes the number of days, or keeps them. vaseo does this while it is open, and on each host only after you have agreed once with `Space a D`. The session files that Claude Code and the others keep themselves stay.
- Paseo sends at most 2 MB of changes for a whole comparison. vaseo works out the diffs of the files after that from the file and the branch's commits, and says so when it cannot.
- Change any key under Settings, Keyboard. It warns when a key is already taken.
- Archiving a worktree never uses force, and asks again when there is uncommitted work.
- Theme, keys, settings and the host list follow you through `~/.config/vaseo/sync.json` on one host. Passwords, tabs and splits stay on each device.
- Text size in the browser: `Space -` and `Space =`, or Settings, Appearance. Each device keeps its own.
- On a phone: tap, swipe between panes, hold a message to copy it, and use the bottom bar for the rest.

## Work on it

```sh
bun run typecheck
bun test
bun run check:web            # drives the browser version in Chromium

# Against a real but throwaway Paseo daemon, never your own:
E2E_URL=ws://127.0.0.1:6799/ws E2E_PASSWORD=… bun scripts/e2e-daemon.ts
E2E_URL=ws://127.0.0.1:6799/ws E2E_PASSWORD=… node scripts/e2e-web.mjs
```

To release, set `version` in `package.json`, commit, and push a matching tag (`v0.1.0`). GitHub Actions builds, tries each platform, and publishes. When no runner is free for a platform, it tries again by itself.

- `src/platform/` is everything that differs between terminal and browser.
- `src/paseo/` is the only code that uses Paseo's client.
- `vendor/opentui-web/` is OpenTUI built for the browser, with the patches and a rebuild script.
- The plan and decisions are in [`.scratch/vaseo-v1/`](.scratch/vaseo-v1/map.md). Terms are in [`CONTEXT.md`](CONTEXT.md).

## Credits

vaseo started as a copy of [patteo](https://github.com/achintya-7/patteo) by Achintya (Apache-2.0). The browser renderer builds on work in [BLamy/opentui](https://github.com/BLamy/opentui) (MIT).

vaseo is an independent project, not affiliated with or endorsed by Paseo or patteo. It is under the [Apache License 2.0](LICENSE); see [`NOTICE`](NOTICE), and [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt) for the software it includes. After changing a dependency, update that file with `bun run licenses`.

### Files that came from patteo

Files changed from patteo start with a "Modified from patteo" line. Keep it while any of patteo's code is left in the file, however much has changed: a heavily edited file is still based on the original, and Apache-2.0 has no percentage after which it stops being so.

Remove the line only when the file has been rewritten and nothing of the original is left. To check:

1. List the lines the file still shares with the original (`5740b56` is the last patteo commit vaseo started from). If the file has moved, use its old path in the first half:

   ```sh
   git show 5740b56:src/ui/text.ts | grep -Fx -f - src/ui/text.ts | grep '[[:alnum:]]'
   ```

   Imports and one-line idioms that anyone would write the same way do not matter. Anything else does.
2. If nothing that matters is left, read the two side by side. Renamed variables, reordered code or a line-by-line translation still count as patteo's, and the command does not see them. If in doubt, keep the line.
3. Remove the line in a commit of its own that says the file was rewritten.

When you move patteo's code into a new file, add the line there too. Leave credits to Paseo in place under the same rule, and keep patteo's part of `NOTICE` for as long as any of its code is in vaseo.

A file with nothing of patteo's or anyone else's in it belongs to vaseo's authors. It needs no header, and is under vaseo's Apache-2.0 license like the rest.
