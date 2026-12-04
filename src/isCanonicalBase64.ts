const CHUNK = 8_192;

const isBase64Char = (code: number): boolean =>
  (code >= 48 && code <= 57) ||
  (code >= 65 && code <= 90) ||
  (code >= 97 && code <= 122) ||
  code === 43 ||
  code === 47;

/**
 * True when `value` is canonical standard base64: alphabet, length, and padding.
 *
 * A single regular expression over the whole string throws `RangeError`
 * (maximum call stack) once the value is a few megabytes. The scan-evidence
 * photo hash sends about 4 MiB of base64, which is what failed duplicate
 * detection in the  upload. Fixed-size slices stay on
 * the heap.
 *
 * @param value - Candidate base64 text, with no whitespace or URL-safe chars.
 * @returns Whether the text can be decoded as canonical base64.
 *
 * @example
 * ```ts
 * import { expect, test } from "bun:test";
 * import { isCanonicalBase64 } from "./isCanonicalBase64";
 *
 * test("accepts padded canonical base64", () => {
 *   expect(isCanonicalBase64("YWI=")).toBe(true);
 * });
 * ```
 */
export const isCanonicalBase64 = (value: string): boolean => {
  if (value.length === 0 || value.length % 4 !== 0) return false;
  let padding = 0;
  if (value.endsWith("==")) padding = 2;
  else if (value.endsWith("=")) padding = 1;
  const bodyLength = value.length - padding;
  for (let offset = 0; offset < bodyLength; offset += CHUNK) {
    const end = Math.min(bodyLength, offset + CHUNK);
    for (let index = offset; index < end; index += 1) {
      if (!isBase64Char(value.charCodeAt(index))) return false;
    }
  }
  return true;
};
