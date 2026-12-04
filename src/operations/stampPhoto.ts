import sharp, { type OverlayOptions } from "sharp";
import { renderPhotoStampSvg } from "./renderPhotoStampSvg";

const JPEG_QUALITY = 90;

/**
 * Draws the stamp band on a copy of a photo and returns it as a JPEG
 *. The original bytes are never modified.
 *
 * The photo is turned upright first (phones store rotation as a flag), so the
 * band lands on the bottom edge people see. The copy carries no EXIF, which
 * drops the original's embedded location along with everything else; the
 * authorised caller keeps the original for evidence. A transparent PNG is
 * flattened onto white.
 *
 * `map` is an optional mini map picture. It goes whole into the
 * square slot at the left of the band, never cropped, because it carries its
 * provider's attribution. A photo too small for a readable slot gets the text
 * stamp alone.
 */
export const stampPhoto = async (
  image: Buffer,
  lines: readonly string[],
  map: Buffer | null = null
): Promise<{
  bytes: string;
  width: number;
  height: number;
  contentType: "image/jpeg";
}> => {
  const metadata = await sharp(image, { limitInputPixels: 40_000_000 })
    .timeout({ seconds: 15 })
    .metadata();
  // EXIF orientations 5 to 8 turn the picture a quarter turn.
  const quarterTurn = (metadata.orientation ?? 1) >= 5;
  const width = quarterTurn ? metadata.height : metadata.width;
  const height = quarterTurn ? metadata.width : metadata.height;
  if (!width || !height) {
    throw new Error("Photo is missing pixel dimensions");
  }
  const { svg, mapBox } = renderPhotoStampSvg({
    width,
    height,
    lines,
    withMap: map !== null,
  });
  const layers: OverlayOptions[] = [
    { input: Buffer.from(svg), top: 0, left: 0 },
  ];
  if (map && mapBox) {
    const mapPicture = await sharp(map, { limitInputPixels: 4_000_000 })
      .timeout({ seconds: 15 })
      .flatten({ background: "#ffffff" })
      .resize(mapBox.side, mapBox.side, { fit: "fill" })
      .png()
      .toBuffer();
    layers.push({ input: mapPicture, top: mapBox.top, left: mapBox.left });
  }
  const output = await sharp(image, { limitInputPixels: 40_000_000 })
    .timeout({ seconds: 30 })
    .rotate()
    .flatten({ background: "#ffffff" })
    .composite(layers)
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
  return {
    bytes: output.toString("base64"),
    width,
    height,
    contentType: "image/jpeg",
  };
};
