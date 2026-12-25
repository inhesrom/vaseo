# Tabs, splits and modes

Label: wayfinder:prototype
Type: prototype
Status: resolved
Blocked by: none
Map: ../map.md

## Question

How do tabs, splits, focus and modes behave together?

Build a small logic prototype and push it through awkward cases:

1. Do tabs belong to the workspace, or does each split have its own tab list?
2. What happens to splits when switching workspace, closing the last tab, or archiving a worktree?
3. Which mode does each tab type open in, and is mode remembered per tab?
4. Can one agent or terminal be visible in two splits?
5. How does a split layout collapse to one pane on a narrow screen and come back?

6. When a terminal is open on two devices, which one sets its size, and what does the other show? The daemon keeps one size per terminal (`../research/paseo-client-surface.md`, section 6).

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

Each workspace has a tree of splits and each split has its own tabs. Narrow screens show the focused split and keep the tree.

Detail: [`../spec.md`](../spec.md).
