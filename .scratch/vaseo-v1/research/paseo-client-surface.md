# Research: Paseo client surface

Answers [issue 03](../issues/03-paseo-client-surface.md). Nothing was run: this comes from reading source, npm metadata and docs.

**Citations.** `core:N`, `sdk:N` and other `file:N` references are lines in the clone at `/tmp/grill/paseo`. The clone is ahead of npm 0.22.4 although its `package.json` says 0.22.4, so anything version-sensitive was checked against the release tags and cites those.

- `core` = `packages/client/src/daemon-client-core.ts`; `sdk` = `packages/client/src/index.ts`
- `T22`, `T19`, `T16` = `https://github.com/getpaseo/paseo/blob/v0.22.4/`, `.../v0.19.2/`, `.../v0.16.1/`

## Main conclusions

1. **The public SDK covers about half of version 1.** Agents, conversations, permissions, workspaces and worktree create/archive are public. Live terminal output, terminal resize, files, diffs, PR data, interrupting an agent, and changing a running agent's mode or model are internal only.
2. **Pin `@getpaseo/client` and `@getpaseo/protocol` to exactly 0.22.4.** The 0.19.2 daemon source supports every call in the table below. The one gap is archive warnings, which need daemon 0.22.0.
3. **The client should run unmodified in a browser.** The package says so, its core has no Node imports, and Paseo's own web app uses it. A real browser bundle is untested.
4. **One page can connect to several daemons,** with one client and one password per daemon. Each daemon must accept its own `Host` name and the page's origin.
5. **`features.webUi.distDir` can serve vaseo's files,** but it replaces Paseo's web UI on that daemon. `.wasm` files get the wrong MIME type.
6. **The daemon has no client-settings store.** The best workaround is a small file on one host, written through the internal file calls.
7. **Two clients can watch one terminal.** Each gets its own replay and live output, but the terminal has one size, set by the last client to claim it.
8. **Do not design around device keys or invitations yet.** They are in the clone and the docs, but not in the 0.22.4 client or daemon.

## Calls version 1 needs

"0.19.2" says whether that daemon's source supports the call. Flags are advertised in [T19 websocket-server.ts](https://github.com/getpaseo/paseo/blob/v0.19.2/packages/server/src/server/websocket-server.ts); the version that added each flag comes from the `COMPAT` comments in [T22 messages.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/protocol/src/messages.ts). "None found" means I saw no flag check in the client.

| Feature | Call | Public? | Daemon needs | 0.19.2 |
|---|---|---|---|---|
| Connect | `createPaseoClient(config)` (`sdk:834`) | Public | Password if set | Yes |
| Daemon version and capabilities | `getLastServerInfoMessage()` | **Internal** | None | Yes |
| List and watch agents | `agents.list({ subscribe: {} })` | Public | `ownedSubscriptions` for independent filters | Yes |
| Create agent | `workspaces.ref(id).agents.create()` | Public | None found | Yes |
| Send, archive | `agents.ref(id).send()` (`sdk:626`), `.archive()` | Public | Queueing: `nonAgentMessageQueue`, 0.18.2 | Yes |
| Interrupt agent | `cancelAgent()` (`core:5448`) | **Internal** | None found | Yes |
| Change mode or model | `setAgentMode()` (`core:5486`), `setAgentModel()` (`core:5519`) | **Internal** | None found | Yes |
| Conversation history | `agents.ref(id).timeline.refetch()` | Public | `wholeTurnTimeline` for whole turns | Yes |
| Live conversation | `agents.ref(id).timeline.subscribe()` | Public | Rewind events: 0.18.0 | Yes |
| Answer permission | `agents.ref(id).respondToPermission()` | Public | None found | Yes |
| List and watch workspaces | `workspaces.list({ subscribe: {} })` | Public | `ownedSubscriptions` | Yes |
| Create worktree | `workspaces.create({ source: { kind: "worktree", ... } })` | Public | Branching off a PR: `worktreeRefActions`, after 0.16.2 | Yes |
| Archive worktree | `workspaces.ref(id).archive({ force })` (`sdk:340`) | Public | Warnings: `workspaceArchiveWarnings`, 0.22.0 | **Works, without warnings** (point 2) |
| Create, list, type into, kill terminal | `terminals.*` (`terminals/index.ts:64-80`) | Public | `workspaceTerminals` | Yes |
| Live terminal output | `observeTerminal()` (`core:8932`) | **Internal** | `terminal-restore-modes`, 0.1.81 | Yes |
| Resize terminal | `sendTerminalInput(id, { type: "resize", ... })` (`core:9011`) | **Internal** | `terminal-size-ownership`, 0.2.6 | Yes |
| Watch terminal list | `observeTerminals()` | **Internal** | `terminalCollection` when no `cwd` is given | Yes |
| List directory | `listDirectory()` (`core:6795`) | **Internal** | None found | Yes |
| Find file by name | `getDirectorySuggestions({ includeFiles })` (`core:6737`) | **Internal** | None found | Yes |
| Read file | `readFile()` (`core:6869`) | **Internal** | None found | Yes |
| Watch file | `observeFile()` (`core:6888`) | **Internal** | None found | Yes |
| One-off diff | `getCheckoutDiff()` (`core:6126`) | **Internal** | `checkoutDiffAll` for mode `all` | Yes |
| Live diff | `observeDiff()` (`core:6142`) | **Internal** | `diffSubscription`; older daemons get a fallback | Yes |
| PR status and checks | `checkoutPrStatus()` (`core:6442`) | **Internal** | None found | Yes |
| PR reviews and comments | `pullRequestTimeline()` (`core:6453`) | **Internal** | Needs PR number, repo owner and repo name | Yes |
| Several hosts, direct | One client per daemon | Public | Origin and hostname settings, point 3 | Yes |
| Several hosts, through one daemon | `hosts.client(serverId)` (`packages/client/src/hosts/index.ts`) | Public | `connectedHosts` | Yes |

