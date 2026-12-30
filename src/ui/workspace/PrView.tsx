// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/** The pull request as a tab: what the side panel shows, plus the reviews and comments. */
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useEffect, useRef, useState } from "react";
import { runCommand, viewShouldIgnore } from "../../keyboard/dispatch";
import { focusedMotions, useMotions } from "../../keyboard/motions";
import type { PrComment } from "../../paseo/changes";
import { emptyChanges } from "../../paseo/changes";
import { useApp, useSession } from "../../stores/context";
import { changesKey } from "../../stores/session";
import { useTheme } from "../../theme/theme";
import { useSyntaxStyle } from "../../theme/syntax";
import { Links } from "../links";
import { openUrl } from "../../util/open-url";
import { Markdown } from "../agent/Markdown";
import { prLines } from "../explorer/pr-model";
import { toneColor } from "../explorer/PrTab";
import { BAR } from "../soft";
import { relativeTime } from "../time";
import { useLeafIsFocused } from "./leaf-context";
import { scrollKeys } from "./scroll-keys";

const EMPTY = emptyChanges();

export function PrView({ hostId, workspaceId, width, height }: { hostId: string; workspaceId: string; width: number; height: number }) {
  const t = useTheme();
  const { ui, runtimes } = useApp();
  const syntaxStyle = useSyntaxStyle();
  const state = useSession((s) => s.changes[changesKey(hostId, workspaceId)] ?? EMPTY);
  const [talk, setTalk] = useState<{ items: PrComment[]; error?: string } | null>(null);
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const mine = useLeafIsFocused();
  const url = state.pr?.url;

  const load = () => {
    const runtime = runtimes.get(hostId);
    void runtime?.loadChanges(workspaceId, { pr: true });
  };
  useEffect(load, [hostId, workspaceId]);
  useEffect(() => {
    if (!url) return setTalk(null);
    let current = true;
    void runtimes.get(hostId)?.loadPrTimeline(workspaceId).then((r) => current && setTalk(r));
    return () => {
      current = false;
    };
  }, [hostId, workspaceId, url, state.fetchedAt === 0]);

  const open = () => {
    if (url) ui.actions.toast(openUrl(url) ? "Opened in your browser" : `Couldn't open it: ${url}`, "info", 6000);
  };
  useKeyboard((k) => {
    if (viewShouldIgnore(k) || ui.getState().focus !== "main" || !mine()) return;
    if (scrollKeys(k, focusedMotions(ui.getState()), height)) return;
    if (k.name === "r") return load();
    if (k.name === "o") return open();
    if ((k.name === "return" || k.name === "c") && state.prLoaded && !state.pr && state.checkout?.isGit !== false) runCommand("pr.create");
  });

  useMotions({ box: () => scrollRef.current, doc: `${hostId}:${workspaceId}`, foot: 1 });
  const wide = Math.min(width - 1, 100);
  return (
    <scrollbox ref={scrollRef} width={width} height={height} scrollY contentOptions={{ flexDirection: "column", paddingRight: 1 }}>
      {prLines(state, wide).map((line, i) => (
        <box key={i} height={1} flexShrink={0} onMouseDown={() => line.some((s) => s.text === url) && open()}>
          <text wrapMode="none">
            {line.length === 0 ? " " : line.map((s, n) => (
              <span key={n} fg={toneColor(s.tone, t)} attributes={s.bold ? TextAttributes.BOLD : TextAttributes.NONE}>{s.text}</span>
            ))}
          </text>
        </box>
      ))}
      {state.pr ? (
        <box flexDirection="column" flexShrink={0} marginTop={1} width={wide}>
          <text fg={t.muted} attributes={TextAttributes.BOLD}>{"Conversation"}</text>
          {!talk ? <text fg={t.subtle}>{"Loading…"}</text> : null}
          {talk?.error ? <text fg={t.warning} wrapMode="word">{talk.error}</text> : null}
          {talk && !talk.error && talk.items.length === 0 ? <text fg={t.subtle}>{"No reviews or comments yet"}</text> : null}
          {talk?.items.map((c) => (
            <box key={c.id} flexShrink={0} marginTop={1} border={["left"]} customBorderChars={BAR} backgroundColor={t.raised} flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}
              borderColor={c.verdict === "approved" ? t.success : c.verdict === "changes_requested" ? t.error : c.resolved ? t.border : t.info}>
              <text wrapMode="word">
                <span fg={t.text} attributes={TextAttributes.BOLD}>{c.author}</span>
                <span fg={c.verdict === "approved" ? t.success : c.verdict === "changes_requested" ? t.error : t.subtle}>{c.verdict === "approved" ? "  approved" : c.verdict === "changes_requested" ? "  asked for changes" : ""}</span>
                <span fg={t.subtle}>{`  ${relativeTime(new Date(c.at).toISOString())}${c.where ? `  ${c.where}` : ""}${c.resolved ? "  resolved" : ""}`}</span>
              </text>
              {c.body ? <Links flexShrink={0}><Markdown content={c.body} syntaxStyle={syntaxStyle} fg={t.muted} /></Links> : null}
            </box>
          ))}
        </box>
      ) : null}
      <box height={1} flexShrink={0} />
    </scrollbox>
  );
}
