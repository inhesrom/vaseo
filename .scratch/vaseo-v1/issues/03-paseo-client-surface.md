# Paseo client surface

Label: wayfinder:research
Type: research
Status: claimed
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
