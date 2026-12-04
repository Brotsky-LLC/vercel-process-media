import sharp from "sharp";

/** Email header logo size, in pixels. */
export const EMAIL_HEADER_LOGO_SIZE_PX = 240;

/**
 * Square canvas edge for a source of the given size: the header size, or the
 * source's own longer edge when that is smaller. A small upload is therefore
 * never upscaled, and never padded into a large mostly-transparent square that
 * would shrink it in the header.
 */
export const resolveEmailHeaderLogoCanvasPx = (
  width: number | undefined,
  height: number | undefined
): number => {
  const longestEdge = Math.max(width ?? 0, height ?? 0);
  return longestEdge > 0
    ? Math.min(EMAIL_HEADER_LOGO_SIZE_PX, longestEdge)
    : EMAIL_HEADER_LOGO_SIZE_PX;
};

/**
 * Resizes image bytes to the email header logo size (square PNG, aspect ratio
 * kept, transparent padding).
 */
export const resizeToEmailHeaderLogoPng = async (
  input: Buffer
): Promise<Buffer> => {
  const image = sharp(input);
  const { width, height } = await image.metadata();
  const canvasPx = resolveEmailHeaderLogoCanvasPx(width, height);
  return image
    .resize(canvasPx, canvasPx, {
      fit: "contain",
      background: { r: 255, g: 255, b: 255, alpha: 0 },
      withoutEnlargement: true,
    })
    .png({ compressionLevel: 9, palette: true })
    .toBuffer();
};
