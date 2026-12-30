// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { useKeyboard } from "@opentui/react";
import { useRef, useState } from "react";
import { useApp, useSession } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { Field } from "../soft";
import { parseTab } from "../workspace/layout-model";
import { tabTitle } from "../workspace/TabBar";
import { Overlay } from "./Overlay";

/** One name to edit. Enter saves, and a refusal keeps the dialog open with what was typed. */
function RenameDialog({ title, current, placeholder, note, required, save }: {
  title: string;
  current: string;
  placeholder: string;
  note: string;
  /** An empty name is an error instead of a reset. */
  required?: boolean;
  save: (name: string) => Promise<unknown>;
}) {
  const { ui } = useApp();
  const t = useTheme();
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const submit = async () => {
    if (inFlight.current) return;
    const name = value.trim();
    if (name === current.trim()) return ui.actions.closeModal(); // nothing to do
    if (!name && required) return setError("Type a name");
    inFlight.current = true;
    setBusy(true);
    try {
      await save(name);
      ui.actions.closeModal();
      ui.actions.toast(name ? `Renamed to ${name}` : "Name reset", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      inFlight.current = false;
      setBusy(false);
    }
  };

  useKeyboard((k) => {
    if (busy) return;
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "return" || k.name === "enter") return void submit();
  });

  return (
    <Overlay title={title} width={56} height={8} footer={busy ? "renaming…" : "⏎ save · esc cancel"}>
      <text fg={t.muted}>{"Name"}</text>
      <Field active>
        <input
          focused={!busy}
          value={value}
          placeholder={placeholder}
          onInput={(v: string) => {
            setValue(v);
            setError(null);
          }}
          textColor={t.text}
          placeholderColor={t.subtle}
          backgroundColor={t.element}
          focusedBackgroundColor={t.element}
          cursorColor={t.accent}
        />
      </Field>
      <text fg={error ? t.error : t.subtle} wrapMode="word">{error ?? note}</text>
    </Overlay>
  );
}

/** Renames a workspace (its title); an empty name goes back to the daemon's own. */
export function RenameWorkspaceModal({ hostId, workspaceId }: { hostId: string; workspaceId: string }) {
  const { store, runtimes } = useApp();
  const workspace = useSession((s) => s.hosts[hostId]?.workspaces[workspaceId]);
  const current = useRef(workspace?.title ?? "").current;
  return (
    <RenameDialog
      title={`Rename · ${workspace?.name || workspaceId}`}
      current={current}
      placeholder={workspace?.name ?? "workspace name"}
      note="Empty puts the daemon's own name back"
      save={async (name) => {
        if (!workspace) throw new Error("This workspace is gone");
        // The list updates at once; the daemon's answer (or the error) settles it.
        store.actions.upsertWorkspace(hostId, { ...workspace, title: name || null });
        try {
          await runtimes.get(hostId)!.setWorkspaceTitle(workspaceId, name || null);
        } catch (err) {
          store.actions.upsertWorkspace(hostId, workspace);
          throw err;
        }
      }}
    />
  );
}

/** Renames what a tab shows, an agent or a terminal, in Paseo too. */
export function RenameTabModal({ hostId, tab }: { hostId: string; tab: string }) {
  const { runtimes } = useApp();
  const host = useSession((s) => s.hosts[hostId]);
  const { kind, ref } = parseTab(tab);
  const shown = host ? tabTitle(tab, host.agents, host.terminals) : "";
  const current = useRef(kind === "agent" ? host?.agents[ref]?.title ?? "" : shown).current;
  return (
    <RenameDialog
      title={kind === "agent" ? "Rename agent" : "Rename terminal"}
      current={current}
      placeholder={shown}
      note={kind === "agent" ? "Paseo shows this name too" : "Keeps this name, whatever runs in it"}
      required
      save={async (name) => {
        const runtime = runtimes.get(hostId);
        if (!runtime) throw new Error("This host is gone");
        await (kind === "agent" ? runtime.renameAgent(ref, name) : runtime.renameTerminal(ref, name));
      }}
    />
  );
}
