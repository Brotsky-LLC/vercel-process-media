import { describe, expect, test } from "bun:test";
import type { ProcessImageV1Result } from "../src/contract";
import {
  handleProcessImageRequest,
  type ProcessImageHandlerDeps,
} from "../src/handleProcessImageRequest";

const TOKEN = "t".repeat(40);
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg==";
const OPERATION = { operation: "image-metadata", bytes: PNG_BASE64 };
const RESULT: ProcessImageV1Result = { width: 1, height: 1, pageCount: 1 };
const INPUT_URL = "https://bucket.test/in.json?X-Amz-Signature=secret-in";
const OUTPUT_URL = "https://bucket.test/out.json?X-Amz-Signature=secret-out";

const setup = (overrides: Partial<ProcessImageHandlerDeps> = {}) => {
  const logs: Record<string, unknown>[] = [];
  const executed: unknown[] = [];
  const deps: ProcessImageHandlerDeps = {
    acceptedTokens: [TOKEN],
    execute: async (input) => {
      executed.push(input);
      return RESULT;
    },
    log: (_level, fields) => logs.push(fields),
    ...overrides,
  };
  return { logs, executed, deps };
};

const post = (body: unknown, token = TOKEN): Request =>
  new Request("https://image.test/v1/process-image", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("handleProcessImageRequest", () => {
  test("refuses a missing or wrong token before reading the body", async () => {
    const { deps, executed } = setup();
    const response = await handleProcessImageRequest(
      post({ input: OPERATION }, "w".repeat(40)),
      deps
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Unauthorized",
      code: "UNAUTHORIZED",
    });
    expect(executed).toHaveLength(0);
  });

  test("answers 503 when no token is configured", async () => {
    const { deps } = setup({ acceptedTokens: [] });
    const response = await handleProcessImageRequest(
      post({ input: OPERATION }),
      deps
    );
    expect(response.status).toBe(503);
  });

  test("only accepts POST", async () => {
    const { deps } = setup();
    const response = await handleProcessImageRequest(
      new Request("https://image.test/v1/process-image"),
      deps
    );
    expect(response.status).toBe(405);
  });

  test("runs an inline operation and returns the result inline", async () => {
    const { deps, executed } = setup();
    const response = await handleProcessImageRequest(
      post({ input: OPERATION }),
      deps
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      delivery: "inline",
      result: RESULT,
    });
    expect(executed).toEqual([OPERATION]);
  });

  test("refuses an invalid request with 400", async () => {
    const { deps } = setup();
    const response = await handleProcessImageRequest(post("not json"), deps);
    expect(response.status).toBe(400);
    const invalid = await handleProcessImageRequest(
      post({ input: { operation: "resize", bytes: PNG_BASE64 } }),
      deps
    );
    expect(invalid.status).toBe(400);
  });

  test("downloads a staged operation and uploads the result", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body:
          init?.body instanceof Uint8Array
            ? Buffer.from(init.body).toString("utf8")
            : undefined,
      });
      if (init?.method === "PUT") return new Response(null, { status: 200 });
      return new Response(JSON.stringify(OPERATION));
    }) as unknown as typeof fetch;
    const { deps, logs, executed } = setup({ fetchFn });
    const response = await handleProcessImageRequest(
      post({ inputUrl: INPUT_URL, outputUrl: OUTPUT_URL }),
      deps
    );
    expect(response.status).toBe(200);
    const body = JSON.stringify(RESULT);
    expect(await response.json()).toEqual({
      delivery: "uploaded",
      byteLength: Buffer.byteLength(body),
    });
    expect(executed).toEqual([OPERATION]);
    expect(calls.map((call) => call.method)).toEqual(["GET", "PUT"]);
    expect(calls[1].body).toBe(body);
    // Presigned query strings are credentials: never logged.
    expect(JSON.stringify(logs)).not.toContain("secret");
  });

  test("validates a staged operation like an inline one", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({ operation: "resize", bytes: PNG_BASE64 })
      )) as unknown as typeof fetch;
    const { deps, executed } = setup({ fetchFn });
    const response = await handleProcessImageRequest(
      post({ inputUrl: INPUT_URL }),
      deps
    );
    expect(response.status).toBe(400);
    expect(executed).toHaveLength(0);
  });

  test("answers 502 when the staged input cannot be read", async () => {
    const fetchFn = (async () =>
      new Response("gone", { status: 403 })) as unknown as typeof fetch;
    const { deps, logs } = setup({ fetchFn });
    const response = await handleProcessImageRequest(
      post({ inputUrl: INPUT_URL }),
      deps
    );
    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe("INPUT_FETCH_FAILED");
    expect(JSON.stringify(logs)).not.toContain("secret");
  });

  test("answers 502 when the result upload fails", async () => {
    const fetchFn = (async () =>
      new Response(null, { status: 500 })) as unknown as typeof fetch;
    const { deps } = setup({ fetchFn });
    const response = await handleProcessImageRequest(
      post({ input: OPERATION, outputUrl: OUTPUT_URL }),
      deps
    );
    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe("UPLOAD_FAILED");
  });

  test("a result upload still running at the deadline is cut off with 504", async () => {
    let uploadSignal: AbortSignal | undefined;
    const fetchFn = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        uploadSignal = init.signal ?? undefined;
        init.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason)
        );
      })) as unknown as typeof fetch;
    const { deps } = setup({ fetchFn, deadlineMs: 20 });
    const startedAt = Date.now();
    const response = await handleProcessImageRequest(
      post({ input: OPERATION, outputUrl: OUTPUT_URL }),
      deps
    );
    expect(response.status).toBe(504);
    expect((await response.json()).code).toBe("PROCESSING_TIMEOUT");
    expect(uploadSignal?.aborted).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  test("a failed operation is 422 with the reason", async () => {
    const { deps } = setup({
      execute: async () => {
        throw new Error("Image exceeds raster pixel limit");
      },
    });
    const response = await handleProcessImageRequest(
      post({ input: OPERATION }),
      deps
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "Image exceeds raster pixel limit",
      code: "PROCESSING_FAILED",
    });
  });

  test("an operation past the deadline is 504", async () => {
    const { deps } = setup({
      deadlineMs: 5,
      execute: (_input, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    });
    const response = await handleProcessImageRequest(
      post({ input: OPERATION }),
      deps
    );
    expect(response.status).toBe(504);
  });

  test("a result too big to return inline asks for outputUrl", async () => {
    const { deps } = setup({
      execute: async () => ({ bytes: "A".repeat(5 * 1024 * 1024) }),
    });
    const response = await handleProcessImageRequest(
      post({ input: OPERATION }),
      deps
    );
    expect(response.status).toBe(413);
    expect((await response.json()).code).toBe("RESULT_TOO_LARGE_FOR_INLINE");
  });
});
