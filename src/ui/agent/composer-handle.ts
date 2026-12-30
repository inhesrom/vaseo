// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/** What the app (and the global key handler) can ask the open composer to do. */
export const composerHandle = {
  hasText: () => false,
  clear: () => {},
  /** Inserts text at the cursor; used when a terminal sends ⌘V as a key instead of pasting. */
  insert: (_text: string) => {},
  /** A screenshot on the clipboard, for the next message; false outside the composer. */
  attachImage: (_image: { data: string; mimeType: string }) => false,
};
