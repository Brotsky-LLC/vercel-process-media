import sharp from "sharp";
import type { ThumbnailPreset as ThumbnailUploadPreset } from "../contract";
import { logger } from "../logger";

const EMAIL_ANNOUNCEMENT_MAX_WIDTH = 1200;
const EMAIL_ANNOUNCEMENT_MAX_HEIGHT = 1200;
const EMAIL_ANNOUNCEMENT_JPEG_QUALITY = 80;
const EMAIL_ANNOUNCEMENT_WEBP_QUALITY = 80;
const MARKETPLACE_PRODUCT_MAX_WIDTH = 1200;
const MARKETPLACE_PRODUCT_MAX_HEIGHT = 900;
const MARKETPLACE_PRODUCT_WEBP_QUALITY = 82;

const optimizeForEmailAnnouncement = async (
  image: Buffer
): Promise<{ image: Buffer; contentType: string }> => {
  const basePipeline = sharp(image).rotate().resize({
    width: EMAIL_ANNOUNCEMENT_MAX_WIDTH,
    height: EMAIL_ANNOUNCEMENT_MAX_HEIGHT,
    fit: "inside",
    withoutEnlargement: true,
  });

  const metadata = await basePipeline.metadata();
  const outputFormat =
    metadata.format === "png" || metadata.format === "webp"
      ? metadata.format
      : "jpeg";

  if (outputFormat === "png") {
    const optimized = await basePipeline
      .clone()
      .png({ compressionLevel: 9, palette: true })
      .toBuffer();

    return { image: optimized, contentType: "image/png" };
  }

  if (outputFormat === "webp") {
    const optimized = await basePipeline
      .clone()
      .webp({ quality: EMAIL_ANNOUNCEMENT_WEBP_QUALITY })
      .toBuffer();

    return { image: optimized, contentType: "image/webp" };
  }

  const optimized = await basePipeline
    .clone()
    .jpeg({
      quality: EMAIL_ANNOUNCEMENT_JPEG_QUALITY,
      mozjpeg: true,
    })
    .toBuffer();

  return { image: optimized, contentType: "image/jpeg" };
};

const optimizeForMarketplaceProduct = async (
  image: Buffer
): Promise<{ image: Buffer; contentType: string }> => {
  const optimized = await sharp(image, { failOn: "error" })
    .rotate()
    .resize({
      width: MARKETPLACE_PRODUCT_MAX_WIDTH,
      height: MARKETPLACE_PRODUCT_MAX_HEIGHT,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: MARKETPLACE_PRODUCT_WEBP_QUALITY, effort: 4 })
    .toBuffer();

  return { image: optimized, contentType: "image/webp" };
};

const optimizeThumbnailImage = async (params: {
  image: Buffer;
  preset?: ThumbnailUploadPreset;
}): Promise<{ image: Buffer; contentType?: string }> => {
  const { image, preset } = params;

  if (!preset) {
    return { image };
  }

  try {
    if (preset === "email-announcement") {
      // `return await`, not a bare `return`: a promise returned from inside a
      // `try` settles after this function has already left the block, so its
      // rejection walks past the `catch` below instead of being caught by it.
      // That let a sharp 0.35.4 encode failure on tiny PNGs skip the
      // EMAIL_ANNOUNCEMENT fallback entirely, leaving the caller with a raw
      // `data:` URL that never gets rewritten to an uploaded one.
      return await optimizeForEmailAnnouncement(image);
    }
    if (preset === "marketplace-product") {
      return optimizeForMarketplaceProduct(image);
    }
  } catch (error) {
    logger.error({ preset, err: error }, "Failed to optimize thumbnail image");
    if (preset === "marketplace-product") {
      // Marketplace grids must never fall back to serving the raw original.
      throw error;
    }
  }

  return { image };
};

/** Prepare thumbnail bytes and dimensions; the authorized caller owns the upload. */
export const prepareThumbnailImage = async (
  image: Buffer,
  preset?: ThumbnailUploadPreset
) => {
  const optimized = await optimizeThumbnailImage({ image, preset });
  const metadata = await sharp(optimized.image, { failOn: "error" }).metadata();
  if (!metadata.width || !metadata.height)
    throw new Error("Optimized thumbnail is missing pixel dimensions");
  return {
    bytes: optimized.image.toString("base64"),
    contentType: optimized.contentType as
      | "image/png"
      | "image/jpeg"
      | "image/webp"
      | undefined,
    width: metadata.width,
    height: metadata.height,
  };
};
