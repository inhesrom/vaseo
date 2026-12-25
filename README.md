# vaseo

A vim-style client for [Paseo](https://paseo.sh) that looks and works the same in a terminal and in a web browser. Private, and early.

It runs on the Paseo daemon you already have, so sessions are shared with the Paseo apps.

## Run it

Needs [Bun](https://bun.sh) 1.4.2 or newer.

```sh
bun install
bun src/index.tsx            # in the terminal
bun run build:web
bun src/index.tsx web        # in a browser, at http://127.0.0.1:8099/
```

Add `?demo` to the address to try it with sample data and no daemon.

### From your phone or another machine

`vaseo web` listens on this machine only. Tailscale can publish it to your tailnet:

```sh
tailscale serve --bg --https=8444 http://127.0.0.1:8099
```

The daemon must accept your machine's `ts.net` name (`daemon.hostnames` in Paseo's config), and should have a password. Turn it off with `tailscale serve --https=8444 off`.

## Work on it

```sh
bun run typecheck
bun test
bun run check:web            # drives the browser version in Chromium
```

- `src/platform/` is everything that differs between terminal and browser.
- `src/paseo/` is the only code that uses Paseo's client.
- `vendor/opentui-web/` is OpenTUI built for the browser, with the patches and a rebuild script.
- The plan and decisions are in [`.scratch/vaseo-v1/`](.scratch/vaseo-v1/map.md). Terms are in [`CONTEXT.md`](CONTEXT.md).

## Credits

vaseo started as a copy of [patteo](https://github.com/achintya-7/patteo) by Achintya (Apache-2.0). The browser renderer builds on work in [BLamy/opentui](https://github.com/BLamy/opentui) (MIT). See [`NOTICE`](NOTICE).
