import sharp from "sharp";

const DHASH_RESIZE_WIDTH = 9;
const DHASH_RESIZE_HEIGHT = 8;

const bitsToHex = (bits: string): string => {
  let hexDigest = "";

  for (let bitOffset = 0; bitOffset < bits.length; bitOffset += 4) {
    const nibbleBits = bits.slice(bitOffset, bitOffset + 4);
    hexDigest += Number.parseInt(nibbleBits, 2).toString(16);
  }

  return hexDigest.padStart(bits.length / 4, "0");
};

/** Calculate the existing 64-bit patrol image hash inside the native image service. */
export const computePerceptualDHash = async (
  imageBuffer: Buffer
): Promise<string> => {
  const { data, info } = await sharp(imageBuffer)
    .rotate()
    .grayscale()
    .resize(DHASH_RESIZE_WIDTH, DHASH_RESIZE_HEIGHT, {
      fit: "fill",
    })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const channels = Math.max(1, info.channels);

  if (width < 2 || height < 1) {
    throw new Error(
      "Image dimensions are invalid for perceptual hash evaluation"
    );
  }

  let bitString = "";

  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width - 1; column += 1) {
      const leftPixelIndex = (row * width + column) * channels;
      const rightPixelIndex = (row * width + (column + 1)) * channels;

      const leftPixelLuminance = data[leftPixelIndex] ?? 0;
      const rightPixelLuminance = data[rightPixelIndex] ?? 0;

      bitString += leftPixelLuminance > rightPixelLuminance ? "1" : "0";
    }
  }

  return bitsToHex(bitString);
};
