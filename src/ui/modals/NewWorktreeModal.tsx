import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import { useActiveHost, useApp, useSettings } from "../../stores/context";
import { tabsKey } from "../../stores/ui";
import { useTheme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { WorkingLine } from "../motion/Motion";
import { Field } from "../soft";
import { padEnd, truncate } from "../text";
import { useSelectedWorkspace } from "../workspace/use-workspace";
import { normalizeModels, usableProviders } from "./simple";
import { Overlay, overlayInner } from "./Overlay";

type FieldName = "project" | "base" | "branch" | "agent" | "mode" | "message";
const FIELDS: FieldName[] = ["project", "base", "branch", "agent", "mode", "message"];
interface Provider {
  provider: string;
  label: string;
  modes: { id: string; label: string }[];
  defaultModeId?: string | null;
}

/** Characters git refuses in branch names become dashes; empty means "let Paseo name it". */
export function branchName(text: string): string {
  return text.trim().replace(/[\s~^:?*[\]\\]+/g, "-").replace(/\.\.+/g, ".").replace(/@\{/g, "-").replace(/\/\/+/g, "/").replace(/^[-/.]+|[-/.]+$/g, "").replace(/\.lock$/, "");
}

/** Cuts a new worktree from a project and starts an agent in it. */
export function NewWorktreeModal() {
  const t = useTheme();
  const { ui, runtimes } = useApp();
  const { width } = useTerminalDimensions();
  const host = useActiveHost();
  const { workspace } = useSelectedWorkspace();
  const defaults = useSettings((s) => s.settings.agentDefaults);
  const hostId = host?.config.id;
  const runtime = hostId ? runtimes.get(hostId) : undefined;
  const projects = Object.values(host?.projects ?? {}).filter((p) => p.projectKind === "git");
  const [project, setProject] = useState(Math.max(0, projects.findIndex((p) => p.projectId === workspace?.projectId)));
  const [bases, setBases] = useState<string[]>([]);
  const [base, setBase] = useState("");
  const [branch, setBranch] = useState("");
  const [message, setMessage] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [agent, setAgent] = useState(0);
  const [mode, setMode] = useState(0);
  const [field, setField] = useState<FieldName>("branch");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = projects[project];

  useEffect(() => {
    runtime?.providers().then((snapshot) => {
      const list = usableProviders(snapshot) as Provider[];
      setProviders(list);
      setAgent(Math.max(0, list.findIndex((p) => p.provider === defaults.provider)));
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    if (!chosen || !runtime) return;
    let current = true;
    setBases([]);
    void runtime.branches(chosen.projectRootPath).then((r) => {
      if (!current) return;
      setBases(r.branches);
      setBase(r.default ?? "");
    });
    return () => {
      current = false;
    };
  }, [chosen?.projectId]);
  const provider = providers[agent];
  useEffect(() => setMode(Math.max(0, provider?.modes.findIndex((m) => m.id === (defaults.modeId ?? provider.defaultModeId)) ?? 0)), [provider?.provider]);

  const live = useRef({ field, busy });
  live.current = { field, busy };
  const go = (f: FieldName) => {
    live.current.field = f;
    setField(f);
  };
  const cycle = (d: number) => {
    const step = (n: number, len: number) => (len ? (n + d + len) % len : 0);
    if (live.current.field === "project") setProject((i) => step(i, projects.length));
    if (live.current.field === "agent") setAgent((i) => step(i, providers.length));
    if (live.current.field === "mode") setMode((i) => step(i, provider?.modes.length ?? 0));
  };

  const submit = async () => {
    if (!runtime || !hostId || !chosen || live.current.busy) return;
    setBusy(true);
    setError(null);
    try {
      const models = provider && !defaults.model ? normalizeModels(await runtime.listModels(provider.provider).catch(() => [])) : [];
      const model = provider?.provider === defaults.provider && defaults.model ? defaults.model : models[0]?.id;
      const made = await runtime.createWorktree({
        projectId: chosen.projectId,
        cwd: chosen.projectRootPath,
        base: base.trim() || undefined,
        branch: branchName(branch) || undefined,
        message: message.trim() || undefined,
        ...(provider && message.trim() ? { agent: { provider: model ? `${provider.provider}/${model}` : provider.provider, modeId: provider.modes[mode]?.id } } : {}),
      });
      ui.actions.closeModal();
      ui.actions.selectWorkspace(hostId, made.workspaceId);
      ui.actions.setCursor(`${hostId}:ws:${made.workspaceId}`);
      if (made.agentId) ui.actions.showTab(tabsKey(hostId, made.workspaceId), made.agentId);
      ui.actions.setFocus("main");
      ui.actions.toast(message.trim() ? "Worktree ready, agent started" : "Worktree ready", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  useKeyboard((k) => {
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "return" || k.name === "enter") {
      k.preventDefault();
      return void submit();
    }
    const at = FIELDS.indexOf(live.current.field);
    if (k.name === "down" || (k.name === "tab" && !k.shift)) {
      k.preventDefault();
      return go(FIELDS[(at + 1) % FIELDS.length]!);
    }
    if (k.name === "up" || k.name === "tab") {
      k.preventDefault();
      return go(FIELDS[(at + FIELDS.length - 1) % FIELDS.length]!);
    }
    if (!["base", "branch", "message"].includes(live.current.field)) {
      if (k.name === "left" || k.name === "h") cycle(-1);
      if (k.name === "right" || k.name === "l" || k.name === "space") cycle(1);
    }
  });

  if (!projects.length) {
    return (
      <Overlay title="New worktree" width={64} height={7}>
        <text fg={t.muted} wrapMode="word">{"No git projects on this host yet. Add a folder first (A)."}</text>
      </Overlay>
    );
  }
  const inner = overlayInner(76, width);
  const row = TOUCH ? 2 : 1;
  const label = (name: FieldName, text: string) => (
    <text wrapMode="none" flexShrink={0}>
      <span fg={t.accent}>{field === name ? "▌" : " "}</span>
      <span fg={field === name ? t.text : t.muted}>{padEnd(text, 13)}</span>
    </text>
  );
  const choice = (name: FieldName, text: string, value: string) => (
    <box height={row} flexShrink={0} flexDirection="row" backgroundColor={field === name ? t.element : undefined} onMouseDown={() => (field === name ? cycle(1) : go(name))}>
      {label(name, text)}
      <text wrapMode="none">
        <span fg={field === name ? t.accent : t.subtle}>{"‹ "}</span>
        <span fg={t.text}>{truncate(value, inner - 20)}</span>
        <span fg={field === name ? t.accent : t.subtle}>{" ›"}</span>
      </text>
    </box>
  );
  const typed = (name: "base" | "branch", text: string, value: string, set: (v: string) => void, hint: string) => (
    <box height={row} flexShrink={0} flexDirection="row" backgroundColor={field === name ? t.element : undefined} onMouseDown={() => go(name)}>
      {label(name, text)}
      <input focused={field === name && !busy} value={value} placeholder={hint} onInput={set} width={inner - 15} textColor={t.text} placeholderColor={t.subtle} backgroundColor={field === name ? t.element : t.raised} focusedBackgroundColor={t.element} cursorColor={t.success} />
    </box>
  );
  const matches = field === "base" && base && !bases.includes(base) ? bases.filter((b) => b.toLowerCase().includes(base.toLowerCase())).slice(0, 3) : [];
  return (
    <Overlay title="New worktree" width={76} height={17 + (TOUCH ? 5 : 0)} footer="↑↓ fields · ←→ change · ⏎ create · esc close">
      {choice("project", "Project", chosen?.projectCustomName || chosen?.projectDisplayName || "")}
      {typed("base", "From", base, setBase, "the project's main branch")}
      {typed("branch", "Branch", branch, setBranch, "named for you if left empty")}
      {choice("agent", "Agent", provider?.label ?? "loading…")}
      {choice("mode", "Agent mode", provider?.modes[mode]?.label ?? "default")}
      <box height={1} flexShrink={0}>
        <text fg={t.subtle} wrapMode="none">{matches.length ? `  ${matches.join("  ")}` : branch && branchName(branch) !== branch ? `  will be ${branchName(branch) || "named for you"}` : ""}</text>
      </box>
      <text fg={field === "message" ? t.text : t.muted}>{" First message (no agent starts without one)"}</text>
      <box onMouseDown={() => go("message")} flexShrink={0}>
        <Field active={field === "message"}>
          <input focused={field === "message" && !busy} value={message} placeholder="What should it work on?" onInput={setMessage} textColor={t.text} placeholderColor={t.subtle} backgroundColor={t.element} focusedBackgroundColor={t.element} cursorColor={t.success} />
        </Field>
      </box>
      <box height={2} flexShrink={0} paddingTop={1} flexDirection="row">
        {busy ? <WorkingLine label="Creating the worktree and running its setup…" /> : (
          <>
            <box backgroundColor={t.accent} paddingLeft={1} paddingRight={1} height={1} onMouseDown={() => void submit()}><text fg={t.bg}>{"Create"}</text></box>
            {error ? <text fg={t.error} wrapMode="none">{`  ${truncate(error, inner - 12)}`}</text> : null}
          </>
        )}
      </box>
    </Overlay>
  );
}
