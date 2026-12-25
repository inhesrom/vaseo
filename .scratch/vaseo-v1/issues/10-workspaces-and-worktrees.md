# Workspaces and worktrees

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 03
Map: ../map.md

## Question

How does the user create, find and archive work?

Settle the new-workspace form (project, plain checkout or worktree, base branch, naming, first prompt, agent and model), starting from an existing branch or PR, setup-script progress, and what archiving warns about when there is uncommitted or unpushed work. Decide how several hosts appear in the sidebar: one at a time, as in patteo, or all together.

Data-loss rule to settle here: on the 0.19.2 daemon, archiving with `force: true` deletes uncommitted work without warning, and warnings need 0.22.0. Decide whether vaseo checks for changes itself, requires a newer daemon, or never sends `force`. patteo's archive code also misses blocked archives.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

Worktree form as in the mockup. vaseo never sends `force: true`, and checks for uncommitted changes before archiving.

Detail: [`../spec.md`](../spec.md).
