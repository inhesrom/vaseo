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

/** The page's content as markdown; "" when there is none, as in pages that scripts draw. */
export const htmlToMarkdown = (html: string): string => translator.translate(html).trim();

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
