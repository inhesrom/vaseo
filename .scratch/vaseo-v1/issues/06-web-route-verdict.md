# Web route verdict

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 05
Map: ../map.md

## Question

Given the proof, does the web client run in the browser or stream the real TUI?

Agree what counts as passing, then decide. If it passes, decide who maintains the renderer changes and how they follow upstream. If it fails, decide where the streamed TUI runs, and what that does to sign-in, phone layout and per-device tabs.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

Run the interface in the browser. vaseo maintains the OpenTUI WebAssembly patches, pinned to 0.9.19, and upgrades on purpose. Streaming the TUI remains the fallback if Safari has a blocking problem.

Detail: [`../spec.md`](../spec.md).
