/** True on phones and tablets. The page decides once, before the app loads (src/web/main.ts). */
export const TOUCH = !!(globalThis as { __vaseoTouch?: boolean }).__vaseoTouch;
/** Below this many columns only one pane shows at a time. */
export const COMPACT_COLS = 60;
