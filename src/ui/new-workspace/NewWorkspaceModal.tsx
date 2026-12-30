import { TextAttributes, type TextareaRenderable } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PullRequest } from "../../paseo/host-runtime";
import { useApp, useSession, useSettings, useUi } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { COMPACT_COLS, TOUCH } from "../../util/touch";
import { modelLabel, normalizeModels, usableProviders, type ModelList, type ProviderInfo } from "../modals/simple";
import { stepThinking, thinkingLevel } from "../modals/thinking";
import { Overlay, overlayInner } from "../modals/Overlay";
import { SelectList, type ListItem } from "../modals/SelectList";
import { WorkingLine } from "../motion/Motion";
import { BAR } from "../soft";
import { hostNeed, savedHosts, thisMachine } from "../local-setup/this-machine";
import { padEnd, truncate } from "../text";
import { FolderPicker } from "./FolderPicker";
import {
  asRepository, branchName, hostChoices, hostProblem, makePlan, projectChoices, repoLabel, rowsFor, situation, takenBy, usualFolder, workInChoices,
  type Form, type OpenWith, type RowId, type Source, type Worktree, type WorkIn,
} from "./model";
import { loadedHosts } from "./open";
import { submit } from "./run";

type Picker = "project" | "folder" | "repo" | "into" | "host" | "existing" | "start" | "agent" | "model" | "mode" | "thinking";
/** Rows that open a list, which typing searches. */
const LISTS: Partial<Record<RowId, Picker>> = { project: "project", host: "host", into: "into", existing: "existing", start: "start", agent: "agent", model: "model", mode: "mode", thinking: "thinking" };
const LABELS: Record<RowId, string> = {
  project: "Project", host: "Host", into: "Clone into", workIn: "Work in", existing: "Worktree", start: "From", branch: "Branch", name: "Branch name",
  open: "Open with", agent: "Agent", model: "Model", mode: "Agent mode", thinking: "Thinking", message: "First message", create: "",
};
const WORK_IN: Record<WorkIn, string> = { worktree: "new worktree", directory: "project directory", existing: "existing worktree" };
const OPEN: Record<OpenWith, string> = { agent: "agent", terminal: "terminal", nothing: "nothing" };
const TITLES: Record<Picker, string> = {
  project: "Project", folder: "Add a folder", repo: "Clone a repository", into: "Clone into", host: "Host", existing: "Worktree", start: "Start from", agent: "Agent", model: "Model", mode: "Agent mode", thinking: "Thinking",
};
const EVERY_MS = 1500;
const TYPING_MS = 250;
/** Longest remark after a row's value. */
const NOTE = 38;

