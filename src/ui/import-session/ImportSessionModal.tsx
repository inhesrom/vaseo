import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import { selection } from "../../keyboard/commands";
import { stepBy } from "../../keyboard/motions";
import type { RecentSession } from "../../paseo/host-runtime";
import { useApp, useSession } from "../../stores/context";
import { tabsKey } from "../../stores/ui";
import { useTheme } from "../../theme/theme";
import { COMPACT_COLS, TOUCH } from "../../util/touch";
import { Overlay, overlayInner } from "../modals/Overlay";
import { FilterLine, SelectList } from "../modals/SelectList";
import { SpinnerSpan } from "../motion/Motion";
import { workspaceDirectory } from "../sidebar/menu-model";
import { showWorkspace } from "../sidebar/workspace-actions";
import { padEnd, truncate } from "../text";
import { relativeTime } from "../time";
import {
  ALL, emptyReason, FIRST_LIMIT, firstVisible, folderLabel, hasMore, importProviders, importTarget, mergeSessions, nextLimit, sessionKey, sessionPreview, sessionTitle, wrapLines,
  type ImportProvider, type Listing, type Listings,
} from "./model";

/** Long enough that a typed word is one search, short enough to feel live. */
const TYPING_MS = 200;
const WIDTH = 84;
const HEIGHT = 34;

type Item =
  | { kind: "error"; key: string; provider: ImportProvider; lines: string[]; retrying: boolean }
  | { kind: "session"; key: string; session: RecentSession; lines: string[] }
  | { kind: "more"; key: string; loading: boolean };

