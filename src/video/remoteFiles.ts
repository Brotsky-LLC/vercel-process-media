import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { REMOTE_IO_TIMEOUT_MS } from "../remoteIoTimeout";
import type { ProcessVideoV1Upload } from "../videoContract";

/** A presigned link answered, but not with the file. */
export class InputFetchError extends Error {
  constructor() {
    super("Could not load the input file");
    this.name = "InputFetchError";
  }
}

/** The file is bigger than the operation allows. */
export class InputTooLargeError extends Error {
  constructor() {
    super("The input file is too large");
    this.name = "InputTooLargeError";
  }
}

/** The result could not be stored at `outputUrl`. */
export class OutputUploadError extends Error {
  constructor() {
    super("Could not upload to outputUrl");
    this.name = "OutputUploadError";
  }
}

/**
 * Streams a presigned GET link to a local file, stopping as soon as it passes
 * `maxBytes`. Redirects are an error: a presigned link never redirects.
 */
export const downloadToFile = async (
  url: string,
  path: string,
  maxBytes: number,
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<number> => {
  const response = await fetchFn(url, {
    method: "GET",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  }).catch(() => {
    throw new InputFetchError();
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new InputFetchError();
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel();
    throw new InputTooLargeError();
  }
  let total = 0;
  const limit = async function* (source: AsyncIterable<Uint8Array>) {
    for await (const chunk of source) {
      total += chunk.byteLength;
      if (total > maxBytes) throw new InputTooLargeError();
      yield chunk;
    }
  };
  try {
    await pipeline(
      limit(Readable.fromWeb(response.body as never)),
      createWriteStream(path, { mode: 0o600 })
    );
  } catch (error) {
    if (error instanceof InputTooLargeError) throw error;
    throw new InputFetchError();
  }
  return total;
};

/**
 * PUTs a finished local file to a presigned link and reports what was
 * uploaded. The content type must be the one the link was signed for. A 100 MB
 * file is read whole because S3 refuses a chunked upload; the SHA-256 is taken
 * from the same bytes so the caller can prove what was stored. `cacheControl`
 * is sent only when the link was signed for that exact value.
 */
export const uploadFile = async (
  url: string,
  path: string,
  contentType: string,
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch,
  cacheControl?: string
): Promise<ProcessVideoV1Upload> => {
  const bytes = await readFile(path);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const response = await fetchFn(url, {
    method: "PUT",
    redirect: "error",
    headers: {
      "Content-Type": contentType,
      ...(cacheControl ? { "Cache-Control": cacheControl } : {}),
    },
    body: new Uint8Array(bytes),
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(REMOTE_IO_TIMEOUT_MS * 4),
    ]),
  }).catch(() => {
    throw new OutputUploadError();
  });
  await response.body?.cancel();
  if (!response.ok) throw new OutputUploadError();
  return {
    size: bytes.byteLength,
    sha256,
    versionId: response.headers.get("x-amz-version-id"),
  };
};
