// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useState, type ReactNode } from "react";
import { localDaemon } from "#platform";
import { detectLocalDaemonUrl, isLocalHostUrl, normalizeHostInput } from "../../config/hosts";
import { useApp, useSession } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { Field } from "../soft";
import { Overlay, overlayInner } from "./Overlay";
import { SelectList, type ListItem } from "./SelectList";
import { SecretText, useSecret } from "./secret";

export function HostsModal() {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const { width } = useTerminalDimensions();
  const hosts = useSession((s) => s.hosts);
  const order = useSession((s) => s.hostOrder);
  const active = useSession((s) => s.activeHostId);
  const items: ListItem[] = order.map((id) => {
    const h = hosts[id]!;
    const c = h.connection.status;
    const retry = h.connection.status === "disconnected" && h.connection.retryAt ? `retry in ${Math.max(0, Math.ceil((h.connection.retryAt - Date.now()) / 1000))}s` : null;
    const problem = h.connection.status === "disconnected" ? h.connection.error ?? retry : null;
    const detail = [h.config.url, h.serverVersion ? `v${h.serverVersion}` : null, h.hostname, problem].filter(Boolean).join(" · ");
    return {
      id,
      label: h.config.label,
      detail,
      hint: id === active ? "active" : c,
      marker: { glyph: "●", color: c === "connected" ? t.success : c === "connecting" ? t.warning : t.error },
    };
  });
  // Without Paseo here there can be no workspaces on this machine, and nothing else would say why.
  const here = order.filter((id) => isLocalHostUrl(hosts[id]!.config.url));
  const offer = !!localDaemon && !here.some((id) => hosts[id]!.connection.status === "connected");
  const setUpHere = () => {
    const known = here.find((id) => id === "local") ?? here[0];
    if (!known) runtimes.addHost({ id: "local", label: "local", url: detectLocalDaemonUrl() });
    ui.actions.openModal({ kind: "localSetup", hostId: known ?? "local", back: { kind: "hosts" } });
  };
  if (offer) items.push({ id: "__setup", label: "Set up Paseo on this machine…", detail: "Installs and starts it, so workspaces can be made here", marker: { glyph: "+", color: t.accent } });
  items.push({ id: "__add", label: "Add a host…", marker: { glyph: "+", color: t.accent } });
  return (
    <Overlay title="Hosts" width={74} height={Math.min(24, 7 + items.length * 2)} footer="⏎ switch · a add · e edit · r reconnect · d remove · esc">
      <SelectList
        items={items}
        filterable={false}
        initialId={active ?? undefined}
        width={overlayInner(70, width)}
        height={items.length * 2 + 1}
        onCancel={() => ui.actions.closeModal()}
        onKey={(k, it) => {
          if (k.name === "a") {
            ui.actions.openModal({ kind: "addHost" });
            return true;
          }
          const own = !it || it.id.startsWith("__");
          if (k.name === "e" && !own) {
            ui.actions.openModal({ kind: "editHost", id: it.id });
            return true;
          }
          if (k.name === "r" && !own) {
            void runtimes.reconnectHost(it.id);
            ui.actions.toast(`Reconnecting ${it.label}…`);
            return true;
          }
          if (k.name === "d" && !own) {
            if (order.length <= 1) {
              ui.actions.toast("Keep at least one host", "error");
              return true;
            }
            ui.actions.openModal({ kind: "confirm", title: "Remove host?", body: `Forget "${it.label}"? Its daemon keeps running; you can add it again later.`, confirmLabel: "Remove", action: "host.remove", payload: it.id });
            return true;
          }
          return false;
        }}
        onSelect={(it) => {
          if (it.id === "__setup") return setUpHere();
          if (it.id === "__add") return ui.actions.openModal({ kind: "addHost" });
          store.actions.setActiveHost(it.id);
          runtimes.setDefaultHost(it.id);
          ui.actions.closeModal();
          ui.actions.toast(`Switched to ${it.label}`, "success");
        }}
      />
    </Overlay>
  );
}

