/** True on phones and tablets. The page decides once, before the app loads (src/web/main.ts). */
export const TOUCH = !!(globalThis as { __vaseoTouch?: boolean }).__vaseoTouch;
const USUAL_COMPACT_COLS = 60;
/** Below this many columns only one pane shows at a time. */
export let COMPACT_COLS = USUAL_COMPACT_COLS;
/** Smaller text fits more columns, but a phone stays a phone: keep the limit at the same physical width. */
export function setCompactCols(usualCell: number, cell: number) {
  COMPACT_COLS = usualCell && cell ? Math.max(USUAL_COMPACT_COLS, Math.ceil((USUAL_COMPACT_COLS * usualCell) / cell)) : USUAL_COMPACT_COLS;
}
