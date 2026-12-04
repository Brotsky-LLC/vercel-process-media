import sharp from "sharp";

/** Maximum total bytes for all vision images sent in-band (~5 MB). */
const MAX_TOTAL_IMAGE_BYTES = 5 * 1024 * 1024;

/** Width used when the first-pass payload is over `MAX_TOTAL_IMAGE_BYTES`. */
const DEGRADED_VISION_IMAGE_WIDTH = 1200;

/** JPEG quality used when the first-pass payload is over the byte cap. */
const DEGRADED_VISION_IMAGE_QUALITY = 60;

/**
 * Keeps the Vision images under the in-band byte cap: the same pages when
 * they fit, else a smaller re-encode, else only the first page.
 */
export const capImagePayload = async (buffers: Buffer[]): Promise<Buffer[]> => {
  const totalBytes = buffers.reduce((sum, b) => sum + b.byteLength, 0);
  if (totalBytes <= MAX_TOTAL_IMAGE_BYTES) return buffers;

  const reRendered = await Promise.all(
    buffers.map((b) =>
      sharp(b)
        .resize({
          width: DEGRADED_VISION_IMAGE_WIDTH,
          withoutEnlargement: true,
        })
        .jpeg({ quality: DEGRADED_VISION_IMAGE_QUALITY })
        .toBuffer()
    )
  );
  const reRenderedTotal = reRendered.reduce((s, b) => s + b.byteLength, 0);
  if (reRenderedTotal <= MAX_TOTAL_IMAGE_BYTES) return reRendered;

  // Still too large: keep only the first page.
  return [reRendered[0]];
};
