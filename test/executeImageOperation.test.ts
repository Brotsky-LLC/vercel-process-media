import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import { executeImageOperation } from "../src/executeImageOperation";

const signal = () => new AbortController().signal;

const samplePng = async (width = 64, height = 48): Promise<string> =>
  (
    await sharp({
      create: { width, height, channels: 3, background: "#3078C0" },
    })
      .png()
      .toBuffer()
  ).toString("base64");

describe("executeImageOperation", () => {
  test("reads image metadata", async () => {
    const result = await executeImageOperation(
      { operation: "image-metadata", bytes: await samplePng() },
      signal()
    );
    expect(result).toEqual({
      width: 64,
      height: 48,
      pageCount: 1,
      contentType: "image/png",
    });
  });

  test("stamps a photo as an upright JPEG of the same size", async () => {
    const result = await executeImageOperation(
      {
        operation: "stamp-photo",
        bytes: await samplePng(400, 300),
        lines: ["Main Gate 12:00"],
      },
      signal()
    );
    expect(result.contentType).toBe("image/jpeg");
    const metadata = await sharp(
      Buffer.from(result.bytes as string, "base64")
    ).metadata();
    expect([metadata.format, metadata.width, metadata.height]).toEqual([
      "jpeg",
      400,
      300,
    ]);
  });



  test("refuses an image over the png operation's pixel cap", async () => {
    await expect(
      executeImageOperation(
        { operation: "png", bytes: await samplePng(200, 200), maxPixels: 100 },
        signal()
      )
    ).rejects.toThrow();
  });

  test("refuses bytes that are not an image", async () => {
    await expect(
      executeImageOperation(
        {
          operation: "image-metadata",
          bytes: Buffer.from("plain text").toString("base64"),
        },
        signal()
      )
    ).rejects.toThrow();
  });
});
