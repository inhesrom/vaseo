/** What the terminal client needs from the machine it runs on. The browser's version is web.ts. */
import { existsSync as exists, mkdtempSync, writeFileSync as write } from "node:fs";
import { homedir as osHome, tmpdir } from "node:os";
import { join } from "node:path";
import { paseoHere, type LocalDaemon } from "./local-daemon";
export { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export const IS_WEB = false;
/** Opens a file in whatever the system uses for it; false when nothing could be started. */
const launch = (file: string): boolean => {
  try {
    const cmd = process.platform === "darwin" ? ["open", file] : process.platform === "win32" ? ["cmd", "/c", "start", "", file] : ["xdg-open", file];
    Bun.spawn(cmd, { stdio: ["ignore", "ignore", "ignore"] });
    return true;
  } catch {
    return false;
  }
};
export const homedir = () => osHome();
/** Terminals copy through tools and OSC 52 (src/util/clipboard.ts), so there is nothing extra here. */
export const copyText: ((text: string) => Promise<boolean>) | null = null;
export const readText: (() => Promise<string | null>) | null = null;
export const readImage: (() => Promise<Uint8Array | null>) | null = null;
export const openTab: ((url: string) => boolean) | null = null;
/** Where the daemon is when nothing says otherwise; null means "look for a local one". */
export const pageDaemon: (() => { url: string; label: string } | null) = () => null;
/** Installs and starts Paseo on this machine. A page in a browser cannot. */
export const localDaemon: LocalDaemon | null = paseoHere;
/** Opens an HTML page in the browser: the file when it is on this machine, else a copy of it. */
export const showPage = async (file: string | null, read: () => Promise<Uint8Array>): Promise<boolean> => {
  // A daemon at a local address can still be another machine, through a tunnel.
  let page = file && exists(file) ? file : null;
  if (!page) {
    page = join(mkdtempSync(join(tmpdir(), "vaseo-")), "page.html");
    write(page, await read(), { mode: 0o600 });
  }
  return launch(page);
};
/** Opens an image in the system's viewer; false when it cannot. */
export const showImage = (bytes: Uint8Array, type: string): boolean => {
  try {
    const file = join(mkdtempSync(join(tmpdir(), "vaseo-")), `image.${type}`);
    write(file, bytes, { mode: 0o600 });
    return launch(file);
  } catch {
    return false;
  }
};