- **"Internal" is Paseo's own word.** The [package README](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/client/README.md) calls the package root the supported API and `internal/*` "unsupported implementation details".
- **How to reach both.** `createPaseoClient` hides its `DaemonClient`. patteo builds a `DaemonClient` from `internal/daemon-client` and passes it to the public `createPaseoApi` (`sdk:895`), which gives one connection with both surfaces (`src/paseo/host-runtime.ts`, `createClient`).
- **Better `@` file completion.** patteo walks the tree one directory at a time (`mentionFiles`). `getDirectorySuggestions` searches on the daemon instead.
- **File names only.** I did not look for a call that searches file contents.

## 1. Browser use

**Verified**
- The README says the client needs a WebSocket and that modern browsers provide one ([README, Runtime](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/client/README.md)). The SDK docs page lists Node 22 as a requirement (`public-docs/sdk/index.md`), so the two disagree.
- The published 0.22.4 core has no `node:` or `ws` import and loads relay encryption only when used ([unpkg](https://unpkg.com/@getpaseo/client@0.22.4/dist/daemon-client-core.js)).
- The default connection uses the global `WebSocket` with no custom headers (`daemon-client-websocket-transport.ts`, `defaultWebSocketFactory`).
- Paseo's app uses this client on the web, with a browser compression codec ([T22 frame-codecs.web.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/app/src/runtime/frame-codecs.web.ts)).
- Node-only code sits behind the separate `./node` exports (`packages/client/package.json`).

**For vaseo**
- Compression is optional. Pass the codec from `createWebDeflateRawCodec()` in `@getpaseo/protocol/web-frame-codec` as `frameCodecs`. It can return nothing in browsers without support. It needs daemon 0.20.0, so it does nothing on 0.19.2.
- `createPaseoClient` always reports itself as `cli` (`sdk:840`). Building `DaemonClient` directly allows `clientType: "browser"`.

**Inferred:** `bun build --target browser` should work. I checked the core file's imports, not every dependency.

## 2. Versions: 0.16.1, 0.19.2 and 0.22.4

npm dates: 0.16.1 on 2026-11-17, 0.19.2 on 2026-12-05, 0.22.4 on 2026-12-23 ([registry](https://registry.npmjs.org/@getpaseo%2fclient)).

| Added in | Change that matters here |
|---|---|
| 0.17.2 | Clearer rules for sending while an agent is working |
| 0.18.0 | Rewind arrives as its own event; provider switching; terminal colour ownership |
| 0.18.2 | Queue a message behind a running turn |
| 0.20.0 | Compressed frames; more detailed sign-in refusals |
| 0.21.0 | `waiting` workspace status; list of archived workspaces |
| 0.22.0 | Archive warnings with `force`; workspaces without a project |

Sources: `packages/protocol/src/client-capabilities.ts` and T22 messages.ts. This is a selection, not a full changelog review.

**Package shape:** 0.22.4 adds `./node/lean` and `./internal/daemon-client-core`. The `internal/daemon-client` path patteo imports is still there ([T16 package.json](https://github.com/getpaseo/paseo/blob/v0.16.1/packages/client/package.json)).

**Compatibility policy:** messages must parse in both directions, and new features are switched on by flags (`docs/protocol-compatibility.md`). By that policy, a 0.22.4 client works with a 0.19.2 daemon.

**Archiving is the behaviour to design around:**
- **0.19.2, no `force`:** the workspace is archived. If its worktree has uncommitted changes, the folder stays and the reply carries `directoryLeftBehind` ([archive service](https://github.com/getpaseo/paseo/blob/v0.19.2/packages/server/src/server/workspace-archive-service.ts), [worktree.ts](https://github.com/getpaseo/paseo/blob/v0.19.2/packages/server/src/utils/worktree.ts)).
- **0.19.2, `force: true`:** the uncommitted work is deleted with no warning first.
- **0.22.0 and later:** warnings block the archive and nothing changes, but only if the client advertises `workspaceArchiveWarnings`. `createPaseoClient` does; a bare `DaemonClient` does not (`packages/client/src/connection/index.ts`).
- **Trap in patteo's code:** `archiveWorkspace` checks only `result.error`, then removes the workspace from view. The SDK reports a blocked archive through `archivedAt: null` and `warnings`, so vaseo must check both.

**Also change:** patteo hard-codes `SUPPORTED_DAEMON_MINOR = "0.16"`. Check capability flags instead of version numbers.

## 3. Password sign-in and allowed origins

**Password, verified for 0.19.2 and 0.22.4 except where noted**
- The client sends the password in its first message (`hello.auth`). If the password has only token-safe characters, it also goes in the WebSocket subprotocol as `paseo.bearer.<password>` (`core`, `chooseConnectionAuth`).
- A wrong or missing password closes the socket with code 4401. The client reports `password_required` or `incorrect_password`.
- 0.22.4 limits repeated attempts ([T22 auth.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/auth.ts)). I saw no such limit in the 0.19.2 code.
- `/api/status` needs an `Authorization` header when a password is set. patteo's `fetchServerInfo` sends none, so it would get 401. Use `getLastServerInfoMessage()`.
- In 0.22.4 the client must keep the password to reconnect. "Forget this device" therefore means deleting vaseo's stored copy; the daemon has nothing to revoke.

**Two separate checks on every connection** ([T22 websocket-server.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/websocket-server.ts), `verifyWsUpgrade`):

| Check | Accepted by default | Setting |
|---|---|---|
| `Host` header | `localhost`, `*.localhost`, any IP address | `daemon.hostnames` |
| `Origin` header | Same origin as the daemon, its localhost addresses, `paseo://app` | `daemon.cors.allowedOrigins` or `PASEO_CORS_ORIGINS` |

Failing either gives HTTP 403. The same origin rule covers HTTP requests. A connection with no `Origin` header, which is what I expect from the TUI, faces only the first check.

**Setup for one page and several daemons**
1. Every daemon adds its own `*.ts.net` name to `daemon.hostnames`. Default rules reject it ([T22 hostnames.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/hostnames.ts)).
2. Every daemon other than the one serving the page adds that page's exact origin, such as `https://mac.example.ts.net`, to `daemon.cors.allowedOrigins`.
3. If vaseo is opened from several hosts, each daemon lists every other host's origin.
4. An HTTPS page must use `wss://` for every daemon, so each needs its own `tailscale serve`.

Both settings have live-update handlers in [bootstrap.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/bootstrap.ts). The web UI docs still say to restart after changing `hostnames`.

**Alternative: go through one daemon.** `hosts.client(serverId)` reaches other daemons over one connection, so the page needs one origin and one password. It returns only the public API, so files, diffs and live terminals would need `internal/hosts` as well. It also makes one daemon a point of failure.

**Not released:** device keys, invitations and `client.access` are in the clone (`sdk:813-816`), but not in the [0.22.4 SDK](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/client/src/index.ts) or its daemon's sign-in code. The 0.22.4 docs already describe them.

## 4. What `features.webUi.distDir` serves

**Verified** (`packages/server/src/server/web-ui.ts`; 0.19.2 matches except where noted)
- It serves one folder at the daemon's root, before password checks. The default folder is Paseo's bundled web app. A relative path resolves from the Paseo home folder ([T22 config.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/config.ts)).
- `features.webUi.enabled` must also be true; it is off by default.
- Unknown paths return `index.html`. `/api`, `/mcp` and `/public` are reserved, plus `/_internal` in 0.22.4 (`web-ui.ts:6-7`).
- The daemon adds `window.__PASEO_INITIAL_DAEMON_CONNECTION__` to `index.html` with the address, TLS flag and host name. vaseo can use it to find its first host.
- Ready-made `.br` and `.gz` files are served when present.

**vaseo can use it, with these limits**
- **It replaces Paseo's web UI** on that daemon, because there is only one folder.
- **`.wasm` is served as `application/octet-stream`** (`web-ui.ts:25-48`). `WebAssembly.instantiateStreaming` requires `application/wasm`, so load the bytes and call `WebAssembly.instantiate`.
- **This code sets no cross-origin isolation headers,** so WebAssembly threads that need `SharedArrayBuffer` will not work.
- **Long-term caching needs a hex hash of 16 or more characters** in the file name (`web-ui.ts:50-54`). Other files are rechecked on each load.
- Changing the folder needs a daemon restart (inferred: the path is read once at startup).

**Alternative (inferred):** `tailscale serve` can proxy a separate local web server, which keeps Paseo's web UI and allows any headers. On its own port, that page has a different origin, so every daemon must allow it. Mounted as a path beside the daemon, it would share the daemon's origin.

## 5. Storing client settings on the daemon

**I found no general store** in the 0.22.4 protocol. What exists:

| Option | Fit |
|---|---|
| File on one host, through `writeFile()` (`core:6924`) | **Best fit.** Internal |
| Workspace or agent `setMetadata()` | Public, but tied to one workspace or agent and meant for plugins |
| `config.patch()` | Public, but it is the daemon's own config, not a place for client data |
| A vaseo plugin on each daemon | Possible, but adds something to install. Not investigated |

**File route, verified in 0.19.2** ([service.ts](https://github.com/getpaseo/paseo/blob/v0.19.2/packages/server/src/server/file-explorer/service.ts)): writes are limited to 1 MiB, go through a temporary file, and return `conflict` if the file changed since it was read. `observeFile` can report changes made by another device. Clients can use ordinary files outside the Paseo home folder (`public-docs/security/index.md`).

**Limits:** `writeFile` must be given the current file's modified time, so the first save needs `createFileEntry`. Something must also choose which host holds the file. Never store passwords in it.

## 6. Two clients watching one terminal

**Verified** (`packages/server/src/terminal/terminal-session-controller.ts`, `terminal-size-ownership.ts`; the size code is identical in 0.19.2)

- **Output:** each viewer has its own subscription and gets the live output. Input from either goes to the same shell, with no lock.
- **Replay:** a new viewer gets `begin`, `data`, `end`, then live output. `begin` carries the terminal's current rows and columns. The default is a full replay; `live` and `visible-snapshot` are also available. The daemon keeps 10,000 lines of history ([T22 terminal.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/terminal/terminal.ts)).
- **Slow viewers:** a viewer that falls too far behind gets a fresh, shorter replay (up to 500 history lines) in place of the output it missed. Clear the screen on every `begin`, not only the first.
- **Failed replay:** if more than 4 MiB arrives during a replay, that viewer is detached with an error and must attach again. `terminal_stream_exit` with an `error` means the viewing failed, not that the shell ended.
- **Size:** there is one size per terminal.
  - `intent: "claim"` takes ownership and resizes.
  - `intent: "update"` works only for the current owner and is otherwise ignored, with no reply.
  - Leaving out `intent` counts as a claim.
- **Reconnecting:** ownership belongs to the connection, so a reconnected client must claim again.

**What Paseo's app does:** it claims the size, then subscribes ([terminal-stream-controller.ts](https://github.com/getpaseo/paseo/blob/v0.22.4/packages/app/src/terminal/runtime/terminal-stream-controller.ts)).

**Recommended for vaseo (my inference)**
- Claim when a terminal tab gains focus, and send `update` for later size changes. patteo sends `claim` on every resize, so a background window could take the size from the one in use.
- A viewer that does not own the size should draw at the size from `begin` and crop or scroll.
- I found no message telling viewers that another client resized the terminal. Until tested, assume a non-owner must attach again to learn the new size.

## Needs a live test

1. Which version the running daemon reports. 0.19.2 is the CLI version; the daemon may differ.
2. Whether 0.22.4 bundles with Bun and connects from Safari on iPhone and from Chrome.
3. Whether `tailscale serve` keeps the original `Host` header and sends `X-Forwarded-Proto: https`. Paseo's docs recommend this setup but do not confirm either.
4. Whether a page on one `ts.net` host can reach a second daemon after the two settings change, and whether browsers show a local-network permission prompt.
5. Whether settings changes apply without a restart on 0.19.2.
6. What a non-owning viewer sees when the other client resizes, especially in full-screen programs such as Neovim.
7. Whether patteo's code typechecks against 0.22.4. I confirmed the calls in the table, not every call patteo makes.
8. Archiving a throwaway worktree with uncommitted changes on the real daemon.
