// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { useKeyboard } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import type { HostRuntime } from "../../paseo/host-runtime";
import { useTheme } from "../../theme/theme";
import { completeFolder } from "../modals/folder-complete";
import { Field } from "../soft";

/** Expands `~`, strips quotes and trailing slashes; the daemon needs an absolute path. */
export function normalizeFolderPath(input: string, home: string): { path: string } | { error: string } {
  let s = input.trim().replace(/^['"]+|['"]+$/g, "");
  if (!s) return { error: "Enter a folder, e.g. ~/Lab/new-project" };
  if (s === "~") s = home;
  else if (s.startsWith("~/")) s = `${home}/${s.slice(2)}`;
  if (!s.startsWith("/")) return { error: "Start with / or ~" };
  return { path: s.replace(/\/+$/, "") || "/" };
}

/** A path on the chosen host, with Tab completion from that host. */
export function FolderPicker({ runtime, initial, mustExist, hint, host, onHost, onNeed, onPick, onCancel }: {
  runtime: Pick<HostRuntime, "home" | "listDirs"> | undefined;
  initial: string;
  /** A folder that is missing is only made after asking. */
  mustExist: boolean;
  hint: string;
  /** Shown when there are several hosts to choose from. */
  host?: string;
  /** Goes to the next or previous host with what was typed. Mount again (by key) for the new one. */
  onHost?: (d: 1 | -1, typed: string) => void;
  /** What Enter does instead, while the host needs something first. */
  onNeed?: () => void;
  onPick: (path: string, create: boolean, full: boolean) => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  const [path, setPath] = useState(initial);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [candidates, setCandidates] = useState<string[]>([]);
  /** The missing folder that was just asked about. */
  const asked = useRef<string | null>(null);
  const live = useRef(path);
  live.current = path;
  const busy = useRef(false);
  /** An answer that comes after leaving, or from the host before this one, must not choose anything. */
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  /** Folder listings, so Tab is instant after the first look. */
  const listings = useRef(new Map<string, string[]>());

  const list = async (dir: string) => {
    const known = listings.current.get(dir);
    if (known) return known;
    const found = await runtime!.listDirs(dir);
    listings.current.set(dir, found);
    return found;
  };
  /** Runs one thing at a time, and says what went wrong. */
  const attempt = async (work: () => Promise<void>) => {
    if (busy.current) return;
    if (!runtime) return setNote({ text: "This host is not connected", error: true });
    busy.current = true;
    try {
      await work();
    } catch (err) {
      setNote({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      busy.current = false;
    }
  };
  const complete = () => attempt(async () => {
    const home = await runtime!.home();
    const typed = live.current;
    const dir = completeFolder(typed, [], home).listDir;
    const entries = await list(dir).catch(() => {
      throw new Error(`Can't read ${dir}`);
    });
    const done = completeFolder(typed, entries, home);
    setPath(done.value);
    setNote(null);
    setCandidates(done.candidates.length > 1 ? done.candidates : []);
  });
  const pick = (full: boolean) => attempt(async () => {
    const parsed = normalizeFolderPath(live.current, await runtime!.home());
    if (gone.current) return;
    if ("error" in parsed) return setNote({ text: parsed.error, error: true });
    if (!mustExist || asked.current === parsed.path) return onPick(parsed.path, asked.current === parsed.path, full);
    const exists = await runtime!.listDirs(parsed.path).then(() => true, () => false);
    if (gone.current) return;
    if (exists) return onPick(parsed.path, false, full);
    asked.current = parsed.path;
    setNote({ text: `${parsed.path} does not exist yet. ⏎ again creates it.` });
  });

  useKeyboard((k) => {
    if (k.name === "escape") return onCancel();
    if (k.name === "tab") {
      k.preventDefault();
      return void complete();
    }
    if (onHost && (k.name === "up" || k.name === "down")) {
      k.preventDefault();
      return onHost(k.name === "up" ? -1 : 1, live.current);
    }
    if (k.name === "return" || k.name === "enter") {
      k.preventDefault();
      return onNeed ? onNeed() : void pick(false);
    }
    if (k.ctrl && k.name === "o") {
      k.preventDefault();
      return onNeed ? onNeed() : void pick(true);
    }
  });

  return (
    <box flexDirection="column">
      {host ? (
        <box id="folder-host" height={1} marginBottom={1} flexShrink={0} flexDirection="row" onMouseDown={(e) => { if (e.button === 0) onHost?.(1, live.current); }}>
          <text fg={t.muted} wrapMode="none">{"Host  "}</text>
          <text fg={t.text} wrapMode="none">{host}</text>
          {onHost ? <text fg={t.subtle} wrapMode="none">{"  ↑↓ change"}</text> : null}
        </box>
      ) : null}
      <Field active>
        <input
          focused
          value={path}
          placeholder="~/Lab/my-project"
          onInput={(v: string) => {
            setPath(v);
            setNote(null);
            asked.current = null;
          }}
          textColor={t.text}
          placeholderColor={t.subtle}
          backgroundColor={t.element}
          focusedBackgroundColor={t.element}
          cursorColor={t.accent}
        />
      </Field>
      <box height={1} flexShrink={0} />
      {note ? <text fg={note.error ? t.error : t.warning} wrapMode="word">{note.text}</text>
        : candidates.length ? candidates.slice(0, 8).map((name) => <text key={name} fg={t.muted} wrapMode="none">{`  ${name}/`}</text>)
        : <text fg={t.subtle} wrapMode="word">{hint}</text>}
      {!note && candidates.length > 8 ? <text fg={t.subtle}>{`  … ${candidates.length - 8} more`}</text> : null}
    </box>
  );
}
