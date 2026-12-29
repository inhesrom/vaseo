/**
 * Makes ghostty-web draw faster. It is written for one shell in a page; here it draws the whole app,
 * and what it does is then slow enough to feel:
 *
 * - For every row it draws, it reads and unpacks the whole screen again. Here a draw reads it once.
 * - It draws blanks, and fills the background of every cell. Here that is skipped where it shows nothing.
 * - It draws on its own clock, so what was written waits for the next turn, often a frame later. Here
 *   it is drawn as soon as it is written; its own loop then finds nothing left to do.
 *
 * This reaches into parts that ghostty-web does not document, so what is not there is left alone.
 */
import { solidHex } from "../theme/color";

interface Cell {
  codepoint: number;
  flags: number;
  grapheme_len: number;
  hyperlink_id: number;
  width: number;
  fg_r: number;
  fg_g: number;
  fg_b: number;
  bg_r: number;
  bg_g: number;
  bg_b: number;
}
interface Screen {
  cols: number;
  rows: number;
  update(): unknown;
  /** All cells, in an array that is used again by the next call. */
  getViewport(): Cell[];
  getLine(y: number): Cell[] | null;
}
interface Renderer {
  render(screen: Screen, all?: boolean, ...rest: unknown[]): void;
  renderCellText(cell: Cell, x: number, y: number): void;
  hoveredLinkRange?: unknown;
  renderCellBackground(cell: Cell, x: number, y: number): void;
  currentSelectionCoords?: unknown;
  theme?: { background: string };
  metrics: { width: number; height: number };
  ctx: { fillStyle: unknown; fillRect(x: number, y: number, width: number, height: number): void };
}
export interface DrawnTerminal {
  write(data: string | Uint8Array, done?: () => void): void;
  renderer?: Renderer;
  wasmTerm?: Screen;
  viewportY: number;
  scrollbarOpacity?: number;
}

/** Underline and strikethrough, which show on a blank cell too. */
const LINES = 4 | 8;
const INVERSE = 16;
const SPACE = 32;

/** Draws now: everything, or only the rows that changed. */
export function redraw(term: DrawnTerminal, all = true) {
  if (term.renderer && term.wasmTerm) term.renderer.render(term.wasmTerm, all, term.viewportY, term, term.scrollbarOpacity);
}

const rgb = (hex: string) => parseInt(solidHex(hex)?.slice(1) ?? "0", 16);

export function drawFast(term: DrawnTerminal, hidden = () => document.hidden) {
  const { renderer, wasmTerm } = term;
  if (typeof renderer?.render !== "function" || typeof wasmTerm?.getViewport !== "function" || typeof wasmTerm.update !== "function") return;

  const render = renderer.render.bind(renderer);
  /** What each row is filled with before its cells are drawn. */
  let base = 0;
  renderer.render = (screen, ...rest) => {
    base = rgb(renderer.theme?.background ?? "");
    let cells: Cell[] | null = null;
    const getLine = screen.getLine;
    screen.getLine = (y) => {
      if (y < 0 || y >= screen.rows) return null;
      if (!cells) {
        screen.update();
        cells = screen.getViewport();
      }
      return cells.slice(y * screen.cols, (y + 1) * screen.cols);
    };
    try {
      render(screen, ...rest);
    } finally {
      // Others keep the lines they ask for, so they need copies.
      screen.getLine = getLine;
    }
  };

  if (typeof renderer.renderCellText === "function") {
    const text = renderer.renderCellText.bind(renderer);
    renderer.renderCellText = (cell, x, y) => {
      const blank = (cell.codepoint === SPACE || cell.codepoint === 0) && !cell.grapheme_len;
      if (blank && !(cell.flags & LINES) && !cell.hyperlink_id && !renderer.hoveredLinkRange) return;
      text(cell, x, y);
    };
  }

  if (typeof renderer.renderCellBackground === "function" && renderer.ctx && renderer.metrics) {
    const background = renderer.renderCellBackground.bind(renderer);
    renderer.renderCellBackground = (cell, x, y) => {
      if (renderer.currentSelectionCoords) return background(cell, x, y);
      const color = cell.flags & INVERSE ? (cell.fg_r << 16) | (cell.fg_g << 8) | cell.fg_b : (cell.bg_r << 16) | (cell.bg_g << 8) | cell.bg_b;
      if (color === base) return;
      if (color) return background(cell, x, y);
      // ghostty-web takes black for "no colour" and would leave the row's own.
      const { width, height } = renderer.metrics;
      renderer.ctx.fillStyle = "#000000";
      renderer.ctx.fillRect(x * width, y * height, width * cell.width, height);
    };
  }

  const write = term.write.bind(term);
  term.write = (data, done) => {
    write(data, done);
    // A page nobody sees is drawn when it is shown again.
    if (!hidden()) redraw(term, false);
  };
}
