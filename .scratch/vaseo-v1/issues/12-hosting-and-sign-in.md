# Hosting and sign-in

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 03, 06
Map: ../map.md

## Question

How does a browser reach vaseo and sign in to each host securely?

Settle what serves the web files, the `tailscale serve` setup and whether vaseo automates it, and how one HTTPS page connects to several daemons. Decide how the password is stored in the browser and in the TUI, how "forget this device" works, and what a lost phone can reach. Keep it proportionate: tailnet only, one user.

Known (`../research/paseo-client-surface.md`, sections 3 and 4):

- `features.webUi.distDir` would replace Paseo's web UI on that daemon. A separate local web server behind `tailscale serve` would not.
- Every daemon needs its own HTTPS address, its `ts.net` name allowed, and the page's origin allowed.
- "Forget this device" can only delete vaseo's stored password. To cut off a lost phone, remove it from the tailnet or change the daemon password.

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

A `vaseo web` command, with the page and daemon sharing one tailnet HTTPS address. Passwords are remembered per host and can be forgotten.

Detail: [`../spec.md`](../spec.md).
