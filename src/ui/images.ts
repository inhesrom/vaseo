/**
 * Images in a conversation or a file tab. OpenTUI draws them with the terminal's own graphics, or
 * with coloured blocks where it has none; the web client lays the real picture over those
 * (src/web/image-layer.ts).
 */
import { BoxRenderable, ImageRenderable, TextRenderable, type BoxOptions, type RenderContext } from "@opentui/core";
import { extend } from "@opentui/react";
import { IS_WEB } from "#platform";
import { openImage } from "../util/open-image";

export type LoadImage = (source: string) => Promise<Uint8Array>;

/** Rows a picture may take in a conversation. */
export const PICTURE_ROWS = 24;
/** A cell's width in pixels when the terminal does not say. */
const CELL_PX = 9;

/** The size of a cell in pixels, where only the page around the terminal knows it. */
let pageCell: { width: number; height: number } | null = null;
export function setCellSize(width: number, height: number) {
  if (pageCell && Math.abs(pageCell.width - width) < 0.01 && Math.abs(pageCell.height - height) < 0.01) return;
  pageCell = { width, height };
  for (const shown of shownPictures) shown.fit();
}

/** A picture on screen, for the web client. */
export interface ShownPicture {
  fit: () => void;
  image: ImageRenderable;
  bytes: Uint8Array;
}
export const shownPictures = new Set<ShownPicture>();

export interface PictureOptions extends BoxOptions {
  source: string;
  load: LoadImage;
  label: string;
  maxRows?: number;
  /** Colour of the line shown while it loads, or instead of it. */
  color?: string;
}

/** One picture, as large as it is but no larger than its place. It loads when it first comes into view. */
export class PictureRenderable extends BoxRenderable {
  maxRows: number;
  private image: ImageRenderable | null = null;
  private shown: ShownPicture | null = null;
  private readonly note: TextRenderable;
  private started = false;

  constructor(ctx: RenderContext, { source, load, label, maxRows, color, ...box }: PictureOptions) {
    super(ctx, { flexDirection: "column", flexShrink: 0, width: "100%", ...box });
    this.maxRows = maxRows ?? PICTURE_ROWS;
    this.note = new TextRenderable(ctx, { content: `▧ ${label} · loading…`, fg: color, wrapMode: "word" });
    this.add(this.note);
    this.onSizeChange = () => this.fit();
    this.renderBefore = () => {
      if (this.started) return;
      this.started = true;
      const fail = (err: unknown) => {
        if (!this.isDestroyed) this.note.content = `▧ ${label} · ${err instanceof Error ? err.message : String(err)}`;
      };
      load(source).then((bytes) => {
        if (this.isDestroyed) return;
        const image = new ImageRenderable(ctx, {
          source: bytes, width: 1, height: 1, flexShrink: 0,
          // ghostty-web says it knows Kitty graphics, and then draws nothing.
          protocol: IS_WEB ? "blocks" : "auto",
          onLoad: () => {
            this.image = image;
            this.shown = { image, bytes, fit: () => this.fit() };
            shownPictures.add(this.shown);
            this.note.visible = false;
            this.fit();
          },
          onError: () => {
            image.destroyRecursively();
            fail("this kind of image cannot be shown here");
          },
        });
        // Only a click that starts and ends here, not a selection that happens to end here.
        let pressed: { x: number; y: number } | null = null;
        image.onMouseDown = (e) => {
          pressed = e.button === 0 ? { x: e.x, y: e.y } : null;
        };
        image.onMouseUp = (e) => {
          if (pressed?.x === e.x && pressed.y === e.y) openImage(bytes);
          pressed = null;
        };
        this.add(image);
      }).catch(fail);
    };
  }

  private fit() {
    const picture = this.image?.image;
    if (!this.image || !picture || this.width <= 0) return;
    const { resolution, terminalWidth } = this.ctx as RenderContext & { resolution?: { width: number } | null; terminalWidth?: number };
    const cell = pageCell?.width ?? (resolution && terminalWidth ? resolution.width / terminalWidth : CELL_PX);
    const size = this.image.getFittedSize(Math.min(this.width, Math.max(1, Math.ceil(picture.width / cell))), this.maxRows, pageCell ? pageCell.height / pageCell.width : undefined);
    this.image.width = size.width;
    this.image.height = size.height;
  }

  protected override destroySelf() {
    if (this.shown) shownPictures.delete(this.shown);
    super.destroySelf();
  }
}

declare module "@opentui/react" {
  interface OpenTUIComponents {
    "image-view": typeof PictureRenderable;
  }
}
extend({ "image-view": PictureRenderable });

/**
 * The images a piece of markdown shows, except remote ones: loading those would let whatever wrote
 * the text send data to any server. They stay links.
 */
export function localImages(markdown: string): { images: { label: string; source: string }[]; only: boolean } {
  const text = markdown.replace(/(`{3,}|~{3,})[\s\S]*?(\1|$)/g, "").replace(/`[^`\n]*`/g, "");
  const images: { label: string; source: string }[] = [];
  const rest = text.replace(/!\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>\n]*>|(?:\\.|[^)\\\s])+)(?:\s+"[^"\n]*")?\s*\)/g, (whole, alt: string, target: string) => {
    const source = target.replace(/^<|>$/g, "").replace(/\\(.)/g, "$1");
    if (/^(?!data:image\/|file:|[a-z]:[\\/])[a-z][a-z0-9+.-]*:|^\/\//i.test(source)) return whole;
    images.push({ label: alt.replace(/\\(.)/g, "$1") || "Image", source });
    return "";
  });
  return { images, only: images.length > 0 && !rest.trim() };
}

export const isImagePath = (path: string) => /\.(png|jpe?g|gif|webp)$/i.test(path);