/** What was found, and what was asked for. */
interface Found {
  cwd?: string;
  query: string;
  lists: Listings;
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Continues a conversation that was started outside Paseo: pick one and it becomes an agent, history and all. */
export function ImportSessionModal({ hostId: wantedHost, newWorkspace }: { hostId?: string; newWorkspace?: boolean }) {
  const t = useTheme();
  const app = useApp();
  const { ui, store, runtimes } = app;
  const { width, height } = useTerminalDimensions();
  // Where it was opened: the workspace on screen can change behind it.
  const [at] = useState(() => {
    const sel = selection({ ui, store });
    const hostId = wantedHost ?? sel.hostId ?? "";
    const workspace = !newWorkspace && sel.hostId === hostId ? sel.workspace : undefined;
    const cwd = (workspace && workspaceDirectory(workspace)) || undefined;
    return { hostId, ...(workspace && cwd ? { workspaceId: workspace.id, cwd } : {}) };
  });
  const host = useSession((s) => s.hosts[at.hostId]);
  const connected = host?.connection.status === "connected";
  const runtime = runtimes.get(at.hostId);

  const [everywhere, setEverywhere] = useState(!at.cwd);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(ALL);
  const [choosing, setChoosing] = useState(false);
  const [providers, setProviders] = useState<ImportProvider[] | null>(null);
  const [found, setFound] = useState<Found>({ query: "", lists: {} });
  const [cursor, setCursor] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const cwd = everywhere ? undefined : at.cwd;

  // ── Asking the host ──
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const readProviders = async () => {
    try {
      const snapshot = await runtime?.providers();
      if (!open.current || !snapshot) return;
      setProviders(importProviders(snapshot));
      setError("");
    } catch (err) {
      if (open.current) setError(reason(err));
    }
  };
  useEffect(() => {
    if (connected && !providers) void readProviders();
  }, [connected]);

  /** The latest request per provider; an answer to an earlier one is dropped. */
  const latest = useRef<Record<string, symbol>>({});
  const ask = (provider: string, limit: number) => {
    if (!runtime) return;
    const ticket = Symbol(provider);
    latest.current[provider] = ticket;
    const put = (change: (was: Listing | undefined) => Listing) => {
      if (open.current && latest.current[provider] === ticket) setFound((f) => ({ ...f, lists: { ...f.lists, [provider]: change(f.lists[provider]) } }));
    };
    // What is there stays on screen until the answer comes, errors too.
    put((was) => ({ entries: [], imported: 0, error: null, limit, ...was, loading: true }));
    runtime.recentSessions({ provider, limit, ...(cwd ? { cwd } : {}), ...(query ? { query } : {}) }).then(
      (r) => put(() => ({ entries: r.sessions, imported: r.imported, error: r.error, limit, loading: false })),
      (err: unknown) => put((was) => ({ entries: [], imported: 0, limit, ...was, error: reason(err), loading: false })),
    );
  };
  useEffect(() => {
    setFound({ ...(cwd ? { cwd } : {}), query, lists: {} });
    setCursor(null);
    for (const p of providers ?? []) ask(p.provider, FIRST_LIMIT);
  }, [providers, cwd, query]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  // ── What there is to show ──
  const inner = overlayInner(WIDTH, width);
  const shown = (providers ?? []).filter((p) => !filter || p.provider === filter);
  const several = (providers?.length ?? 0) > 1;
  const loading = shown.some((p) => found.lists[p.provider]?.loading);
  const sessions = mergeSessions(found.lists, shown);
  const projects = Object.values(host?.projects ?? {}).map((p) => ({ name: p.projectCustomName || p.projectDisplayName, root: p.projectRootPath }));
  const items: Item[] = [
    ...shown.flatMap((provider): Item[] => {
      const l = found.lists[provider.provider];
      return l && l.error !== null ? [{ kind: "error", key: `error\n${provider.provider}`, provider, lines: wrapLines(l.error, inner - 4, 3), retrying: l.loading }] : [];
    }),
    ...sessions.map((session): Item => {
      const preview = sessionPreview(session);
      // A session without a title has its prompt there; once is enough when it fits.
      const same = preview === sessionTitle(session) && [...preview].length < inner - 32;
      // A single folder is not worth naming on every row.
      return { kind: "session", key: sessionKey(session), session, lines: [...(same ? [] : wrapLines(preview, inner - 4, 2)), ...(found.cwd ? [] : [truncate(folderLabel(session.cwd, projects), inner - 4)])] };
    }),
    ...(hasMore(found.lists, shown) ? [{ kind: "more" as const, key: "more", loading }] : []),
  ];
  const errors = items.filter((i) => i.kind === "error").length;
  const chosen = items.findIndex((i) => i.key === cursor);
  // The latest session, unless something else was moved to: retrying is not what most come for.
  const current = chosen >= 0 ? chosen : Math.max(0, sessions.length ? errors : 0);

  // Keys can come faster than React draws.
  const live = useRef({ items, current, typed, found, cwd });
  live.current = { items, current, typed, found, cwd };
  const move = (d: number) => {
    const { items: list, current: from } = live.current;
    if (!list.length) return;
    const to = stepBy(from, d, list.length);
    live.current.current = to;
    setCursor(list[to]!.key);
  };
  const type = (change: (s: string) => string) => {
    live.current.typed = change(live.current.typed);
    setTyped(live.current.typed);
  };

  // ── Doing things ──
  const busy = useRef(false);
  const importOne = async (session: RecentSession) => {
    // The list still answers an earlier search or folder: this may not be what was meant.
    if (busy.current || !runtime || live.current.found.query !== live.current.typed.trim() || live.current.found.cwd !== live.current.cwd) return;
    busy.current = true;
    setImporting(sessionKey(session));
    setError("");
    const title = truncate(sessionTitle(session), 40);
    try {
      const agent = await runtime.importSession(session, importTarget(session.cwd, { ...at, scoped: !!live.current.found.cwd, newWorkspace }));
      // Older daemons may not say where it went; opening the folder finds that workspace.
      const workspaceId = agent.workspaceId ?? (await runtime.openFolder(agent.cwd)).id;
      // Closed meanwhile: whatever is being done now is not interrupted.
      if (!open.current) return ui.actions.toast(`Imported “${title}”`, "success", 8000);
      ui.actions.closeModal();
      showWorkspace(app, at.hostId, workspaceId);
      ui.actions.showTab(tabsKey(at.hostId, workspaceId), agent.id);
      ui.actions.setCursor(`${at.hostId}:ws:${workspaceId}`);
      if (width < COMPACT_COLS && ui.getState().sidebarVisible) ui.actions.toggleSidebar();
      ui.actions.setFocus("composer");
      ui.actions.toast(`Imported “${title}”`, "success");
    } catch (err) {
      const text = `Could not import “${title}”: ${reason(err)}`;
      if (open.current) setError(text);
      else ui.actions.toast(text, "error", 10000);
    } finally {
      busy.current = false;
      if (open.current) setImporting(null);
    }
  };
  const run = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === "session") return void importOne(item.session);
    if (item.kind === "error") {
      if (!item.retrying) ask(item.provider.provider, found.lists[item.provider.provider]?.limit ?? FIRST_LIMIT);
      return;
    }
    if (item.loading) return;
    // Go on from the last one there is, not from below everything that is added.
    setCursor(sessions.length ? sessionKey(sessions.at(-1)!) : null);
    for (const p of shown) {
      const l = found.lists[p.provider];
      if (l && hasMore(found.lists, [p])) ask(p.provider, nextLimit(l.limit));
    }
  };
  const refresh = () => {
    if (!providers) return void readProviders();
    for (const p of providers) ask(p.provider, found.lists[p.provider]?.limit ?? FIRST_LIMIT);
  };
  const toggleScope = () => {
    if (at.cwd) setEverywhere((x) => !x);
  };
  const pick = (id: string) => {
    setFilter(id);
    setCursor(null);
  };
  const cycle = (d: number) => {
    const ids = [ALL, ...(providers ?? []).map((p) => p.provider)];
    if (several) pick(ids[(ids.indexOf(filter) + d + ids.length) % ids.length]!);
  };

