/** HTML files, drawn as the document they describe instead of as source. */
import { NodeHtmlMarkdown } from "node-html-markdown";
import { showPage } from "#platform";
import { isLocalHostUrl } from "../../config/hosts";
import type { HostRuntime } from "../../paseo/host-runtime";
import type { PaseoWorkspace } from "@getpaseo/client";
import { workspaceDirectory } from "../sidebar/menu-model";
import { parentDir } from "../../paseo/files";

export const isHtmlPath = (path: string) => /\.x?html?$/i.test(path);

// Controls and drawings have no text worth reading. Scripts, styles and the head are left out already.
const translator = new NodeHtmlMarkdown({ ignore: ["svg", "canvas", "iframe", "template", "button", "select", "textarea"], bulletMarker: "-" });

/** Tags that need no closing one, so many in a row are not nesting. */
const LOOSE = new Set("area base br col embed hr img input link meta source track wbr p li dt dd tr td th thead tbody tfoot option".split(" "));
const MAX_DEPTH = 400;
/** The translator's time grows steeply with nesting: thousands of open tags would freeze the app. */
function tooDeep(html: string): boolean {
  let depth = 0;
  for (const [, close, name] of html.matchAll(/<(\/?)([a-z][\w-]*)/gi)) {
    if (LOOSE.has(name!.toLowerCase())) continue;
    depth = close ? Math.max(0, depth - 1) : depth + 1;
    if (depth > MAX_DEPTH) return true;
  }
  return false;
}

/**
 * The page's content as markdown; "" when there is none, as in pages that scripts draw, and null
 * when it cannot be read as a page.
 */
export function htmlToMarkdown(html: string): string | null {
  if (tooDeep(html)) return null;
  try {
    return translator.translate(html).trim();
  } catch {
    return null;
  }
}

/** Where an image in a page is, from the workspace folder. Addresses with a scheme stay as they are. */
export function besidePage(page: string, source: string): string {
  if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(source)) return source;
  const dir = parentDir(page);
  return dir ? `${dir}/${source}` : source;
}

/**
 * Opens the page as a browser draws it. On this machine that is the file itself, so what it loads
 * from beside it works; from another host it is a copy, and in the web client a page without scripts.
 */
export async function openPage(runtime: HostRuntime, hostUrl: string, workspace: PaseoWorkspace, path: string): Promise<boolean> {
  const dir = workspaceDirectory(workspace);
  const file = isLocalHostUrl(hostUrl) && dir ? `${dir}/${path}` : null;
  return showPage(file, () => runtime.fileBytes(workspace.id, path));
}
