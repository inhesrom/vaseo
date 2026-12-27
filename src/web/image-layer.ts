/**
 * The browser's terminal has no graphics of its own, so OpenTUI draws images there with coloured
 * blocks. This puts the real picture on top of them, cut to what is visible: where a dialog or the
 * edge of the list covers an image, the terminal shows through.
 */
import { CliRenderEvents, type CliRenderer, type ImageRenderable } from "@opentui/core";
import { setCellSize, shownPictures, type ShownPicture } from "../ui/images";
import { imageType } from "../util/open-image";

/** Rows of an image that are on screen with nothing over them, from its top; null when there are none. */
export function visibleRows(renderer: Pick<CliRenderer, "hitTest">, image: Pick<ImageRenderable, "num" | "x" | "y" | "width" | "height">): { from: number; to: number } | null {
  const columns = [image.x, image.x + (image.width >> 1), image.x + image.width - 1];
  let from = -1;
  for (let row = 0; row < image.height; row++) {
    const clear = columns.every((x) => renderer.hitTest(x, image.y + row) === image.num);
    if (clear && from < 0) from = row;
    if (!clear && from >= 0) return { from, to: row };
  }
  return from < 0 ? null : { from, to: image.height };
}

export function mountImageLayer(renderer: CliRenderer, surface: HTMLElement, term: { cols: number; rows: number }) {
  const layer = document.createElement("div");
  layer.id = "pictures";
  surface.append(layer);
  const drawn = new Map<ShownPicture, { el: HTMLImageElement; url: string; css: string }>();
  const draw = () => {
    for (const [picture, { el, url }] of drawn) {
      if (shownPictures.has(picture)) continue;
      el.remove();
      URL.revokeObjectURL(url);
      drawn.delete(picture);
    }
    const canvas = surface.querySelector("canvas")!;
    const [w, h] = [canvas.clientWidth / term.cols, canvas.clientHeight / term.rows];
    setCellSize(w, h);
    if (!shownPictures.size) return;
    for (const picture of shownPictures) {
      const { image, bytes } = picture;
      const rows = image.isDestroyed ? null : visibleRows(renderer, image);
      let now = drawn.get(picture);
      if (!now) {
        if (!rows) continue;
        const el = document.createElement("img");
        const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${imageType(bytes)}` }));
        el.src = url;
        el.alt = "";
        layer.append(el);
        drawn.set(picture, (now = { el, url, css: "" }));
      }
      const css = rows
        ? `left:${canvas.offsetLeft + image.x * w}px;top:${canvas.offsetTop + image.y * h}px;width:${image.width * w}px;height:${image.height * h}px;clip-path:inset(${rows.from * h}px 0 ${(image.height - rows.to) * h}px 0)`
        : "display:none";
      if (css !== now.css) now.el.style.cssText = now.css = css;
    }
  };
  renderer.on(CliRenderEvents.FRAME, draw);
}
