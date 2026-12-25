# Paseo client surface

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Map: ../map.md

## Question

Which `@getpaseo/client` calls does version 1 need, and which are outside the supported API?

Cover agents, live conversations, permissions, terminals, workspaces, worktree create/archive, file listing and reading, diffs, PR status and timeline, and several hosts. For each: the call, whether it is public or `internal/`, and the daemon version or capability it needs.

Also establish:

1. Whether the client package runs unmodified in a browser.
2. What changed between patteo's pinned 0.16.1 and the current release, and what works with the user's daemon at 0.19.2.
3. How password sign-in and allowed origins work for a browser page, including one page connecting to several daemons.
4. What `features.webUi.distDir` serves, and whether vaseo's web files could use it.
5. Whether the daemon offers any place to store client settings.
6. How terminal output, replay and resizing work when two clients watch one terminal.

## Answer

Findings, call table and sources: [`../research/paseo-client-surface.md`](../research/paseo-client-surface.md). Read from source; nothing was run against a daemon.

**Every version 1 feature has a call that the 0.19.2 daemon supports, except searching inside files.** About half are outside Paseo's supported API.

1. **Browser:** the client should run there unmodified. Not yet bundled and tested.
2. **Versions:** pin `@getpaseo/client` and `@getpaseo/protocol` to 0.22.4, and check capability flags rather than version numbers.
3. **Unsupported calls:** live terminal output and resizing, files, diffs, PR data, stopping an agent, and changing a running agent's mode or model.
4. **Sign-in:** one page can connect to several daemons, each with its own password. Each daemon must allow its own `ts.net` name and the page's origin, and needs its own `tailscale serve`.
5. **Hosting:** `features.webUi.distDir` works, but replaces Paseo's own web UI on that daemon.
6. **Settings:** the daemon has no store for them. A small file on one host is the best fit.
7. **Shared terminals:** two clients can watch one terminal, but it has a single size, set by the last client to claim it.
8. **Archiving:** on 0.19.2, `force: true` deletes uncommitted work without warning. Warnings need daemon 0.22.0.

**Added after the report:** a search of Paseo's protocol and client source found calls for searching conversations and GitHub, but none for file contents. The approved `Space s g` key needs another way to work; see File, diff and PR viewers.
