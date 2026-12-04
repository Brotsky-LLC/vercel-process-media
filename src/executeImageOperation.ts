import sharp from "sharp";
import {
  PROCESS_IMAGE_MAX_PIXELS,
  type ProcessImageV1Operation,
  type ProcessImageV1Result,
} from "./contract";
import { capImagePayload } from "./operations/capImagePayload";
import { computePerceptualDHash } from "./operations/computePerceptualDHash";
import { normalizeImageForVision } from "./operations/normalizeImageForVision";
import { prepareThumbnailImage } from "./operations/prepareThumbnailImage";
import { resizeToEmailHeaderLogoPng } from "./operations/resizeToEmailHeaderLogoPng";
import { stampPhoto } from "./operations/stampPhoto";

const decodedBuffers = (input: ProcessImageV1Operation): Buffer[] => {
  if (input.operation === "vision-cap")
    return input.images.map((image) => Buffer.from(image, "base64"));
  const buffers = [Buffer.from(input.bytes, "base64")];
  if (input.operation === "stamp-photo" && input.map)
    buffers.push(Buffer.from(input.map, "base64"));
  return buffers;
};

const contentTypeOf = (
  format: string | undefined
): ProcessImageV1Result["contentType"] =>
  format === "png"
    ? "image/png"
    : format === "jpeg"
      ? "image/jpeg"
      : format === "webp"
        ? "image/webp"
        : undefined;

/**
 * Runs one image operation. Every input is decoded with a pixel cap
 * before any operation touches it.
 */
export const executeImageOperation = async (
  input: ProcessImageV1Operation,
  signal: AbortSignal
): Promise<ProcessImageV1Result> => {
  signal.throwIfAborted();
  const buffers = decodedBuffers(input);
  for (const buffer of buffers) {
    const metadata = await sharp(buffer, {
      limitInputPixels: PROCESS_IMAGE_MAX_PIXELS,
    })
      .timeout({ seconds: 15 })
      .metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > PROCESS_IMAGE_MAX_PIXELS
    )
      throw new Error("Image exceeds raster pixel limit");
    signal.throwIfAborted();
  }
  switch (input.operation) {
    case "scan-evidence-hash":
      return { perceptualDHash: await computePerceptualDHash(buffers[0]) };
    case "vision-image":
      return {
        bytes: (await normalizeImageForVision(buffers[0])).toString("base64"),
      };
    case "vision-cap":
      return {
        images: (await capImagePayload(buffers)).map((buffer) =>
          buffer.toString("base64")
        ),
      };
    case "email-logo":
      return {
        bytes: (await resizeToEmailHeaderLogoPng(buffers[0])).toString(
          "base64"
        ),
      };
    case "thumbnail":
      return prepareThumbnailImage(buffers[0], input.preset);
    case "image-metadata": {
      const metadata = await sharp(buffers[0], {
        limitInputPixels: PROCESS_IMAGE_MAX_PIXELS,
      })
        .timeout({ seconds: 15 })
        .metadata();
      const contentType = contentTypeOf(metadata.format);
      return {
        width: metadata.width,
        height: metadata.height,
        pageCount: metadata.pages ?? 1,
        ...(contentType ? { contentType } : {}),
      };
    }
    case "png": {
      const output = await sharp(buffers[0], {
        limitInputPixels: input.maxPixels,
      })
        .timeout({ seconds: 15 })
        .png()
        .toBuffer();
      return { bytes: output.toString("base64"), contentType: "image/png" };
    }
    case "reencode": {
      const pipeline = sharp(buffers[0], {
        limitInputPixels: PROCESS_IMAGE_MAX_PIXELS,
      }).timeout({ seconds: 15 });
      const output =
        input.kind === "PNG"
          ? await pipeline.png({ compressionLevel: 9 }).toBuffer()
          : await pipeline
              .flatten({ background: "#ffffff" })
              .jpeg({ quality: 82 })
              .toBuffer();
      return { bytes: output.toString("base64") };
    }
    case "stamp-photo":
      return stampPhoto(buffers[0], input.lines, buffers[1] ?? null);
  }
};
