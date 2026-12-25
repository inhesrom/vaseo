/** Types for vendor/opentui-web/dist/browser.js (OpenTUI's own package has no browser entry). */
declare module "@opentui/core/browser" {
  import type { CliRenderer, CliRendererConfig } from "@opentui/core";
  export type BrowserTerminalKey = import("@opentui/core").ParsedKey;
  export interface BrowserTerminalHost {
    getSize(): { cols: number; rows: number };
    write(data: string): void;
    onData(handler: (data: string) => void): () => void;
    onResize(handler: (size: { cols: number; rows: number }) => void): () => void;
  }
  export function createBrowserRenderer(
    host: BrowserTerminalHost,
    config?: Partial<CliRendererConfig> & { wasm?: string; assets?: { treeSitterWasm?: string; treeSitterWorker?: string; treeSitterAssetBase?: string } },
  ): Promise<CliRenderer>;
}
