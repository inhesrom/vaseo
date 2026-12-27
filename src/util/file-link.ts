/** Links in a conversation that point at a file, such as [app.ts](src/app.ts:12) or file:///repo/src/app.ts#L12. */
export interface FileLink {
  path: string;
  /** From 1. */
  line?: number;
}

/** The file a link names, or null when it is an address of another kind. */
export function parseFileLink(target: string): FileLink | null {
  const at = /^(.*?)(?:#L?(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:(\d+)(?::\d+)?(?:-\d+)?|#[^/]*)?$/s.exec(target.trim())!;
  let path = at[1]!.replace(/^file:\/\/(localhost)?(?=\/)/i, "");
  // Anything else with a scheme (mailto:, javascript:, another host's file:) or no path is not ours to open.
  if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) return null;
  try {
    path = decodeURIComponent(path);
  } catch {
    // a file name with a plain % in it
  }
  const line = Number(at[2] ?? at[3]);
  return { path, ...(line > 0 ? { line } : {}) };
}

/** Joins and tidies a path; ".." stops at the root. */
function resolvePath(from: string, path: string): string {
  const out: string[] = [];
  for (const part of (path.startsWith("/") ? path : `${from}/${path}`).split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return `/${out.join("/")}`;
}

/** A path as the workspace's file tree has it, or null when it is outside. Relative ones start where the agent works. */
export function pathInWorkspace(path: string, root: string, cwd: string | null | undefined): string | null {
  const base = resolvePath("", root);
  const full = resolvePath(cwd || base, path);
  return full.startsWith(`${base === "/" ? "" : base}/`) ? full.slice(base === "/" ? 1 : base.length + 1) : null;
}
