/** What the web client needs from the browser. Same exports as native.ts; "files" live in localStorage. */
const PREFIX = "vaseo:";
const at = (path: unknown) => PREFIX + String(path);
const missing = (path: unknown) => Object.assign(new Error(`ENOENT: no such file, '${String(path)}'`), { code: "ENOENT" });
const keysUnder = (dir: string) => Object.keys(localStorage).filter((k) => k.startsWith(`${at(dir)}/`));

export const existsSync = (path: unknown) => localStorage.getItem(at(path)) !== null || keysUnder(String(path)).length > 0;
export const readFileSync = (path: unknown, _encoding?: unknown): string => {
  const text = localStorage.getItem(at(path));
  if (text === null) throw missing(path);
  return text;
};
export const writeFileSync = (path: unknown, data: unknown, _options?: unknown) => localStorage.setItem(at(path), String(data));
export const appendFileSync = (path: unknown, data: unknown) => writeFileSync(path, (localStorage.getItem(at(path)) ?? "") + String(data));
export const renameSync = (from: unknown, to: unknown) => {
  writeFileSync(to, readFileSync(from));
  rmSync(from);
};
export const readdirSync = (dir: unknown) =>
  keysUnder(String(dir)).map((k) => k.slice(at(dir).length + 1)).filter((name) => !name.includes("/"));
export const rmSync = (path: unknown, _options?: unknown) => localStorage.removeItem(at(path));
export const mkdirSync = (_dir: unknown, _options?: unknown) => undefined;

export const IS_WEB = true;
export const homedir = () => "/home";
/** Browsers refuse this without HTTPS or a recent tap or key press; the caller reports that. */
export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};
export const readText = async () => {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
};
export const readImage = async () => {
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes("image/png")) return new Uint8Array(await (await item.getType("image/png")).arrayBuffer());
    }
  } catch {
    // no permission, or no image
  }
  return null;
};
export const localDaemon = null;
export const openTab = (url: string) => !!window.open(url, "_blank", "noopener") || true;
/** `vaseo web` puts the page and the daemon on one address: "/" and "/ws". */
export const pageDaemon = () => ({
  url: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
  label: location.hostname.split(".")[0] || "this host",
});
/**
 * Shows an HTML page over the whole page. It is someone else's code on the address that holds the
 * daemon's password, so its frame runs no scripts, and the page's own policy keeps it off the network.
 */
export const showPage = async (_file: string | null, read: () => Promise<Uint8Array>): Promise<boolean> => {
  const html = new TextDecoder().decode(await read());
  const dialog = document.getElementById("page") as HTMLDialogElement;
  const frame = dialog.querySelector("iframe")!;
  if (dialog.open) return true;
  frame.srcdoc = html;
  dialog.querySelector("button")!.onclick = () => dialog.close();
  dialog.onclose = () => frame.removeAttribute("srcdoc");
  dialog.showModal();
  return true;
};
/** Shows an image over the whole page. Not in a new tab: phones may refuse to open one for an image made here. */
export const showImage = (bytes: Uint8Array, type: string): boolean => {
  const viewer = document.getElementById("viewer") as HTMLDialogElement;
  if (viewer.open) return true;
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${type}` }));
  viewer.querySelector("img")!.src = url;
  viewer.onclick = () => viewer.close();
  viewer.onclose = () => URL.revokeObjectURL(url);
  viewer.showModal();
  return true;
};
