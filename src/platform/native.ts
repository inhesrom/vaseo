/** What the terminal client needs from the machine it runs on. The browser's version is web.ts. */
import { homedir as osHome } from "node:os";
export { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export const IS_WEB = false;
export const homedir = () => osHome();
/** Terminals copy through tools and OSC 52 (src/util/clipboard.ts), so there is nothing extra here. */
export const copyText: ((text: string) => Promise<boolean>) | null = null;
export const readText: (() => Promise<string | null>) | null = null;
export const readImage: (() => Promise<Uint8Array | null>) | null = null;
export const openTab: ((url: string) => boolean) | null = null;
/** Where the daemon is when nothing says otherwise; null means "look for a local one". */
export const pageDaemon: (() => { url: string; label: string } | null) = () => null;
