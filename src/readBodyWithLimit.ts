/** Thrown when a body is bigger than the caller allows. */
export class BodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Body exceeds ${maxBytes} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/**
 * Reads a fetch body into memory, stopping as soon as it passes `maxBytes`
 * so an oversized or endless body cannot exhaust the function's memory.
 */
export const readBodyWithLimit = async (
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Buffer> => {
  if (!body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new BodyTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
};
