// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
import { openTab } from "#platform";

/** Opens an http(s) URL in the user's browser; false if it isn't a web URL or can't launch. */
export function openUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (openTab) return openTab(url);
  const cmd =
    process.platform === "darwin" ? ["open", url]
    : process.platform === "win32" ? ["cmd", "/c", "start", "", url]
    : ["xdg-open", url];
  try {
    Bun.spawn(cmd, { stdio: ["ignore", "ignore", "ignore"] });
    return true;
  } catch {
    return false;
  }
}
