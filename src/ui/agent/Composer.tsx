// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { TOUCH } from "../../util/touch";
import { useTerminalDimensions } from "@opentui/react";
import { TextAttributes, type TextareaRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { lastLine, moveCursorTo } from "../../keyboard/cursor";
import { focusedMotions } from "../../keyboard/motions";
import { timelineKey } from "../../stores/session";
import { useApp, useSession, useUi } from "../../stores/context";
import { useTheme } from "../../theme/theme";
import { BAR } from "../soft";
import { composerHandle } from "./composer-handle";
import { useFocusLeaf, useLeafFocused } from "../workspace/leaf-context";
import { truncate } from "../text";
import type { AgentCommand } from "../../paseo/host-runtime";
import { usageLine, type UsagePart } from "../../paseo/usage";
import { usageColor } from "../modals/UsageModal";
import { inlineSkills, parseSlash, slashCompletion, slashMatches, slashQuery, visibleSlash, withAgentCommands, type SlashItem } from "./slash";
import { composerHeight, composerLineCount } from "./composer-size";
import { applyMention, filterMentions, mentionAt, replaceToken, skillAt, type MentionQuery } from "./mentions";
import { browseHistory, promptsOf, shouldBrowse, type Browse } from "./history";

const compactTokens = new Intl.NumberFormat("en-US", { notation: "compact" });

/** Lets the global Ctrl+C know whether to clear the composer instead of quitting. */

/** Used until the pane passes its own cap (half the body height). */
export const COMPOSER_MAX_LINES = 8;

export function Composer({ hostId, agentId, width, maxLines = COMPOSER_MAX_LINES, onHeight }: { hostId: string; agentId: string; width: number; maxLines?: number; onHeight?: (h: number) => void }) {
  const t = useTheme();
  const { ui, store, runtimes } = useApp();
  const mine = useLeafFocused();
  const focusLeaf = useFocusLeaf();
  const focused = useUi((s) => s.focus === "composer" && !s.modal) && mine;
  const draftKey = `${hostId}:${agentId}`;
  const draftText = useUi((x) => x.drafts[draftKey] ?? "");
  const images = useUi((x) => x.images[draftKey]);
  // The agent's own commands and skills, read when a / is first typed.
  const [agentCommands, setAgentCommands] = useState<AgentCommand[] | null>(null);
  const [commandsNote, setCommandsNote] = useState("");
  const slashList = withAgentCommands(visibleSlash({ ui, store, runtimes }), agentCommands ?? []);
  /** Null when they could not be read. */
  const loadCommands = async (): Promise<AgentCommand[] | null> => {
    try {
      const list = (await runtimes.get(hostId)?.agentCommands(agentId)) ?? [];
      setAgentCommands(list);
      setCommandsNote("");
      return list;
    } catch (err) {
      setCommandsNote(`Could not read this agent's own commands: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };
  const initial = useRef(ui.getState().drafts[draftKey] ?? "").current;
  const agent = useSession((s) => s.hosts[hostId]?.agents[agentId]);
  const usage = usageLine(useSession((s) => s.usage[timelineKey(hostId, agentId)]));
  const ref = useRef<TextareaRenderable>(null);
  // Keep the name, not the index: a command can disappear when the agent's status changes.
  const slashPick = useRef<string | null>(null);
  const [slashName, setSlashName] = useState<string | null>(null);
  const pickSlash = (name: string | null) => {
    slashPick.current = name;
    setSlashName(name);
  };
  /** Usable text columns: the bar (1) and padding (4). */
  const textWidth = Math.max(8, width - 5);
  const [lines, setLines] = useState(composerLineCount(initial, textWidth));
  const [sending, setSending] = useState(false);
  /** Set while Up/Down walk the prompt history; `shown` is the entry on screen. Typing ends the walk. */
  const walk = useRef<{ state: Browse; shown: string } | null>(null);
  // "@" completion: the token under the cursor, the workspace's files, and the highlighted row.
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [files, setFiles] = useState<string[] | null>(null);
  // "/skill" completion in the middle of a prompt. Keys can arrive before a render, so handlers read the ref.
  const skill = useRef<MentionQuery | null>(null);
  const [skillQuery, setSkillQuery] = useState<string | null>(null);
  /** What the "/" menu completes: the whole line, or the word under the cursor. */
  const slashEntry = (text: string) => (skill.current ? { text: `/${skill.current.query}`, list: inlineSkills(agentCommands ?? []) } : { text, list: slashList });
  const [pick, setPick] = useState(0);
  // The key handler is registered once, so it reads the index from a ref, not from the render.
  const pickRef = useRef(0);
  const choose = (next: number) => {
    pickRef.current = next;
    setPick(next);
  };
  const loadingFor = useRef<string | null>(null);
  const matches = useMemo(() => (mention && files ? filterMentions(files, mention.query) : []), [mention, files]);
  const mentionOpen = focused && !!mention && matches.length > 0;

  const slashOpen = focused && (slashQuery(draftText) !== null || skillQuery !== null);
  useEffect(() => {
    if (!slashOpen) return;
    if (!agentCommands) setCommandsNote("Reading this agent's commands and skills…");
    void loadCommands();
  }, [slashOpen, hostId, agentId]);

  // A restored draft sizes the layout immediately.
  // With a phone keyboard open there are few rows left: give them to the conversation.
  const cramped = useTerminalDimensions().height < 16;
  useEffect(() => onHeight?.(TOUCH ? (cramped ? 0 : 2) : composerHeight(lines, maxLines)), [cramped]);
  // Another workspace means another file list (the composer can be reused when the agent changes).
  useEffect(() => {
    setFiles(null);
    loadingFor.current = null;
  }, [agent?.workspaceId]);

  const sync = () => {
    const text = ref.current?.plainText ?? "";
    if (walk.current && walk.current.shown !== text) walk.current = null;
    ui.actions.setDraft(draftKey, text);
    pickSlash(null);
    const next = mentionAt(text, ref.current?.cursorOffset ?? 0);
    setMention((prev) => (prev?.start === next?.start && prev?.query === next?.query ? prev : next));
    choose(0);
    skill.current = next ? null : skillAt(text, ref.current?.cursorOffset ?? 0);
    setSkillQuery(skill.current?.query ?? null);
    const ws = agent?.workspaceId;
    if (next && ws && files === null && loadingFor.current !== ws) {
      loadingFor.current = ws;
      void runtimes
        .get(hostId)
        ?.mentionFiles(ws)
        .then((list) => setFiles(list))
        .catch(() => setFiles([]));
    }
    const n = composerLineCount(text, textWidth);
    if (n !== lines) {
      setLines(n);
      onHeight?.(composerHeight(n, maxLines));
    }
  };

  if (mine) {
  composerHandle.hasText = () => focused && !!ref.current?.plainText.length;
  composerHandle.clear = () => {
    ref.current?.setText("");
    sync();
  };
  composerHandle.insert = (text: string) => {
    ref.current?.insertText(text);
    sync();
  };
  composerHandle.attachImage = (image: { data: string; mimeType: string }) => {
    if (!ref.current) return false;
    ui.actions.attachImage(draftKey, { data: image.data, mimeType: image.mimeType as "image/png" });
    ui.actions.setFocus("composer");
    return true;
  };
  }

  const clear = () => {
    ref.current?.setText("");
    sync();
  };

  const send = async () => {
    const raw = ref.current?.plainText ?? "";
    let text = raw.trim();
    const attached = ui.getState().images[draftKey] ?? [];
    // An image on its own is a message ("look at this"); a "/" line never is.
    if ((!text && attached.length === 0) || sending) return;
    if (!text && attached.length) {
      setSending(true);
      ui.actions.dropImages(draftKey);
      try {
        await runtimes.get(hostId)!.send(agentId, "", { images: attached });
      } catch (err) {
        ui.actions.toast(`Not sent: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
      } finally {
        setSending(false);
      }
      return;
    }
    // "/fork" and friends act locally; the agent's own commands and anything else are a prompt.
    if (text.startsWith("/")) {
      const own = visibleSlash({ ui, store, runtimes });
      const name = text.slice(1).split(/\s/)[0]!.toLowerCase();
      let known = agentCommands;
      if (!known && !own.some((c) => c.name === name && !c.fallback)) {
        setSending(true);
        known = await loadCommands();
        setSending(false);
        if ((ref.current?.plainText ?? "") !== raw) return; // still being written
      }
      const list = withAgentCommands(own, known ?? []);
      // A row the arrows highlighted wins: Enter runs what the menu is showing.
      const picked = slashPick.current ? slashMatches(raw, list).find((c) => c.name === slashPick.current) : undefined;
      // A picked row was chosen before any arguments were typed, so it takes none.
      const parsed = picked ? { command: picked, args: "" } : parseSlash(text, list);
      if (!parsed && known) {
        ui.actions.toast(`No command for "${text.split(" ")[0]}". Use ↑↓ to pick a command or Tab to complete it.`, "error", 5000);
        return;
      }
      if (parsed && "run" in parsed.command) {
        clear();
        const { command, args } = parsed;
        try {
          await command.run({ ui, store, runtimes }, args);
        } catch (err) {
          ui.actions.toast(`${command.name}: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
        }
        return;
      }
      // Without the agent's list there is no telling what it knows, so the line goes as typed.
      if (parsed) text = `/${parsed.command.name}${parsed.args ? ` ${parsed.args}` : ""}`;
    }
    setSending(true);
    ui.actions.recordPrompt(draftKey, text);
    // Wherever you were reading, your message and its answer are at the end.
    const view = focusedMotions(ui.getState());
    if (view.tail) moveCursorTo(view, lastLine(view));
    walk.current = null;
    clear();
    const withImages = attached.length ? { images: attached } : undefined;
    if (attached.length) ui.actions.dropImages(draftKey);
    try {
      await runtimes.get(hostId)!.send(agentId, text, withImages);
    } catch (err) {
      ref.current?.setText(text);
      sync();
      ui.actions.toast(`Not sent: ${err instanceof Error ? err.message : String(err)}`, "error", 6000);
    } finally {
      setSending(false);
    }
  };

  /** Up in an empty box (or at the top of a recalled prompt) loads an earlier prompt; Down comes back. */
  const recall = (k: { preventDefault: () => void }, dir: "older" | "newer") => {
    const field = ref.current;
    if (!field) return;
    const text = field.plainText;
    if (!shouldBrowse(dir, text, field.cursorOffset, walk.current !== null)) return;
    const step = browseHistory(promptsOf(ui.getState().history[draftKey], store.getState().timelines[timelineKey(hostId, agentId)]?.entries), walk.current?.state ?? null, dir, text);
    if (!step) return;
    k.preventDefault();
    walk.current = step.state ? { state: step.state, shown: step.text } : null;
    field.setText(step.text);
    field.cursorOffset = step.text.length;
    sync();
  };

  /** Puts a completed command in place of the line, or a skill in place of the word under the cursor. */
  const fillSlash = (value: string) => {
    const field = ref.current;
    if (!field) return;
    const next = skill.current ? replaceToken(field.plainText, skill.current, field.cursorOffset, value) : { text: value, cursor: value.length };
    field.setText(next.text);
    field.cursorOffset = next.cursor;
    sync();
  };

  /** Replaces the "@" token with the picked path. */
  const completeMention = (path: string | undefined) => {
    const field = ref.current;
    if (!field || !path) return;
    const next = applyMention(field.plainText, field.cursorOffset, path);
    field.setText(next.text);
    field.cursorOffset = next.cursor;
    setMention(null);
    sync();
  };

  useKeyboard((k) => {
    if (!focused) return;
    // ^D drops pasted screenshots; it means nothing else while writing.
    if (k.ctrl && k.name === "d" && (ui.getState().images[draftKey]?.length ?? 0) > 0) {
      k.preventDefault();
      ui.actions.dropImages(draftKey);
      return;
    }
    // The mention menu owns the arrows, Tab and Enter while it is showing.
    if (mentionOpen) {
      if (k.name === "down" || (k.ctrl && k.name === "n")) {
        k.preventDefault();
        return choose((pickRef.current + 1) % matches.length);
      }
      if (k.name === "up" || (k.ctrl && k.name === "p")) {
        k.preventDefault();
        return choose((pickRef.current - 1 + matches.length) % matches.length);
      }
      if (k.name === "tab" || k.name === "return" || k.name === "enter") {
        k.preventDefault();
        return completeMention(matches[Math.min(pickRef.current, matches.length - 1)]);
      }
    if (k.name === "escape") {
        k.preventDefault();
        return setMention(null); // dismiss the list, stay in the composer
      }
    }
    if (k.name === "escape") {
      pickSlash(null);
      return ui.actions.setFocus("main");
    }
    if (!k.defaultPrevented && !k.shift && !k.ctrl && !k.meta && !k.super && (k.name === "up" || k.name === "down")) {
      const entry = slashEntry(ref.current?.plainText ?? "");
      const matches = slashMatches(entry.text, entry.list);
      if (matches.length > 0) {
        k.preventDefault();
        const dir = k.name === "up" ? -1 : 1;
        const i = matches.findIndex((c) => c.name === slashPick.current);
        const next = i < 0 ? (dir > 0 ? 0 : matches.length - 1) : (i + dir + matches.length) % matches.length;
        pickSlash(matches[next]!.name);
        return;
      }
    }
    if ((k.name === "up" || k.name === "down") && !k.ctrl && !k.meta && !k.shift) return recall(k, k.name === "up" ? "older" : "newer");
    // A skill the arrows picked goes into the text; without a pick, Enter sends as always.
    if (skill.current && slashPick.current && !k.shift && !k.meta && (k.name === "return" || k.name === "enter")) {
      k.preventDefault();
      return fillSlash(`/${slashPick.current} `);
    }
    // Tab belongs to the text you are writing: it completes a / command, or indents.
    // ⇧Tab cycles modes instead (a global command), and a key some command already
    // claimed (defaultPrevented) never seeds the draft — so only a bare Tab indents.
    if (k.name !== "tab" || k.shift || k.defaultPrevented) return;
    k.preventDefault();
    const { text, list } = slashEntry(ref.current?.plainText ?? "");
    const named = slashMatches(text, list);
    // No match: a command line is left alone, but in a prompt it is a path or the like.
    if (slashQuery(text) !== null && (named.length || !skill.current)) {
      if (!named.length) return;
      const typed = text.trim();
      const fill = fillSlash;
      const picked = named.find((c) => c.name === slashPick.current);
      if (picked) return fill(`/${picked.name} `);
      const value = slashCompletion(text, list)?.value ?? typed;
      const done = named.length === 1 || (value === typed && named.some((c) => `/${c.name}` === typed));
      if (done) return fill(`${value} `); // ready for its arguments
      if (value !== typed) return fill(value);
      return pickSlash(named[0]!.name); // nothing more in common: start choosing
    }
    ref.current?.insertText("  ");
    sync();
  });

  const running = agent?.status === "running";
  const mode = agent?.availableModes?.find((m) => m.id === agent.currentModeId)?.label ?? agent?.currentModeId ?? "";
  const model = agent?.model ?? agent?.provider ?? "";
  const slashShown = slashEntry(draftText);
  const slashMatchesNow = focused ? slashMatches(slashShown.text, slashShown.list) : [];
  const requestedThinking = agent?.thinkingOptionId;
  const effectiveThinking = agent?.effectiveThinkingOptionId;
  const thinking = requestedThinking && requestedThinking !== "default"
    ? requestedThinking
    : effectiveThinking && effectiveThinking !== "default" ? `${effectiveThinking} (default)` : "default";
  const hints = focused
    ? slashMatchesNow.length ? (skillQuery !== null ? "tab complete · ↑↓ pick · ⏎ send" : "↑↓ pick · ⏎ run · tab complete · esc") : `⏎ send · ⌥⏎ newline · ↑ history · ${running ? "^X stop · " : ""}esc`
    : running
      ? "i write · ^X stop"
      : "i to write";
  const shown = Math.max(1, Math.min(maxLines, lines));
  const modelStatus = [mode, model && `model ${model}`].filter(Boolean).join("  ·  ");
  const used = agent?.lastUsage?.contextWindowUsedTokens;
  const limit = agent?.lastUsage?.contextWindowMaxTokens;
  const tokenCount = used == null ? "" : `${compactTokens.format(used)} tokens`;
  const context = used != null && limit != null && limit > 0
    ? `${compactTokens.format(used)} / ${compactTokens.format(limit)} tokens (${Math.round(used / limit * 100)}%)`
    : tokenCount;
  const thinkingStatus = agent ? `thinking ${thinking}` : "";
  const statusTail = (usage: string) => [thinkingStatus, usage, sending ? "sending…" : ""].filter(Boolean).map((part) => `  ·  ${part}`).join("");
  const modelMin = Math.min(modelStatus.length, 16);
  // How much of the subscription is used stays whole or goes; key hints give way to it.
  const usageCells = usage.reduce((n, p) => n + p.text.length + 2, 0);
  const showUsage = usageCells > 0 && width - 4 - usageCells >= modelMin + statusTail(tokenCount).length;
  const room = width - 4 - (showUsage ? usageCells : 0);
  const tail = [context, tokenCount].map(statusTail).find((part) => part.length <= room - modelMin) ?? statusTail("");
  // Beside the usage there is less room: the model's whole name comes before a scrap of a hint.
  const spare = room - tail.length - (showUsage ? modelStatus.length : modelMin);
  const right = showUsage && spare < Math.min(8, hints.length) ? "" : truncate(hints, spare);
  const leftWidth = Math.max(0, room - right.length);
  // Clip long model names before they can push thinking and usage off the row.
  const left = truncate(
    `${truncate(modelStatus, Math.max(1, leftWidth - tail.length))}${tail}`,
    leftWidth,
  );

  if (TOUCH && cramped) return null;
  if (TOUCH) {
    return (
      <box height={2} flexShrink={0} paddingLeft={1} onMouseDown={() => ui.actions.openModal({ kind: "model" })}>
        <text fg={t.accent} attributes={TextAttributes.BOLD} wrapMode="none">{truncate([model.split("/").pop(), agent?.thinkingOptionId && agent.thinkingOptionId !== "default" ? agent.thinkingOptionId : null, mode].filter(Boolean).join(" · "), width - 2)}</text>
        {usage.length ? <Limits parts={usage} /> : null}
      </box>
    );
  }
  return (
    <box flexDirection="column" flexShrink={0}>
      <box
        border={["left"]}
        customBorderChars={BAR}
        borderColor={focused ? t.success : t.accent}
        backgroundColor={t.element}
        height={shown + 2}
        paddingTop={1}
        paddingLeft={2}
        paddingRight={2}
        flexDirection="row"
        onMouseDown={() => {
          focusLeaf();
          ui.actions.setFocus("composer");
        }}
      >
        <textarea
          ref={ref}
          flexGrow={1}
          initialValue={initial}
          focused={focused}
          placeholder={running ? "Agent is working — send to steer it…" : "Message the agent…"}
          placeholderColor={t.subtle}
          textColor={t.text}
          focusedTextColor={t.text}
          backgroundColor={t.element}
          focusedBackgroundColor={t.element}
          cursorColor={t.success}
          // Specific bindings first: a plain `return` binding would also swallow shift+return,
          // which submitted half-typed messages instead of adding a line.
          keyBindings={[
            { name: "return", shift: true, action: "newline" },
            { name: "return", meta: true, action: "newline" },
            { name: "linefeed", action: "newline" },
            { name: "return", action: "submit" },
            { name: "kpenter", action: "submit" },
          ]}
          onSubmit={() => void send()}
          onContentChange={sync}
        />
      </box>
      {mention && files === null ? (
        <text fg={t.subtle} wrapMode="none" paddingLeft={2}>{"  reading the workspace…"}</text>
      ) : null}
      {mentionOpen ? <MentionHints matches={matches} pick={pick} width={width} /> : null}
      {images?.length ? (
        <text fg={t.info} wrapMode="none" paddingLeft={2}>
          {`  ${images.length === 1 ? "1 image" : `${images.length} images`} attached · ^D drop`}
        </text>
      ) : null}
      <SlashHints matches={slashMatchesNow} selected={slashName} width={width} />
      {slashOpen && commandsNote ? <text fg={t.subtle} wrapMode="none" paddingLeft={2}>{` ${truncate(commandsNote, width - 4)}`}</text> : null}
      <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
        <text fg={t.accent} attributes={TextAttributes.BOLD} wrapMode="none">{left}</text>
        <box flexDirection="row" flexShrink={0}>
          {showUsage ? <Limits parts={usage} /> : null}
          <text fg={t.subtle} wrapMode="none">{right}</text>
        </box>
      </box>
    </box>
  );
}

/** How much of the agent's subscription is used. A click shows every limit. */
function Limits({ parts }: { parts: UsagePart[] }) {
  const t = useTheme();
  const { ui } = useApp();
  return (
    <box id="agent-usage" height={1} flexShrink={0} onMouseDown={(e) => {
      e.stopPropagation();
      ui.actions.openModal({ kind: "usage" });
    }}>
      <text wrapMode="none" selectable={false}>
        {parts.map((p, i) => <span key={i} fg={p.level === "ok" ? t.muted : usageColor(p.level, t)}>{`${p.text}  `}</span>)}
      </text>
    </box>
  );
}

/** The "@" menu above the box: the files the typed prefix matches, the highlighted one first. */
function MentionHints({ matches, pick, width }: { matches: string[]; pick: number; width: number }) {
  const t = useTheme();
  return (
    <box flexDirection="column" flexShrink={0} paddingLeft={2}>
      {matches.slice(0, 8).map((path, i) => {
        const sel = i === pick;
        return (
          <box key={path} height={1} backgroundColor={sel ? t.element : undefined}>
            <text wrapMode="none">
              <span fg={sel ? t.accent : t.subtle}>{sel ? "▌" : " "}</span>
              <span fg={sel ? t.text : t.muted}>{`@${truncate(path, Math.max(8, width - 8))}`}</span>
            </text>
          </box>
        );
      })}
    </box>
  );
}

function SlashHints({ matches, selected, width }: { matches: SlashItem[]; selected: string | null; width: number }) {
  const t = useTheme();
  if (matches.length === 0) return null;
  const max = 6;
  const index = matches.findIndex((c) => c.name === selected);
  const start = Math.max(0, Math.min(index - max + 1, matches.length - max));
  const shown = matches.slice(start, start + max);
  const nameW = Math.min(Math.max(...shown.map((c) => c.name.length)) + 1, Math.max(12, Math.floor(width / 2)));
  return (
    <box flexDirection="column" flexShrink={0} paddingLeft={2} paddingBottom={0}>
      {shown.map((c, i) => {
        const sel = start + i === index;
        return (
          <box key={c.name} height={1} backgroundColor={sel ? t.element : undefined}>
            <text wrapMode="none">
              <span fg={sel ? t.accent : t.subtle}>{sel ? "▌" : " "}</span>
              <span fg={"agent" in c ? t.info : t.accent}>{`/${truncate(c.name, nameW).padEnd(nameW)}`}</span>
              <span fg={sel ? t.text : t.muted}>{` ${truncate(c.hint || c.title, Math.max(8, width - nameW - 6))}`}</span>
            </text>
          </box>
        );
      })}
    </box>
  );
}