/** Parses the address field; returns a ws(s) URL or an error message. */
export function parseHostAddress(input: string): { url: string } | { error: string } {
  const s = input.trim();
  if (!s) return { error: "Enter an address, e.g. 192.168.1.20:6767" };
  if (s.startsWith("ssh://")) return { error: "SSH hosts aren't supported yet. Use host:port (e.g. over Tailscale)." };
  if (/app\.paseo\.sh\/#offer=/.test(s)) return { error: "Pairing links aren't supported yet. Use host:port." };
  try {
    const url = normalizeHostInput(s);
    if (/\s/.test(url) || !new URL(url).hostname) throw new Error("not an address");
    return { url };
  } catch {
    return { error: "Use host:port, a port, or ws://host:port" };
  }
}

export function AddHostModal() {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const [field, setField] = useState<"address" | "label">("address");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const parsed = parseHostAddress(address);
    if ("error" in parsed) return setError(parsed.error);
    const name = label.trim() || address.trim();
    const id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "host"}-${Math.random().toString(36).slice(2, 6)}`;
    runtimes.addHost({ id, label: name, url: parsed.url });
    store.actions.setActiveHost(id);
    ui.actions.closeModal();
    ui.actions.toast(`Connecting to ${name}…`);
  };

  useKeyboard((k) => {
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "tab" || k.name === "down" || k.name === "up") return setField((f) => (f === "address" ? "label" : "address"));
    if (k.name === "return") return submit();
  });

  const row = (name: "address" | "label", title: string, value: string, set: (v: string) => void, placeholder: string) => (
    <FormRow title={title} active={field === name} onPick={() => setField(name)}>
      <TextInput focused={field === name} value={value} placeholder={placeholder} onInput={(v) => {
        set(v);
        setError(null);
      }} />
    </FormRow>
  );

  return (
    <Overlay title="Add host" width={60} height={15} footer="tab next field · ⏎ add · esc cancel">
      {row("address", "Address", address, setAddress, "192.168.1.20:6767 or ws://box:6767")}
      {row("label", "Name (optional)", label, setLabel, "workstation")}
      {error ? <text fg={t.error}>{error}</text> : <text fg={t.subtle}>{"The daemon must listen on that address (see paseo daemon status)."}</text>}
    </Overlay>
  );
}

type EditField = "address" | "label" | "password";
const EDIT_FIELDS: EditField[] = ["address", "label", "password"];

/** Changes how a host is reached, what it is called, and its password on this device. */
export function EditHostModal({ hostId }: { hostId: string }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const { width, height } = useTerminalDimensions();
  const [was] = useState(() => store.getState().hosts[hostId]?.config);
  const [field, setField] = useState<EditField>("address");
  const [address, setAddress] = useState(was?.url ?? "");
  const [label, setLabel] = useState(was?.label ?? "");
  const [error, setError] = useState<string | null>(null);
  const secret = useSecret(field === "password");

  const save = () => {
    if (!was) return ui.actions.closeModal();
    const parsed = parseHostAddress(address);
    if ("error" in parsed) return setError(parsed.error);
    const { url } = parsed;
    const twin = runtimes.hosts().find((h) => h.id !== hostId && h.url === url);
    if (twin) return setError(`"${twin.label}" already has that address.`);
    const name = label.trim() || address.trim();
    // An untouched password stays; an emptied one is forgotten.
    const password = secret.touched ? secret.value.current || undefined : was.password;
    secret.set("");
    ui.actions.closeModal();
    runtimes.editHost(hostId, { label: name, url, password });
    if (url !== was.url || password !== was.password) ui.actions.toast(`Connecting to ${name}…`);
    else if (name !== was.label) ui.actions.toast(`Renamed to ${name}`, "success");
  };

  useKeyboard((k) => {
    if (k.name === "escape") return ui.actions.closeModal();
    if (k.name === "return" || k.name === "enter") return save();
    const step = k.name === "up" || (k.name === "tab" && k.shift) ? -1 : k.name === "tab" || k.name === "down" ? 1 : 0;
    if (step) setField((f) => EDIT_FIELDS[(EDIT_FIELDS.indexOf(f) + step + EDIT_FIELDS.length) % EDIT_FIELDS.length]!);
  });

  const roomy = height >= 22;
  const change = (set: (v: string) => void) => (v: string) => {
    set(v);
    setError(null);
  };
  const kept = !!was?.password && !secret.touched;
  const row = (name: EditField, title: string, children: ReactNode) => (
    <FormRow title={title} active={field === name} roomy={roomy} onPick={() => setField(name)}>{children}</FormRow>
  );
  return (
    <Overlay title="Edit host" width={64} height={roomy ? 19 : 9} footer="tab next field · ⏎ save · esc cancel">
      {row("address", "Address", <TextInput focused={field === "address"} value={address} placeholder="192.168.1.20:6767 or ws://box:6767" onInput={change(setAddress)} />)}
      {row("label", "Name", <TextInput focused={field === "label"} value={label} placeholder={address} onInput={change(setLabel)} />)}
      {row("password", kept ? "Password (saved; type to replace, ^U to forget)" : "Password (if the daemon has one)",
        <SecretText length={kept ? 8 : secret.length} room={overlayInner(64, width) - 6} active={field === "password"} placeholder={was?.password ? "will be forgotten on this device" : "none"} />)}
      {error ? <text fg={t.error}>{error}</text> : <text fg={t.subtle}>{"A new address or password connects again right away."}</text>}
    </Overlay>
  );
}

function FormRow({ title, active, roomy = true, onPick, children }: { title: string; active: boolean; roomy?: boolean; onPick: () => void; children: ReactNode }) {
  const t = useTheme();
  return (
    <box flexDirection="column" flexShrink={0} marginBottom={roomy ? 1 : 0} onMouseDown={onPick}>
      <text fg={active ? t.accent : t.muted} attributes={active ? TextAttributes.BOLD : TextAttributes.NONE} wrapMode="none">{title}</text>
      <Field active={active} height={roomy ? 3 : 1}>{children}</Field>
    </box>
  );
}

function TextInput(props: { focused: boolean; value: string; placeholder: string; onInput: (v: string) => void }) {
  const t = useTheme();
  return <input {...props} textColor={t.text} placeholderColor={t.subtle} backgroundColor={t.element} focusedBackgroundColor={t.element} cursorColor={t.accent} />;
}