interface Refs {
  key: string;
  branches: { name: string; remote: boolean }[];
  main?: string;
  pulls: PullRequest[];
  problem?: string;
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One form for a new workspace: which project, on which host, in which checkout, and what starts there. */
export function NewWorkspaceModal({ pick, quick }: { pick?: "project" | "folder"; quick?: boolean }) {
  const t = useTheme();
  const app = useApp();
  const { ui, store, runtimes } = app;
  const { width, height } = useTerminalDimensions();
  const session = useSession((s) => s);
  const memory = useUi((s) => s.workspaceMemory);
  const draft = useUi((s) => s.newWorkspace);
  const defaults = useSettings((s) => s.settings.agentDefaults);
  const [picker, setPicker] = useState<{ kind: Picker; query?: string; /** Where the folder is, until it is chosen. */ hostId?: string } | null>(pick ? { kind: pick } : null);
  const [row, setRow] = useState<RowId>("project");
  const [refs, setRefs] = useState<Refs | null>(null);
  const [worktrees, setWorktrees] = useState<{ key: string; list: Worktree[] }>({ key: "", list: [] });
  const [providers, setProviders] = useState<{ hostId: string; list: ProviderInfo[] | null; problem?: string }>({ hostId: "", list: null });
  const [catalog, setCatalog] = useState<{ key: string; models: ModelList } | null>(null);
  const [repos, setRepos] = useState<{ query: string; items: ListItem[]; note: string; addresses: Record<string, string> }>({ query: "", items: [], note: "", addresses: {} });
  const message = useRef<TextareaRenderable>(null);

  const choices = useMemo(() => projectChoices(loadedHosts(session)), [session.hosts, session.hostOrder]);
  // It looks at a file, so not on every draw: only when a host was changed, or came or went.
  const hostsKey = JSON.stringify(session.hostOrder.map((id) => [id, session.hosts[id]?.config.url, session.hosts[id]?.connection.status]));
  const here = useMemo(() => thisMachine(savedHosts(store.getState())), [hostsKey]);
  const hostList = [
    ...session.hostOrder.flatMap((hostId) => {
      const h = session.hosts[hostId];
      if (!h) return [];
      const { status } = h.connection;
      return [{
        hostId, label: h.config.label, connected: status === "connected", trying: status === "idle" || status === "connecting", canClone: runtimes.get(hostId)?.canClone?.() ?? false,
        error: h.connection.status === "disconnected" ? h.connection.error : undefined, need: hostNeed(h, here),
      }];
    }),
    // This machine can always be chosen, also when it was never added as a host.
    ...(here && !here.saved && !session.hosts[here.id] ? [{ hostId: here.id, label: here.label, connected: false, trying: false, canClone: false, error: undefined, need: "setUp" as const }] : []),
  ];

  /** What keeps the chosen host from being used. */
  const problemWith = (form: Form, hosts: typeof hostList) => {
    const host = hosts.find((h) => h.hostId === form.hostId);
    const choice = hostChoices(hosts, form.source, choices).find((h) => h.hostId === form.hostId);
    return host && choice ? hostProblem({ ...host, ...choice }) : null;
  };
  const needOf = (id: string | null, hosts: typeof hostList) => hosts.find((h) => h.hostId === id)?.need ?? null;
  /** Opens what the host needs first. The form is kept meanwhile. */
  const meet = (hostId: string, need: "setUp" | "password") => {
    const back = { kind: "newWorkspace" as const, ...(ui.getState().newWorkspace?.form.source ? {} : { pick: "folder" as const, quick }) };
    ui.actions.openModal(need === "setUp" ? { kind: "localSetup", hostId, back } : { kind: "password", hostId, refused: /incorrect/i.test(live.current.hostList.find((h) => h.hostId === hostId)?.error ?? ""), back });
  };

  /** Everything that follows from what is chosen; also read live by the key handler. */
  const read = (form: Form) => {
    const s = situation(form, choices);
    const own = s.place && worktrees.key === `${s.place.hostId}:${s.place.path}` ? worktrees.list : [];
    const works = workInChoices(s, own, form.source, s.choice ? memory.workIn[s.choice.key] : undefined);
    const workIn = form.workIn && works.includes(form.workIn) ? form.workIn : works[0]!;
    // After a failure, the worktree made for this branch is ours to go on with.
    const made = form.itself ? session.hosts[form.hostId ?? ""]?.workspaces[draft?.done.workspace?.id ?? ""]?.workspaceDirectory : undefined;
    const taken = form.start?.kind === "branch" ? takenBy(form.start.name, s.place, own.filter((w) => w.path !== made)) : null;
    const into = form.into || (form.hostId && memory.into[form.hostId]) || usualFolder(Object.values(session.hosts[form.hostId ?? ""]?.projects ?? {})) || "~";
    const list = providers.hostId === form.hostId ? providers.list : null;
    const provider = list?.find((p) => p.provider === form.provider) ?? list?.find((p) => p.provider === defaults.provider) ?? list?.[0];
    const models = provider && catalog?.key === `${form.hostId}:${provider.provider}` ? catalog.models : null;
    const usual = provider?.provider === defaults.provider ? defaults : {};
    const model = models?.find((m) => m.id === form.model) ?? models?.find((m) => m.id === usual.model) ?? models?.[0];
    // Until the list is there, or when it cannot be had, the choice stands as it is.
    const modelId = model?.id ?? form.model ?? usual.model;
    const mode = provider?.modes.find((m) => m.id === form.mode) ?? provider?.modes.find((m) => m.id === (usual.modeId ?? provider.defaultModeId)) ?? provider?.modes[0];
    const thinking = provider && thinkingLevel(model, provider.provider, form.thinking, session.hosts[form.hostId ?? ""]?.agents);
    const rows = rowsFor(form, s, workIn, { taken: !!taken, thinking: !!thinking, modes: !!provider?.modes.length });
    return { form, s, own, works, workIn, taken, into, list, provider, models, model, modelId, mode, thinking, rows };
  };
  const at = draft ? read(draft.form) : null;
  const live = useRef({ read, row, hostList });
  live.current = { read, row, hostList };
  const now = () => {
    const d = ui.getState().newWorkspace;
    return d ? live.current.read(d.form) : null;
  };
  const go = (next: RowId) => {
    live.current.row = next;
    setRow(next);
  };
  const set = (change: Partial<Form>) => {
    const d = ui.getState().newWorkspace;
    if (d) ui.actions.updateNewWorkspace({ form: { ...d.form, ...change }, error: null });
  };

  // ── What the hosts know ──
  const refsAt = at?.s.refs;
  const refsKey = refsAt ? `${refsAt.hostId}:${refsAt.path}` : "";
  useEffect(() => {
    const runtime = refsAt && runtimes.get(refsAt.hostId);
    if (!runtime) return;
    let current = true;
    void runtime.branches(refsAt.path).then(
      (r) => current && setRefs((x) => ({ key: refsKey, branches: r.branches, main: r.main, pulls: x?.key === refsKey ? x.pulls : [] })),
      (err: unknown) => current && setRefs({ key: refsKey, branches: [], pulls: [], problem: reason(err) }),
    );
    // Pull requests come from the forge, which is slower and may not be there.
    void runtime.pullRequests(refsAt.path).then((pulls) => current && setRefs((x) => (x?.key === refsKey ? { ...x, pulls } : { key: refsKey, branches: [], pulls })), () => {});
    return () => {
      current = false;
    };
  }, [refsKey]);
  const place = at?.s.place;
  const placeKey = place?.git ? `${place.hostId}:${place.path}` : "";
  useEffect(() => {
    if (!place || !placeKey) return;
    let current = true;
    void runtimes.get(place.hostId)?.worktrees(place.path).then((list) => current && setWorktrees({ key: placeKey, list }), () => {});
    return () => {
      current = false;
    };
  }, [placeKey]);
  const hostId = at?.form.hostId ?? "";
  const connected = !!hostList.find((h) => h.hostId === hostId)?.connected;
  useEffect(() => {
    const runtime = runtimes.get(hostId);
    if (!runtime || !connected) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const look = () => void runtime.providers().then((snapshot) => {
      if (!current) return;
      const list = usableProviders(snapshot);
      const entries = (snapshot as { entries?: { status?: string }[] }).entries ?? [];
      // A daemon that has just started is still finding out what is installed.
      const waiting = !list.length && entries.some((e) => e.status === "loading");
      setProviders({ hostId, list: waiting ? null : list });
      if (waiting) timer = setTimeout(look, EVERY_MS);
    }, (err: unknown) => current && setProviders({ hostId, list: [], problem: reason(err) }));
    look();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [hostId, connected]);
  const provider = at?.provider?.provider;
  useEffect(() => {
    if (!provider) return;
    let current = true;
    const key = `${hostId}:${provider}`;
    void runtimes.get(hostId)?.listModels(provider).then((r) => current && setCatalog({ key, models: normalizeModels(r) }), () => current && setCatalog({ key, models: [] }));
    return () => {
      current = false;
    };
  }, [hostId, provider]);

  // ── Looking things up while typing in a list ──
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (work: () => void) => {
    clearTimeout(typing.current);
    typing.current = setTimeout(work, TYPING_MS);
  };
  useEffect(() => () => clearTimeout(typing.current), []);
  const searchRefs = (query: string) => later(() => {
    const where = now()?.s.refs;
    const runtime = where && query ? runtimes.get(where.hostId) : undefined;
    if (!where || !runtime) return;
    const key = `${where.hostId}:${where.path}`;
    const add = (branches: Refs["branches"], pulls: PullRequest[]) =>
      setRefs((x) => (x?.key !== key ? x : {
        ...x,
        branches: [...x.branches, ...branches.filter((b) => !x.branches.some((y) => y.name === b.name))],
        pulls: [...x.pulls, ...pulls.filter((p) => !x.pulls.some((y) => y.number === p.number))],
      }));
    void runtime.branches(where.path, query).then((r) => add(r.branches, []), () => {});
    void runtime.pullRequests(where.path, query).then((p) => add([], p), () => {});
  });
  const searchRepos = (query: string) => {
    const typed = asRepository(query);
    const own: ListItem[] = typed ? [{ id: typed, label: typed, detail: "Clone this address", marker: { glyph: "›", color: t.accent } }] : [];
    if (!query || (typed && typed !== query.trim().replace(/\.git$/, ""))) return setRepos({ query, items: own, note: "", addresses: {} });
    setRepos((x) => ({ ...x, query, items: [...own, ...x.items.filter((i) => i.id !== typed && i.detail !== "Clone this address")], note: "Searching GitHub…" }));
    later(() => {
      const done = (items: ListItem[], note: string, addresses: Record<string, string> = {}) => setRepos((x) => (x.query === query ? { query, items: [...own, ...items.filter((i) => i.id.toLowerCase() !== typed?.toLowerCase())], note, addresses } : x));
      const runtime = runtimes.get(now()?.form.hostId ?? "");
      if (!runtime) return done([], "This host is not connected");
      runtime.searchRepositories(query).then(
        (r) => done(r.repos.map((x) => ({ id: x.repo, label: x.repo, detail: x.description || " ", hint: x.isPrivate ? "private" : "" })), r.problem ? `${r.problem}. Type owner/name or an address.` : "", Object.fromEntries(r.repos.map((x) => [x.repo, x.address]))),
        (err: unknown) => done([], reason(err)),
      );
    });
  };

  // ── Choosing ──
  const chooseSource = (source: Source) => {
    const d = now();
    if (!d) return;
    const can = hostChoices(live.current.hostList, source, choices);
    const has = source.kind === "project" ? (choices.find((c) => c.key === source.key)?.places ?? []).map((p) => p.hostId) : [];
    const ok = (id: string | null | undefined) => can.some((h) => h.hostId === id && h.ok);
    // Where it is already, before anywhere it would have to be cloned to.
    // A folder was picked on this host, so it stays there even if the host is gone for now.
    const next = source.kind === "folder" ? d.form.hostId : [d.form.hostId, ...has].find((id) => ok(id) && (!has.length || has.includes(id!))) ?? (ok(d.form.hostId) ? d.form.hostId : can.find((h) => h.ok)?.hostId ?? d.form.hostId);
    set({ source, hostId: next, workIn: d.form.source ? null : d.form.workIn, existing: null, start: null, itself: false, ...(next === d.form.hostId ? {} : { into: "" }) });
  };
  const chooseHost = (next: string) => set({ hostId: next, into: "", existing: null, ...(now()?.workIn === "existing" ? { workIn: null } : {}) });
  const cycle = (id: RowId, d: 1 | -1) => {
    const v = now();
    if (!v) return;
    const step = <T,>(list: readonly T[], cur: T): T | undefined => list[(Math.max(0, list.indexOf(cur)) + d + list.length) % list.length];
    switch (id) {
      case "project": {
        const next = step(choices.map((c) => c.key), v.s.choice?.key ?? "");
        return next ? chooseSource({ kind: "project", key: next }) : undefined;
      }
      case "host": {
        const next = step(hostChoices(live.current.hostList, v.form.source, choices).map((h) => h.hostId), v.form.hostId ?? "");
        return next ? chooseHost(next) : undefined;
      }
      case "workIn": return set({ workIn: step(v.works, v.workIn)!, ...(v.own.length === 1 ? { existing: v.own[0]!.path } : {}) });
      case "branch": return set({ itself: !v.form.itself });
      case "open": return set({ open: step(["agent", "terminal", "nothing"] as const, v.form.open)! });
      case "agent": return set({ provider: step((v.list ?? []).map((p) => p.provider), v.provider?.provider ?? "") ?? null, model: null, mode: null, thinking: null });
      case "model": return set({ model: step((v.models ?? []).map((m) => m.id), v.model?.id ?? "") ?? null, thinking: null });
      case "mode": return set({ mode: step((v.provider?.modes ?? []).map((m) => m.id), v.mode?.id ?? "") ?? null });
      case "thinking": return set({ thinking: stepThinking(v.model, v.thinking, d) });
      case "existing": return set({ existing: step(v.own.map((w) => w.path), v.form.existing ?? "") ?? null });
    }
  };
  const start = () => {
    const d = ui.getState().newWorkspace;
    const v = now();
    if (!d || !v || d.step) return;
    const need = needOf(v.form.hostId, live.current.hostList);
    if (v.form.source && need) return meet(v.form.hostId!, need);
    // It says so already, under the form.
    if (v.form.source && problemWith(v.form, live.current.hostList)) return go("host");
    const agent = v.provider ? { provider: v.modelId ? `${v.provider.provider}/${v.modelId}` : v.provider.provider, ...(v.mode ? { modeId: v.mode.id } : {}), ...(v.thinking?.id ? { thinkingOptionId: v.thinking.id } : {}) } : null;
    const plan = makePlan({ ...v.form, into: v.into }, v.s, v.workIn, agent, !!v.taken);
    if ("error" in plan) {
      go(plan.row);
      return ui.actions.updateNewWorkspace({ error: plan.row === "open" && !v.list ? "Still looking for agents on this host. Try again in a moment." : plan.error });
    }
    if (!live.current.hostList.find((h) => h.hostId === plan.hostId)?.connected) {
      go("host");
      return ui.actions.updateNewWorkspace({ error: "This host is not connected" });
    }
    ui.actions.rememberWorkspace({
      ...(plan.clone ? { into: { [plan.hostId]: plan.clone.into } } : {}),
      ...(v.s.choice && v.s.git && v.workIn !== "existing" ? { workIn: { [v.s.choice.key]: v.workIn } } : {}),
    });
    void submit(app, plan, width < COMPACT_COLS);
  };
  /** A session from outside Paseo gets a workspace of its own, in the folder it ran in. */
  const importInstead = () => {
    const host = ui.getState().newWorkspace?.form.hostId;
    if (!live.current.hostList.find((h) => h.hostId === host)?.connected) return ui.actions.updateNewWorkspace({ error: "This host is not connected" });
    ui.actions.setNewWorkspace(null);
    ui.actions.openModal({ kind: "importSession", hostId: host!, newWorkspace: true });
  };
  const leave = () => {
    const d = ui.getState().newWorkspace;
    if (d?.step) ui.actions.toast("Still working on it; you will be told when it is ready", "info", 5000);
    else ui.actions.setNewWorkspace(null);
    ui.actions.closeModal();
  };

  useKeyboard((k) => {
    if (picker) return;
    const v = now();
    if (k.name === "escape") return leave();
    if (!v || ui.getState().newWorkspace?.step) return;
    if (k.ctrl && k.name === "s") return start();
    if (k.ctrl && k.name === "o") return importInstead();
    const id = v.rows.includes(live.current.row) ? live.current.row : v.rows[0]!;
    const i = v.rows.indexOf(id);
    const to = (d: number) => {
      k.preventDefault();
      go(v.rows[(i + d + v.rows.length) % v.rows.length]!);
    };
    if (k.name === "tab") return to(k.shift ? -1 : 1);
    const box = message.current;
    if (id === "message" && box) {
      // Up and Down leave the message only from its first and last line.
      const text = box.plainText;
      if (k.name === "up" && !text.slice(0, box.cursorOffset).includes("\n")) return to(-1);
      if (k.name === "down" && !text.slice(box.cursorOffset).includes("\n")) return to(1);
      return;
    }
    if (k.name === "up") return to(-1);
    if (k.name === "down") return to(1);
    if (k.name === "return" || k.name === "enter") {
      k.preventDefault();
      return LISTS[id] ? setPicker({ kind: LISTS[id]! }) : start();
    }
    if (id === "name") return;
    if (k.name === "left") return cycle(id, -1);
    if (k.name === "right") return cycle(id, 1);
    const list = LISTS[id];
    if (k.name === "space") return list ? setPicker({ kind: list }) : id === "create" ? start() : cycle(id, 1);
    const ch = k.sequence;
    if (list && ch && [...ch].length === 1 && ch > " " && !k.ctrl && !k.meta) return setPicker({ kind: list, query: ch });
    if (k.name === "h") return cycle(id, -1);
    if (k.name === "l") return cycle(id, 1);
  });

  if (!draft || !at) return null;
  const { form, s } = at;
  const hostLabel = hostList.find((h) => h.hostId === form.hostId)?.label ?? "";
  const boxW = 78;
  const inner = overlayInner(boxW, width);
  const dot = (on: boolean) => ({ glyph: on ? "●" : "○", color: on ? t.accent : t.subtle });

  // ── The lists ──
  if (picker) {
    const back = () => {
      // Nothing is chosen yet, so there is no form to go back to.
      if (!ui.getState().newWorkspace?.form.source && (picker.kind === "project" || (picker.kind === "folder" && pick === "folder"))) return leave();
      setPicker(form.source || picker.kind === "project" ? null : { kind: "project" });
    };
    const done = (next: RowId) => {
      setPicker(null);
      go(next);
    };
    const kind = picker.kind;
    const list = (items: ListItem[], onSelect: (id: string) => void, more: { placeholder?: string; selected?: string | null; onQuery?: (q: string) => void; empty?: string } = {}) => (
      <SelectList key={kind} items={items} width={inner} height={Math.min(20, height - 4) - 2} initialId={more.selected ?? undefined} initialQuery={picker.query} placeholder={more.placeholder ?? "Type to filter"}
        onQuery={more.onQuery} empty={more.empty} onCancel={back} onSelect={(it) => onSelect(it.id)} />
    );
    const several = hostList.length > 1;
    // The form keeps its host until a folder is chosen, so Esc changes nothing.
    const folderHost = (kind === "folder" && picker.hostId) || (form.hostId ?? "");
    const folderHosts = hostList.map((h) => h.hostId);
    const folderProblem = kind === "folder" ? problemWith({ ...form, source: { kind: "folder", path: "", create: false }, hostId: folderHost }, hostList) : null;
    const folderNeed = kind === "folder" ? needOf(folderHost, hostList) : null;
    const otherHost = (d: 1 | -1, typed: string) => setPicker({ kind, query: typed, hostId: folderHosts[(folderHosts.indexOf(folderHost) + d + folderHosts.length) % folderHosts.length] });
    const body =
      kind === "folder" || kind === "into" ? (
        <FolderPicker key={`${kind}:${folderHost}`} runtime={folderProblem ? undefined : runtimes.get(folderHost)} initial={kind === "into" ? at.into : picker.query ?? ""} mustExist={kind === "folder"}
          hint={folderProblem ?? (kind === "into" ? "The repository gets a folder of its own in here." : quick ? "The folder becomes a workspace. ^O also starts an agent or a terminal there." : "The folder becomes a project on this host.")}
          host={kind === "folder" && several ? hostList.find((h) => h.hostId === folderHost)?.label : undefined}
          onHost={kind === "folder" && several ? otherHost : undefined}
          onNeed={folderNeed ? () => {
            if (folderHost !== form.hostId) chooseHost(folderHost);
            meet(folderHost, folderNeed);
          } : undefined}
          onCancel={back}
          onPick={(path, create, full) => {
            if (kind === "into") {
              set({ into: path });
              return done("into");
            }
            if (folderHost !== form.hostId) chooseHost(folderHost);
            chooseSource({ kind: "folder", path, create });
            if (full) set({ open: "agent" });
            done(full || !quick ? "open" : "project");
            if (quick && !full) start();
          }} />
      ) : kind === "repo" ? list(repos.items, (id) => {
        chooseSource({ kind: "clone", repo: repos.addresses[id] ?? id });
        done("host");
      }, { placeholder: "Search GitHub, or type owner/name or any git address", onQuery: searchRepos, empty: repos.note || (repos.query ? "Nothing found" : "Your repositories and public ones") })
      : kind === "project" ? list([
        ...choices.map((c) => ({ id: `=${c.key}`, label: c.label, hint: several ? c.places.map((p) => session.hosts[p.hostId]?.config.label).join(", ").slice(0, 36) : "", marker: dot(c.key === s.choice?.key) })),
        { id: "folder", label: "Add a folder…", marker: { glyph: "+", color: t.accent } },
        { id: "repo", label: "Clone a repository…", marker: { glyph: "+", color: t.accent } },
        ...(connected ? [{ id: "import", label: "Import a session…", marker: { glyph: "+", color: t.accent } }] : []),
      ], (id) => {
        if (id === "folder" || id === "repo") return setPicker({ kind: id });
        if (id === "import") return importInstead();
        chooseSource({ kind: "project", key: id.slice(1) });
        done("workIn");
      }, { selected: s.choice ? `=${s.choice.key}` : null })
      : kind === "host" ? list(hostChoices(hostList, form.source, choices).map((h) => ({ id: h.hostId, label: h.label, hint: h.note, marker: dot(h.hostId === form.hostId) })), (id) => {
        chooseHost(id);
        done("host");
      }, { selected: form.hostId })
      : kind === "existing" ? list(at.own.map((w) => ({ id: w.path, label: w.path.split("/").pop()!, hint: w.branch ?? "", marker: dot(w.path === form.existing) })), (id) => {
        set({ existing: id });
        done("existing");
      }, { selected: form.existing })
      : kind === "start" ? list([
        { id: "main", label: refs?.main ?? "The main branch", hint: "main branch", marker: dot(!form.start) },
        // A branch that only exists on another host will not be in the clone.
        ...(refs?.key === refsKey ? refs.branches : []).filter((b) => b.name !== refs?.main && (s.place || b.remote)).map((b) => ({ id: `b${b.name}`, label: b.name, hint: takenBy(b.name, s.place, at.own) ? "checked out" : "", marker: dot(form.start?.kind === "branch" && form.start.name === b.name) })),
        ...(refs?.key === refsKey ? refs.pulls : []).map((p) => ({ id: `p${p.number}`, label: `#${p.number} ${p.title}`, hint: truncate(p.head, 24), marker: { glyph: "⇡", color: t.success } })),
      ], (id) => {
        const pull = id[0] === "p" ? refs?.pulls.find((p) => `p${p.number}` === id) : undefined;
        set({ itself: false, start: pull ? { kind: "pull", number: pull.number, title: pull.title, ...(pull.forge ? { forge: pull.forge } : {}), ...(pull.projectPath ? { projectPath: pull.projectPath } : {}) } : id === "main" ? null : { kind: "branch", name: id.slice(1) } });
        done("start");
      }, { placeholder: "Search branches and pull requests", onQuery: searchRefs, selected: form.start?.kind === "pull" ? `p${form.start.number}` : form.start ? `b${form.start.name}` : "main" })
      : kind === "agent" ? list((at.list ?? []).map((p) => ({ id: p.provider, label: p.label, marker: dot(p.provider === at.provider?.provider) })), (id) => {
        set({ provider: id, model: null, mode: null, thinking: null });
        done("agent");
      }, { selected: at.provider?.provider, empty: at.list ? providers.problem ?? "No agent is set up on this host" : "Looking…" })
      : kind === "model" ? list((at.models ?? []).map((m) => ({ id: m.id, label: modelLabel(m), detail: m.description, marker: dot(m.id === at.model?.id) })), (id) => {
        set({ model: id, thinking: null });
        done("model");
      }, { selected: at.model?.id })
      : kind === "mode" ? list((at.provider?.modes ?? []).map((m) => ({ id: m.id, label: m.label, marker: dot(m.id === at.mode?.id) })), (id) => {
        set({ mode: id });
        done("mode");
      }, { selected: at.mode?.id })
      : list([...(at.thinking?.id === null ? [{ id: "", label: "Model default", marker: dot(true) }] : []), ...(at.model?.thinkingOptions ?? []).map((x) => ({ id: x.id, label: x.label, marker: dot(x.id === at.thinking?.id) }))], (id) => {
        set({ thinking: id || null });
        done("thinking");
      }, { selected: at.thinking?.id ?? "" });
    return (
      <Overlay title={`${TITLES[kind]}${["repo", "into"].includes(kind) && several ? ` · ${hostLabel}` : ""}`} width={boxW} height={kind === "folder" && several ? 17 : kind === "folder" || kind === "into" ? 15 : 20}
        footer={folderNeed ? `${several ? "↑↓ host · " : ""}⏎ ${folderNeed === "setUp" ? "set up Paseo" : "enter password"} · esc back` : kind === "folder" || kind === "into" ? `tab complete · ⏎ ${quick && kind === "folder" ? "add" : "choose"}${kind === "folder" && quick ? " · ^O more choices" : ""} · esc back` : "↑↓ move · ⏎ choose · esc back"}>
        {body}
      </Overlay>
    );
  }

  // ── The form ──
  const values: Partial<Record<RowId, { value: string; note?: string }>> = {
    project: { value: s.choice?.label ?? (form.source?.kind === "folder" ? form.source.path : form.source?.kind === "clone" ? repoLabel(form.source.repo) : "choose one"), note: form.source?.kind === "clone" ? "to be cloned" : form.source?.kind === "folder" && form.source.create ? "new folder" : "" },
    host: { value: hostLabel || "choose one", note: !connected ? "not connected" : s.clone && s.choice ? `${s.choice.label} will be cloned here` : "" },
    into: { value: at.into },
    workIn: { value: WORK_IN[at.workIn] },
    existing: { value: form.existing?.split("/").pop() ?? "choose one", note: at.own.find((w) => w.path === form.existing)?.branch ?? "" },
    start: {
      value: form.start?.kind === "pull" ? `#${form.start.number} ${form.start.title}` : form.start?.name ?? (refs?.key === refsKey ? refs.main : undefined) ?? "the main branch",
      note: at.taken ? "checked out already, so a new branch" : refs?.key === refsKey && refs.problem ? truncate(refs.problem, 30) : "",
    },
    branch: { value: form.itself ? `${form.start?.kind === "branch" ? form.start.name : ""} itself` : "a new one" },
    open: { value: OPEN[form.open] },
    agent: { value: at.provider?.label ?? (at.list ? "none set up on this host" : connected ? "looking…" : "not connected") },
    model: { value: at.models ? (at.model ? modelLabel(at.model) : "default") : at.provider ? "looking…" : "—" },
    mode: { value: at.mode?.label ?? "default" },
    thinking: { value: at.thinking?.label ?? "", note: at.thinking?.note },
  };
  const rows = at.rows.filter((r) => r !== "message" && r !== "create");
  const focus = at.rows.includes(row) ? row : at.rows[0]!;
  const line = TOUCH ? 2 : 1;
  const hasMessage = at.rows.includes("message");
  // Message (label and at least three lines), then the button with a line above it.
  // What went wrong comes from git or the daemon, and can be long.
  const trouble = draft.error ?? (draft.step === null ? problemWith(form, hostList) : null);
  const errorLines = trouble ? Math.min(4, Math.ceil(trouble.length / Math.max(1, inner - 6)) + (trouble.match(/\n/g)?.length ?? 0)) : 0;
  const below = (hasMessage ? 5 : 0) + 2 + errorLines;
  const room = Math.max(3, Math.floor((height - (TOUCH ? 2 : 4) - below) / line));
  const top = Math.max(0, Math.min(rows.length - room, Math.max(0, rows.indexOf(focus === "message" || focus === "create" ? rows.at(-1)! : focus) - room + 1)));
  const wanted = Math.min(rows.length, room) * line + below + (hasMessage ? 2 : 0) + 2;
  const working = draft.step !== null;
  const need = needOf(form.hostId, hostList);
  const drawRow = (id: RowId) => {
    const on = focus === id && !working;
    const v = values[id];
    const list = !!LISTS[id];
    const cycles = !["into", "start", "name"].includes(id);
    return (
      <box key={id} id={`row-${id}`} height={line} flexShrink={0} flexDirection="row" backgroundColor={on ? t.element : undefined}
        onMouseDown={(e) => {
          if (e.button !== 0 || working) return;
          go(id);
          if (list) setPicker({ kind: LISTS[id]! });
          else if (id !== "name") cycle(id, 1);
        }}>
        <text wrapMode="none" flexShrink={0}>
          <span fg={t.accent}>{on ? "▌ " : "  "}</span>
          <span fg={on ? t.text : t.muted}>{padEnd(LABELS[id], 13)}</span>
        </text>
        {id === "name" ? (
          <input focused={on} value={form.name} placeholder={branchName(form.name) === form.name ? "named for you" : ""} onInput={(name: string) => set({ name })} width={Math.max(8, inner - 15)}
            textColor={t.text} placeholderColor={t.subtle} backgroundColor={on ? t.element : t.raised} focusedBackgroundColor={t.element} cursorColor={t.accent} />
        ) : (
          <text wrapMode="none">
            <span fg={on ? t.accent : t.subtle}>{cycles ? "‹ " : "  "}</span>
            <span fg={t.text} attributes={TextAttributes.BOLD}>{truncate(v?.value ?? "", Math.max(8, inner - 21 - Math.min(v?.note?.length ?? 0, NOTE)))}</span>
            <span fg={on ? t.accent : t.subtle}>{`${cycles ? " ›" : "  "}${list ? "▾" : ""}`}</span>
            {v?.note ? <span fg={t.warning}>{`  ${truncate(v.note, NOTE)}`}</span> : null}
          </text>
        )}
      </box>
    );
  };
  const willBe = focus === "name" && form.name && branchName(form.name) !== form.name ? `will be ${branchName(form.name) || "named for you"}` : "";
  const hint = LISTS[focus] ? "⏎ or type to search" : focus === "message" ? "⏎ creates it · ⇧⏎ new line" : focus === "create" ? "" : "⏎ creates it";
  return (
    <Overlay title="New workspace" width={boxW} height={wanted} onClose={leave} footer={working ? "esc hides this; the work goes on" : `↑↓ rows · ←→ change · ${hint ? `${hint} · ` : ""}^S ${need === "setUp" ? "set up Paseo" : need ? "enter password" : "create"}`}>
      {rows.slice(top, top + room).map(drawRow)}
      {hasMessage ? (
        <>
          <box height={1} flexShrink={0}>
            <text wrapMode="none">
              <span fg={t.accent}>{focus === "message" && !working ? "▌ " : "  "}</span>
              <span fg={focus === "message" ? t.text : t.muted}>{"First message (optional)"}</span>
            </text>
          </box>
          <box id="row-message" border={["left"]} customBorderChars={BAR} borderColor={focus === "message" && !working ? t.accent : t.border} backgroundColor={t.element} flexGrow={1} minHeight={3} paddingLeft={1} paddingRight={1}
            onMouseDown={(e) => { if (e.button === 0 && !working) go("message"); }}>
            <textarea ref={message} focused={focus === "message" && !working} initialValue={form.message} placeholder="What should it work on?"
              onContentChange={() => {
                const text = message.current?.plainText;
                if (text !== undefined && text !== ui.getState().newWorkspace?.form.message) set({ message: text });
              }}
              placeholderColor={t.subtle} textColor={t.text} focusedTextColor={t.text} backgroundColor={t.element} focusedBackgroundColor={t.element} cursorColor={t.accent}
              keyBindings={[{ name: "return", action: "submit" }, { name: "return", shift: true, action: "newline" }, { name: "return", meta: true, action: "newline" }, { name: "linefeed", action: "newline" }]}
              onSubmit={start} />
          </box>
        </>
      ) : null}
      {trouble ? <box id="row-error" height={errorLines} flexShrink={0} overflow="hidden"><text fg={t.error} wrapMode="word">{trouble}</text></box> : null}
      <box height={2} flexShrink={0} paddingTop={1} flexDirection="row">
        {working ? <WorkingLine label={draft.step!} /> : (
          <>
            <box id="row-create" backgroundColor={focus === "create" ? t.accent : t.element} paddingLeft={1} paddingRight={1} height={1} flexShrink={0} onMouseDown={(e) => { if (e.button === 0) start(); }}>
              <text fg={focus === "create" ? t.overlay : t.text} attributes={TextAttributes.BOLD}>{need === "setUp" ? "Set up Paseo…" : need ? "Enter password…" : "Create"}</text>
            </box>
            {willBe ? <text fg={t.subtle} wrapMode="none">{`  ${truncate(willBe, inner - 12)}`}</text> : (
              <box id="row-import" height={1} flexShrink={0} paddingLeft={2} onMouseDown={(e) => { if (e.button === 0) importInstead(); }}>
                <text wrapMode="none"><span fg={t.muted}>{"Import a session…"}</span><span fg={t.subtle}>{TOUCH ? "" : " ^O"}</span></text>
              </box>
            )}
          </>
        )}
      </box>
    </Overlay>
  );
}
