import { describe, expect, test } from "bun:test";
import { parseProcessImageV1Request } from "../src/parseProcessImageV1Request";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg==";

describe("parseProcessImageV1Request", () => {
  test("accepts an inline operation", () => {
    const parsed = parseProcessImageV1Request({
      input: { operation: "image-metadata", bytes: PNG_BASE64 },
      requestId: "req-1",
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        input: { operation: "image-metadata", bytes: PNG_BASE64 },
        requestId: "req-1",
      },
    });
  });

  test("accepts a staged operation with presigned links", () => {
    const parsed = parseProcessImageV1Request({
      inputUrl: "https://bucket.s3.amazonaws.com/in.json?X-Amz-Signature=a",
      outputUrl: "https://bucket.s3.amazonaws.com/out.json?X-Amz-Signature=b",
    });
    expect(parsed.ok).toBe(true);
  });

  test("needs exactly one of input and inputUrl", () => {
    expect(parseProcessImageV1Request({}).ok).toBe(false);
    expect(
      parseProcessImageV1Request({
        input: { operation: "image-metadata", bytes: PNG_BASE64 },
        inputUrl: "https://example.com/in.json",
      }).ok
    ).toBe(false);
  });

  test("refuses unknown fields, plain http and credentials in links", () => {
    expect(
      parseProcessImageV1Request({ inputUrl: "https://a.test/x", extra: 1 })
    ).toEqual({ ok: false, error: "Unknown request field: extra" });
    expect(parseProcessImageV1Request({ inputUrl: "http://a.test/x" }).ok).toBe(
      false
    );
    expect(
      parseProcessImageV1Request({ inputUrl: "https://u:p@a.test/x" }).ok
    ).toBe(false);
  });

  test("refuses an operation outside the fixed list", () => {
    const parsed = parseProcessImageV1Request({
      input: { operation: "resize", bytes: PNG_BASE64, width: 10 },
    });
    expect(parsed.ok).toBe(false);
  });

  test("refuses extra fields on an operation and bad base64", () => {
    expect(
      parseProcessImageV1Request({
        input: { operation: "image-metadata", bytes: PNG_BASE64, path: "/etc" },
      }).ok
    ).toBe(false);
    expect(
      parseProcessImageV1Request({
        input: { operation: "image-metadata", bytes: "not base64!" },
      }).ok
    ).toBe(false);
  });

  test("stamp lines must be printable ASCII", () => {
    const parsed = parseProcessImageV1Request({
      input: { operation: "stamp-photo", bytes: PNG_BASE64, lines: ["café"] },
    });
    expect(parsed.ok).toBe(false);
  });
});
