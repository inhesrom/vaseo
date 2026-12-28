/** Files that read better drawn than as source: Markdown and HTML. */
import { MarkdownRenderable, TextTableRenderable, type Renderable, type ScrollBoxRenderable } from "@opentui/core";
import type { AppContextValue } from "../../stores/context";
import { isHtmlPath, openPage } from "./html";

export const isMarkdownPath = (path: string) => /\.(md|markdown|mdx)$/i.test(path);
export const isRendered = (path: string) => isMarkdownPath(path) || isHtmlPath(path);

type App = Pick<AppContextValue, "ui" | "store" | "runtimes">;

export async function openInBrowser({ ui, store, runtimes }: App, hostId: string, workspaceId: string, path: string) {
  const host = store.getState().hosts[hostId];
  const workspace = host?.workspaces[workspaceId];
  const runtime = runtimes.get(hostId);
  if (!workspace || !runtime) return;
  const ok = await openPage(runtime, host!.config.url, workspace, path).catch(() => false);
  if (!ok) ui.actions.toast(`Couldn't open ${path}`, "error", 6000);
}

/** Shows a file drawn, in its tab. */
export function preview({ ui }: Pick<App, "ui">, path: string) {
  ui.actions.openFile(path);
  ui.actions.setFocus("main");
}

/** What `o` does with a changed file, or null when there is nothing to open. */
export function opener(file: { path: string; isDeleted?: boolean } | undefined): { title: string; open: (app: App, hostId: string, workspaceId: string) => void } | null {
  if (!file || file.isDeleted) return null;
  if (isMarkdownPath(file.path)) return { title: "preview", open: (app) => preview(app, file.path) };
  if (isHtmlPath(file.path)) return { title: "open in browser", open: (app, hostId, workspaceId) => void openInBrowser(app, hostId, workspaceId, file.path) };
  return null;
}

const textOf = (r: Renderable): string => [
  r instanceof TextTableRenderable ? r.content.flat().map((cell) => (cell ?? []).map((c) => c.text).join("")).join(" ") : (r as { plainText?: string }).plainText ?? "",
  ...r.getChildren().map((c) => textOf(c as Renderable)),
].join(" ");

/** The blocks of the document in a scroll box: their text, and the line each starts on. */
export function drawnBlocks(box: ScrollBoxRenderable): { text: string; line: number }[] {
  const find = (list: Renderable[]): MarkdownRenderable | undefined => list.map((r) => (r instanceof MarkdownRenderable ? r : find(r.getChildren() as Renderable[]))).find(Boolean);
  return (find(box.getChildren() as Renderable[])?.blocks ?? []).flatMap(({ renderable: r }) => (r ? [{ text: textOf(r).replace(/\n/g, " "), line: r.y - box.content.y }] : []));
}
