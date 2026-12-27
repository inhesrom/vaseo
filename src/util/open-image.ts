import { showImage } from "#platform";

/** The type of an image, from its first bytes. */
export function imageType(bytes: Uint8Array): "png" | "jpeg" | "gif" | "webp" {
  if (bytes[0] === 0xff) return "jpeg";
  if (bytes[0] === 0x47) return "gif";
  return bytes[0] === 0x52 ? "webp" : "png";
}

/** Shows an image at full size, in the system's viewer or over the page. */
export const openImage = (bytes: Uint8Array) => showImage(bytes, imageType(bytes));