  useKeyboard((k) => {
    if (choosing) return;
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.ctrl && k.name === "a") return toggleScope();
    if (k.ctrl && k.name === "r") return refresh();
    if (k.name === "up" || (k.ctrl && k.name === "p")) return move(-1);
    if (k.name === "down" || (k.ctrl && k.name === "n")) return move(1);
    if (k.name === "tab") return move(k.shift ? -1 : 1);
    if (k.name === "pageup") return move(-5);
    if (k.name === "pagedown") return move(5);
    if (k.name === "left") return cycle(-1);
    if (k.name === "right") return cycle(1);
    if (k.name === "return" || k.name === "enter") return run(live.current.items[live.current.current]);
    if (k.name === "backspace") return type((s) => [...s].slice(0, -1).join(""));
    const ch = k.sequence;
    if (ch && [...ch].length === 1 && ch >= " " && !k.ctrl && !k.meta) type((s) => s + ch);
  });

  // ── Drawing ──
  const line = TOUCH ? 2 : 1;
  const content = Math.min(HEIGHT, height - (TOUCH ? 0 : 2)) - 2;
  const errorLines = error ? wrapLines(error, inner, 3) : [];
  const note = !connected ? "This host is not connected."
    : !providers ? (error ? "" : "Looking for agents on this host…")
    : loading && !sessions.length ? (query ? "Searching sessions…" : "Loading recent sessions…")
    : emptyReason(found.lists, providers, filter, found.query) ?? "";
  const above = line + 2 + (several ? line + 1 : 0) + (note ? 2 : 0) + (errorLines.length ? errorLines.length + 1 : 0);
  const view = Math.max(1, content - above);
  const heights = items.map((i, n) => (i.kind === "more" ? line : 1 + i.lines.length) + (i.kind === "error" && n === errors - 1 && n < items.length - 1 ? 1 : 0));
  const first = useRef(0);
  first.current = items.length ? firstVisible(heights, current, view, first.current) : 0;
  let room = view;
  const visible = items.slice(first.current).filter((_, i) => {
    const fits = room > 0;
    room -= heights[first.current + i]!;
    return fits;
  });
  const label = host?.config.label ?? "this host";
  const click = (fn: () => void) => (e: { button: number }) => {
    if (e.button === 0) fn();
  };

  if (choosing) {
    const mark = (on: boolean) => ({ glyph: on ? "●" : "○", color: on ? t.accent : t.subtle });
    return (
      <Overlay title="Sessions of" width={WIDTH} height={20} footer="↑↓ move · ⏎ choose · esc back">
        <SelectList items={[{ id: ALL, label: "All agents", marker: mark(!filter) }, ...(providers ?? []).map((p) => ({ id: p.provider, label: p.label, marker: mark(p.provider === filter) }))]}
          initialId={filter} width={inner} height={Math.min(20, height - 2) - 2} onCancel={() => setChoosing(false)}
          onSelect={(it) => {
            pick(it.id);
            setChoosing(false);
          }} />
      </Overlay>
    );
  }

  const drawItem = (item: Item, i: number) => {
    const n = first.current + i;
    const on = n === current;
    const busyHere = item.kind === "session" && importing === item.key;
    const right = item.kind === "error" ? (item.retrying ? "Retrying…" : "Retry")
      : item.kind === "session" ? (busyHere ? "Importing…" : `${several && !filter && inner >= 50 ? `${item.session.providerLabel} · ` : ""}${relativeTime(item.session.lastActivityAt)}`)
      : "";
    const title = item.kind === "error" ? `Could not load ${item.provider.label} sessions` : item.kind === "session" ? sessionTitle(item.session) : item.loading ? "Loading more…" : "Load more";
    const titleW = Math.max(4, inner - 4 - [...right].length);
    return (
      <box key={item.key} id={`import-${n}`} height={heights[n]} flexShrink={0} flexDirection="column" onMouseDown={click(() => run(item))}>
        <box height={item.kind === "more" ? line : 1 + item.lines.length} flexShrink={0} flexDirection="column" backgroundColor={on ? t.element : undefined}>
          <text wrapMode="none">
            <span fg={t.accent}>{on ? "▌" : " "}</span>
            {busyHere ? <SpinnerSpan color={t.accent} /> : <span fg={item.kind === "error" ? t.error : t.subtle}>{item.kind === "error" ? "!" : item.kind === "more" ? "+" : "○"}</span>}
            <span fg={item.kind === "error" ? t.error : on ? t.text : t.muted} attributes={on ? TextAttributes.BOLD : TextAttributes.NONE}>{` ${padEnd(truncate(title, titleW - 1), titleW)}`}</span>
            <span fg={item.kind === "error" || busyHere ? t.accent : t.subtle}>{right}</span>
          </text>
          {item.kind === "more" ? null : item.lines.map((l, j) => <text key={j} wrapMode="none" fg={t.subtle}>{`   ${l}`}</text>)}
        </box>
      </box>
    );
  };

  return (
    <Overlay title={`Import session${newWorkspace ? " · new workspace" : ""}`} width={WIDTH} height={HEIGHT}
      footer={`⏎ import · ${several ? "←→ agent · " : ""}${at.cwd ? `^A ${everywhere ? "this workspace" : "show all"} · ` : ""}^R refresh · esc close`}>
      <box height={line} flexShrink={0} flexDirection="row" justifyContent="space-between">
        <box flexDirection="row">
          <text wrapMode="none" fg={t.muted}>{cwd ? "This workspace" : truncate(inner < 50 ? label : `Sessions on ${label}`, Math.max(8, inner - 22))}</text>
          {at.cwd ? <box id="import-scope" paddingLeft={2} height={line} onMouseDown={click(toggleScope)}><text wrapMode="none" fg={t.accent}>{everywhere ? "This workspace" : "Show all"}</text></box> : null}
        </box>
        <box id="import-refresh" height={line} width={TOUCH ? 5 : 3} alignItems="flex-end" onMouseDown={click(refresh)}>
          <text wrapMode="none">{loading ? <SpinnerSpan color={t.accent} /> : <span fg={t.muted}>{"↻"}</span>}</text>
        </box>
      </box>
      <FilterLine query={typed} placeholder="Search sessions" />
      {several ? (
        <box id="import-filter" height={line + 1} flexShrink={0} onMouseDown={click(() => setChoosing(true))}>
          <text wrapMode="none">
            <span fg={t.subtle}>{"‹ "}</span>
            <span fg={t.text} attributes={TextAttributes.BOLD}>{filter ? shown[0]?.label ?? filter : "All agents"}</span>
            <span fg={t.subtle}>{" ›▾"}</span>
          </text>
        </box>
      ) : null}
      {errorLines.length ? (
        <box id="import-error" height={errorLines.length + 1} flexShrink={0} flexDirection="column">
          {errorLines.map((l, i) => <text key={i} wrapMode="none" fg={t.error}>{l}</text>)}
        </box>
      ) : null}
      {note ? <box height={2} flexShrink={0}><text wrapMode="none" fg={t.subtle}>{truncate(note, inner)}</text></box> : null}
      <box height={view} flexShrink={0} flexDirection="column" overflow="hidden" onMouseScroll={(e) => move(e.scroll?.direction === "up" ? -1 : 1)}>
        {visible.map(drawItem)}
      </box>
    </Overlay>
  );
}
