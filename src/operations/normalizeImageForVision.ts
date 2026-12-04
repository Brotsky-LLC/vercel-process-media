import sharp from "sharp";

/** Width, in pixels, each image is resized to for Vision. */
const VISION_IMAGE_WIDTH = 1600;

/** JPEG quality used for the first-pass encode. */
const VISION_IMAGE_QUALITY = 80;

/**
 * Normalizes an image for a vision model: resize + JPEG compression.
 */
export const normalizeImageForVision = async (
  buffer: Buffer
): Promise<Buffer> =>
  sharp(buffer)
    .resize({ width: VISION_IMAGE_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: VISION_IMAGE_QUALITY })
    .toBuffer();
