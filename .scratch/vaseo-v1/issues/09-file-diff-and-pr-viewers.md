# File, diff and PR viewers

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 01, 03
Map: ../map.md

## Question

What exactly does each viewer do in version 1?

1. **Files:** tree or picker first, search, very large and binary files, images, live updates.
2. **Diff:** unified or side by side, what is compared (uncommitted, branch against base, one commit), moving between files and hunks, sending lines to an agent.
3. **PR:** checks, reviews and comments shown, and how a failing check is opened.
4. patteo can already create a pull request. Keep that, or remove it to match the version 1 scope?

5. **Searching file contents (`Space s g`):** Paseo has no call for this. Choose between running `rg` in a terminal tab on the host, a small helper on each host, or leaving it out of version 1.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

Read-only viewers with a unified diff. patteo's "create pull request" stays. `Space s g` runs `rg` in a terminal tab.

Detail: [`../spec.md`](../spec.md).
