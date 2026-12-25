# Code structure and upstream

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 06, 07
Map: ../map.md

## Question

How is the code divided so that one interface runs in both places?

Settle the boundary between shared UI and each platform (files, clipboard, opening links, processes), the module that holds unsupported Paseo calls, the package layout, which parts of patteo are kept or replaced, how long merging from patteo stays worthwhile, and when the code is renamed to vaseo.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

One package, a platform folder for terminal and browser differences, and `src/paseo/` as the only user of Paseo's client.

Detail: [`../spec.md`](../spec.md).
