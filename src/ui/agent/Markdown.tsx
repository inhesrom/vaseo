// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { BoxRenderable, TextRenderable, type CliRenderer, type MarkdownOptions, type SyntaxStyle } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { useMemo } from "react";
import { commandContext } from "../../keyboard/dispatch";
import { useTheme, type Theme } from "../../theme/theme";
import { TOUCH } from "../../util/touch";
import { localImages, PictureRenderable, type LoadImage } from "../images";
import { mermaidToText } from "./mermaid";

/** Copies a code block as it was written: not wrapped, and without what is drawn around it. */
function copyButton(renderer: CliRenderer, text: string, t: Theme) {
  const label = new TextRenderable(renderer, { content: "⧉ copy", fg: t.muted, selectable: false, wrapMode: "none" });
  const button = new BoxRenderable(renderer, { flexShrink: 0, height: TOUCH ? 2 : 1, paddingLeft: 1 });
  button.add(label);
  button.onMouseDown = (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    commandContext()?.copy?.(text);
    label.content = "✓ copied";
    label.fg = t.success;
    setTimeout(() => {
      if (label.isDestroyed) return;
      label.content = "⧉ copy";
      label.fg = t.muted;
    }, 1500);
  };
  return button;
}

/**
 * The agent's markdown, with ```mermaid fences drawn as diagrams.
 * Unfinished (still streaming) or invalid diagrams fall back to the plain code block.
 */
export function Markdown({ content, syntaxStyle, fg, streaming, loadImage }: { content: string; syntaxStyle: SyntaxStyle; fg: string; streaming?: boolean; /** Reads images on the host; without it they stay text. */ loadImage?: LoadImage }) {
  const renderer = useRenderer();
  const t = useTheme();
  const renderBlock = useMemo<MarkdownOptions["renderBlock"]>(
    () => (block, ctx) => {
      if (block.kind !== "code") {
        const { images, only } = loadImage && block.raw.includes("![") ? localImages(block.raw) : { images: [], only: false };
        if (!images.length) return undefined;
        const box = new BoxRenderable(renderer, { flexDirection: "column", flexShrink: 0, width: "100%", gap: 1 });
        const text = only ? null : ctx.defaultRender();
        if (text) box.add(text);
        for (const { source, label } of images) box.add(new PictureRenderable(renderer, { source, label, load: loadImage!, color: t.subtle }));
        return box;
      }
      const code = block as typeof block & { lang?: string; text: string; closed?: boolean };
      const lang = (code.lang ?? "").trim().toLowerCase();

      if (lang === "mermaid" && code.closed) {
        const diagram = mermaidToText(code.text);
        if (diagram) {
          const box = new BoxRenderable(renderer, {
            border: true,
            borderStyle: "rounded",
            borderColor: t.border,
            title: " diagram ",
            titleAlignment: "left",
            paddingLeft: 1,
            paddingRight: 1,
            flexDirection: "column",
            alignSelf: "flex-start",
            flexShrink: 0,
          });
          box.add(new TextRenderable(renderer, { content: diagram, fg: t.text, wrapMode: "none" }));
          return box;
        }
      }

      // Every other code block: a raised panel with a dim language label and a copy button, so code never blends into prose.
      const inner = ctx.defaultRender();
      if (!inner) return undefined;
      const panel = new BoxRenderable(renderer, {
        backgroundColor: t.raised,
        paddingLeft: 1,
        paddingRight: 1,
        flexDirection: "column",
        flexShrink: 0,
      });
      const head = new BoxRenderable(renderer, { flexDirection: "row", justifyContent: "space-between", flexShrink: 0 });
      head.add(new TextRenderable(renderer, { content: lang, fg: t.subtle }));
      head.add(copyButton(renderer, code.text, t));
      panel.add(head);
      panel.add(inner);
      return panel;
    },
    [renderer, t, loadImage],
  );
  // The same object each time: a new one rebuilds every block, and pictures would load again.
  const tableOptions = useMemo<MarkdownOptions["tableOptions"]>(() => ({ style: "grid", widthMode: "content", columnFitter: "balanced", cellPaddingX: 1, borderColor: t.border }), [t]);
  return (
    <markdown
      content={content}
      syntaxStyle={syntaxStyle}
      renderBlock={renderBlock}
      streaming={streaming}
      conceal
      fg={fg}
      tableOptions={tableOptions}
    />
  );
}
