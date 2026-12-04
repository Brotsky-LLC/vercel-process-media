import { describe, expect, test } from "bun:test";
import { assertStorageUrl } from "../src/video/assertStorageUrl";

const SIGNED = "?X-Amz-Signature=abc";

describe("assertStorageUrl", () => {
  test.each([
    `https://bucket.s3.amazonaws.com/key.mp4${SIGNED}`,
    `https://bucket.s3.us-west-2.amazonaws.com/key.mp4${SIGNED}`,
    `https://my.bucket.s3.us-west-2.amazonaws.com/key.mp4${SIGNED}`,
    `https://s3.us-west-2.amazonaws.com/bucket/key.mp4${SIGNED}`,
    `https://bucket.s3-us-west-2.amazonaws.com/key.mp4${SIGNED}`,
  ])("accepts the S3 link %s", (link) => {
    expect(assertStorageUrl(link, "inputUrl", {}).href).toBe(link);
  });

  test.each([
    ["an unsigned link", "https://bucket.s3.amazonaws.com/key.mp4"],
    ["a plain http link", `http://bucket.s3.amazonaws.com/key.mp4${SIGNED}`],
    ["another host", `https://example.com/key.mp4${SIGNED}`],
    ["a lookalike host", `https://s3.amazonaws.com.evil.test/key${SIGNED}`],
    ["an internal host", `https://169.254.169.254/latest${SIGNED}`],
    [
      "a link with credentials",
      `https://u:p@bucket.s3.amazonaws.com/k${SIGNED}`,
    ],
    ["a non-URL", "not a url"],
  ])("refuses %s", (_name, link) => {
    expect(() => assertStorageUrl(link, "inputUrl", {})).toThrow(
      "inputUrl must be a presigned S3 link"
    );
  });

  test("accepts a configured dev origin only when it matches exactly", () => {
    const env = { PROCESS_MEDIA_STORAGE_ORIGINS: "http://localhost:4566" };
    expect(
      assertStorageUrl(`http://localhost:4566/b/k${SIGNED}`, "outputUrl", env)
        .host
    ).toBe("localhost:4566");
    expect(() =>
      assertStorageUrl(`http://localhost:4567/b/k${SIGNED}`, "outputUrl", env)
    ).toThrow();
  });

  test("pins one bucket when PROCESS_MEDIA_STORAGE_BUCKET is set", () => {
    const env = { PROCESS_MEDIA_STORAGE_BUCKET: "mine" };
    expect(() =>
      assertStorageUrl(`https://mine.s3.amazonaws.com/k${SIGNED}`, "u", env)
    ).not.toThrow();
    expect(() =>
      assertStorageUrl(
        `https://s3.us-west-2.amazonaws.com/mine/k${SIGNED}`,
        "u",
        env
      )
    ).not.toThrow();
    expect(() =>
      assertStorageUrl(`https://other.s3.amazonaws.com/k${SIGNED}`, "u", env)
    ).toThrow();
    expect(() =>
      assertStorageUrl(
        `https://s3.us-west-2.amazonaws.com/other/k${SIGNED}`,
        "u",
        env
      )
    ).toThrow();
  });
});
