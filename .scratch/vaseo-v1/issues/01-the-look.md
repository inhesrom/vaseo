# The look

Label: wayfinder:prototype
Type: prototype
Status: resolved
Blocked by: none
Map: ../map.md

## Question

Which version of the soft-panel look should vaseo build, across its main screens?

Mockups in `../prototypes/look/index.html` show three arrangements of the same content: **A Flush** (the approved sketch), **B Cards** (separate panels with gaps) and **C Focus** (thin rail, centred conversation). Each covers agent, split, key popup, picker, pull request, terminal, new worktree and phone screens, in all 15 themes.

Settle:

1. The arrangement, or which parts to combine.
2. How the focused split is marked without border lines.
3. How agent states read at a glance: working, waiting for you, finished, failed.
4. Mode colours and the status bar's contents.
5. How dense conversations and tool calls should be, and how much moves.
6. Which glyphs are safe without a Nerd Font.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

Layout A, with layout C's status strip as the collapsed sidebar. The user never picked a letter; they said the current state "looks fine for now" and asked to proceed.

Detail: [`../spec.md`](../spec.md).
