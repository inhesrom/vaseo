// Modified from patteo (https://github.com/achintya-7/patteo) by Ian Hersom, 2026. See NOTICE.
/**
 * Syntax colours for the diff view. The daemon tokenizes each line (a style class per
 * token); this turns a class into a theme colour and wraps tokens to the row's width.
 * Pure apart from the Theme lookup, so the mapping is unit-tested.
 */
import { mixHex } from "../../theme/color";
import type { DiffToken } from "../../paseo/changes";
import { cellsOf } from "../text";
import type { Theme } from "../../theme/theme";

export type SyntaxRole = "keyword" | "string" | "number" | "comment" | "function" | "type" | "definition" | "operator" | "punctuation" | "tag" | "plain";

/** Buckets the daemon's style classes; anything unfamiliar stays plain text. */
export function syntaxRole(style: string | null | undefined): SyntaxRole {
  if (!style) return "plain";
  const s = style.toLowerCase();
  if (/comment/.test(s)) return "comment";
  if (/keyword|modifier|storage|control|import/.test(s)) return "keyword";
  if (/string|regexp|escape|char/.test(s)) return "string";
  if (/number|integer|float|bool|null|atom|constant|literal/.test(s)) return "number";
  if (/function|method|call/.test(s)) return "function";
  if (/class|type|interface|enum|namespace|struct/.test(s)) return "type";
  if (/definition|declaration/.test(s)) return "definition";
  if (/operator/.test(s)) return "operator";
  if (/punctuation|bracket|delimiter|separator/.test(s)) return "punctuation";
  if (/tag|attribute|selector/.test(s)) return "tag";
  return "plain";
}

export function roleColor(role: SyntaxRole, t: Theme): string {
  switch (role) {
    case "keyword": return t.accent;
    case "string": return t.success;
    case "number": return t.warning;
    case "type": return t.warning;
    case "function": return t.info;
    case "definition": return t.info;
    case "tag": return t.accent;
    case "comment": return t.subtle;
    case "operator": return t.muted;
    case "punctuation": return t.muted;
    default: return t.text;
  }
}

/** Colour for a token; `dim` pulls it toward the surface, for unchanged context lines. */
export function tokenColor(style: string | null, t: Theme, dim: boolean): string {
  const color = roleColor(syntaxRole(style), t);
  return (dim ? mixHex(color, t.overlay, 0.6) : undefined) ?? color;
}

/** Tabs become two spaces; CRs go. Applied to tokens and plain text alike so widths agree. */
export const cleanCode = (text: string) => text.replace(/\r/g, "").replace(/\t/g, "  ");

/** The line's tokens, or null when they don't add up to `content` (so the caller falls back to plain text). */
export function lineTokens(tokens: DiffToken[], content: string): DiffToken[] | null {
  const cleaned = tokens.map((tk) => ({ text: cleanCode(tk.text), style: tk.style }));
  return cleaned.map((tk) => tk.text).join("") === cleanCode(content) ? cleaned : null;
}

/** Breaks a line into rows of at most `width` cells: at a space where the row has one in its second half, else anywhere. */
export function wrapTokens(tokens: DiffToken[], width: number): DiffToken[][] {
  const chars = tokens.flatMap(({ text, style }) => [...text].map((ch) => ({ ch, style })));
  const rows: DiffToken[][] = [];
  let from = 0;
  do {
    let to = from;
    let cells = 0;
    let space = 0;
    while (to < chars.length && cells + cellsOf(chars[to]!.ch) <= width) {
      cells += cellsOf(chars[to]!.ch);
      to++;
      if (chars[to - 1]!.ch === " " && cells > width / 2) space = to;
    }
    const between = chars[to]?.ch === " "; // the space it breaks at is not drawn
    if (to < chars.length && !between) to = space || Math.max(to, from + 1);
    const row: DiffToken[] = [];
    for (const { ch, style } of chars.slice(from, to)) {
      const last = row.at(-1);
      if (last && last.style === style) last.text += ch;
      else row.push({ text: ch, style });
    }
    rows.push(row);
    from = to + (between ? 1 : 0);
  } while (from < chars.length);
  return rows;
}
