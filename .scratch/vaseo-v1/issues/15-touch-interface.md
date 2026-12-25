# Touch interface

Label: wayfinder:prototype
Type: prototype
Status: resolved
Blocked by: none
Map: ../map.md

## Question

How does vaseo work by touch alone, on a phone, a tablet and an iPhone Duo?

The user tried the first browser proof on a phone and called the lack of touch support a problem (2026-12-25). The original "narrow layout plus key bar" was not enough.

A working version is in [`../prototypes/browser/`](../prototypes/browser/README.md#touch-version). Settle:

1. The bottom bar: which destinations, and what sits under More.
2. Which gestures to keep: swipe to scroll, sideways to change pane, long-press for menus.
3. Row height and text size.
4. The message box, which is a real text field rather than part of the terminal grid.
5. Folded shows one pane and unfolded shows two. Is that the right split, and should the fold line up with the divider?
6. Copying text by touch, which the prototype cannot do.
7. How much of this the terminal version shares, since it also gains clickable dialogs and lists.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

The touch version from the proof is the starting design. Copying text by touch comes first among the missing items.

Detail: [`../spec.md`](../spec.md).
