# Map: vaseo v1

Label: wayfinder:map
Tracker: local markdown (`.scratch/vaseo-v1/`). Tickets are `issues/NN-<slug>.md`; findings go in `research/`, mockups and proofs in `prototypes/`.
Charted: 2026-12-25

## Destination

A **decision-complete spec** at `.scratch/vaseo-v1/spec.md` for vaseo version 1: a vim-style client for Paseo daemons whose terminal and web versions share one interface. Someone can build from it without reopening a design question. Building happens after this map, apart from the throwaway proofs its tickets need.

## Notes

**Domain.** TypeScript on Bun, OpenTUI and React, starting from a full copy of `patteo` (Apache-2.0; keep `LICENSE` and `NOTICE`). It talks to Paseo daemons through `@getpaseo/client`. Vocabulary is in [`CONTEXT.md`](../../CONTEXT.md).

**Skills to consult.** `/grilling` and `/domain-modeling` for grilling tickets, `/prototype` for prototype tickets, `/research` for research tickets.

**Settled before charting.** These came out of the first grilling session. They frame every ticket and are not reopened without the user:

- **Daemon:** use the existing Paseo daemons. Sessions are shared with the Paseo apps. No fork and no daemon of our own.
- **Web client:** run the same UI inside the browser through WebAssembly. Prove it first. If the proof fails, stream the real TUI from the host.
- **Layout:** sidebar, tabs and splits. Any tab can be an agent, terminal, file, diff or pull request.
- **Keys:** Neovim modes with a Space leader and a key popup. Every key can be remapped.
- **Look:** soft filled panels, few borders, coloured edge bars. Catppuccin Mocha by default, patteo's 15 themes, plus custom themes.
- **Touch:** everything must work by touch alone on phones, tablets and the iPhone Duo. One pane when narrow, two when there is room, with a real text box for messages. *Changed 2026-12-25 after the user tried the first proof; it replaces "narrow layout plus key bar".* Details: [Touch interface](issues/15-touch-interface.md).
- **Access:** HTTPS on the tailnet only, through `tailscale serve`. The daemon password is entered once per host per device, with a "forget this device" action.
- **Sync:** settings, theme, keys and host list follow the user. Tabs, splits and passwords stay on each device.
- **Version 1 scope:** agents, terminal tabs, creating and archiving worktrees, file viewer, diff viewer, PR viewer, several hosts, themes. The same set in both clients.

**Defaults assumed, open to challenge in the relevant ticket:**

- The composer has basic vim editing, and `Enter` sends from Insert mode.
- Paseo calls outside its supported SDK live in one module, with versions pinned.
- `patteo` stays as a fetch-only Git remote, and its fixes are merged by hand.
- Actions that need the local machine, such as opening VS Code, exist only in the TUI client.

**User's existing habits to respect.** Neovim leader is Space (`<leader>aa` launch agent, `<leader>as` sessions, `<leader>sf` files, `<leader>sg` grep, `<leader>r` file tree). AeroSpace owns almost every `Alt` combination on the Mac, and zellij uses `Ctrl+P/T/N/S/H/G`, so defaults must not depend on either.

**Do not** change the live Paseo daemon or Tailscale settings without asking the user.

## Decisions so far

<!-- one line per resolved ticket: gist, then link -->

- [OpenTUI in the browser](issues/02-opentui-in-the-browser.md): possible, by moving a community fork's WebAssembly layer onto OpenTUI 0.9.19. React support and iPhone are unproven, upstream has no plans to help, and vaseo would maintain the layer.
- [Paseo client surface](issues/03-paseo-client-surface.md): the user's daemon version supports everything in version 1 except searching inside files, though about half the calls are unsupported by Paseo. Pin client 0.22.4. Each host needs its own HTTPS address and must allow the page's origin. Forced archiving can delete uncommitted work.
- [Browser input limits](issues/04-browser-input-limits.md): only plain keys and Space sequences work everywhere, so `Ctrl`, `Alt` and `Shift+Enter` bindings can only be extras. Copying needs HTTPS and usually a tap. The phone composer should be a real text box, because dictation breaks keystroke input.

## Not yet specified

- **Working offline and reconnecting:** what stays readable when a host drops, and how the UI shows it. Depends on the web route.
- **Notifications:** how a waiting agent gets attention (terminal bell, desktop notification, browser push). Browser options depend on the web route.
- **Performance targets:** startup time, typing delay and long-conversation limits. Needs numbers from the proof.
- **Staying in step with Paseo:** vaseo should check capability flags rather than version numbers. Still open: the oldest daemon supported, and what the user sees when a feature is missing.
- **Distribution:** how vaseo is installed and updated on each machine, and how the web files reach each daemon.
- **Test strategy:** how the two clients are checked for matching behaviour.
- **Build sequence:** the order of milestones after the spec is locked.

## Out of scope

- **Our own daemon, or a fork of Paseo's.** Paseo already provides agents, worktrees, terminals and sign-in.
- **Commit, push, merge and PR-comment screens.** Version 1 does these in a terminal tab.
- **Editing files in the viewer.** Use a terminal tab.
- **Schedules, voice and plugins.** Paseo features left out of version 1.
- **Native iPhone or desktop apps.** The web client covers phones.
- **Access from outside the tailnet.** No Funnel, public hosting or relay.
