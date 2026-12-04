import { describe, expect, test } from "bun:test";
import {
  handleProcessVideoRequest,
  type ProcessVideoHandlerDeps,
} from "../src/handleProcessVideoRequest";
import { StorageUrlError } from "../src/video/assertStorageUrl";
import {
  InputFetchError,
  InputTooLargeError,
  OutputUploadError,
} from "../src/video/remoteFiles";
import type { ProcessVideoV1Result } from "../src/videoContract";

const TOKEN = "t".repeat(40);
const IN = "https://bucket.s3.amazonaws.com/in.mp4?X-Amz-Signature=secret-in";
const OUT =
  "https://bucket.s3.amazonaws.com/out.mp4?X-Amz-Signature=secret-out";
const PROBE = { operation: "probe", inputUrl: IN };
const RESULT: ProcessVideoV1Result = {
  operation: "probe",
  durationSec: 2,
  hasAudio: true,
  hasVideo: true,
};

const setup = (overrides: Partial<ProcessVideoHandlerDeps> = {}) => {
  const logs: Record<string, unknown>[] = [];
  const executed: unknown[] = [];
  const deps: ProcessVideoHandlerDeps = {
    acceptedTokens: [TOKEN],
    execute: async (request) => {
      executed.push(request);
      return RESULT;
    },
    log: (_level, fields) => logs.push(fields),
    ...overrides,
  };
  return { logs, executed, deps };
};

const post = (body: unknown, token = TOKEN): Request =>
  new Request("https://media.test/v1/process-video", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("handleProcessVideoRequest", () => {
  test("refuses a wrong token before reading the body", async () => {
    const { deps, executed } = setup();
    const response = await handleProcessVideoRequest(
      post(PROBE, "w".repeat(40)),
      deps
    );
    expect(response.status).toBe(401);
    expect(executed).toEqual([]);
  });

  test("answers 503 when no token is configured", async () => {
    const { deps } = setup({ acceptedTokens: [] });
    const response = await handleProcessVideoRequest(post(PROBE), deps);
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("NOT_CONFIGURED");
  });

  test("refuses anything but POST", async () => {
    const { deps } = setup();
    const response = await handleProcessVideoRequest(
      new Request("https://media.test/v1/process-video", { method: "GET" }),
      deps
    );
    expect(response.status).toBe(405);
  });

  test("runs a valid operation and returns its result", async () => {
    const { deps, executed } = setup();
    const response = await handleProcessVideoRequest(
      post({ ...PROBE, requestId: "req-1", orgId: "org-1" }),
      deps
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ result: RESULT });
    expect(executed).toHaveLength(1);
  });

  test.each([
    ["not JSON", "{nope"],
    ["an unknown operation", { operation: "rm-rf", inputUrl: IN }],
    ["an unknown field", { ...PROBE, command: "ls" }],
    ["a missing link", { operation: "probe" }],
    [
      "a clip over five minutes",
      {
        operation: "cut-clip",
        inputUrl: IN,
        outputUrl: OUT,
        startSec: 0,
        endSec: 301,
        sourceDurationSec: 900,
      },
    ],
    [
      "a join with no parts",
      { operation: "join-narration", outputUrl: OUT, parts: [] },
    ],
  ])("answers 400 for %s", async (_name, body) => {
    const { deps, executed } = setup();
    const response = await handleProcessVideoRequest(post(body), deps);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_REQUEST");
    expect(executed).toEqual([]);
  });

  test("accepts one narration speech part at the full 16,000 character Eleven input limit", async () => {
    const { deps, executed } = setup();
    const part = (text: string) => ({
      kind: "speech",
      speaker: "HOST",
      turnIndex: 0,
      inputUrl: IN,
      text,
    });
    const join = (text: string) => ({
      operation: "join-narration",
      outputUrl: OUT,
      parts: [part(text)],
    });
    const ok = await handleProcessVideoRequest(
      post(join("a".repeat(16000))),
      deps
    );
    expect(ok.status).toBe(200);
    expect(executed).toHaveLength(1);
    const tooLong = await handleProcessVideoRequest(
      post(join("a".repeat(16001))),
      deps
    );
    expect(tooLong.status).toBe(400);
  });

  test("answers 413 for a body over the Vercel limit", async () => {
    const { deps } = setup();
    const response = await handleProcessVideoRequest(
      post(JSON.stringify({ ...PROBE, pad: "x".repeat(5 * 1024 * 1024) })),
      deps
    );
    expect(response.status).toBe(413);
  });

  test.each([
    [new StorageUrlError("inputUrl"), 400, "INVALID_REQUEST"],
    [new InputFetchError(), 502, "INPUT_FETCH_FAILED"],
    [new InputTooLargeError(), 413, "PAYLOAD_TOO_LARGE"],
    [new OutputUploadError(), 502, "UPLOAD_FAILED"],
    [new Error("The clip duration does not match"), 422, "PROCESSING_FAILED"],
  ])("maps %p to %p", async (error, status, code) => {
    const { deps } = setup({
      execute: async () => {
        throw error;
      },
    });
    const response = await handleProcessVideoRequest(post(PROBE), deps);
    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(code);
  });

  test("answers 504 when the deadline passes", async () => {
    const { deps } = setup({
      deadlineMs: 20,
      execute: (_request, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new Error("aborted")))
        ),
    });
    const response = await handleProcessVideoRequest(post(PROBE), deps);
    expect(response.status).toBe(504);
    expect((await response.json()).code).toBe("PROCESSING_TIMEOUT");
  });

  test("never logs a presigned link or an error message", async () => {
    const { deps, logs } = setup({
      execute: async () => {
        throw new Error(`failed for ${IN}`);
      },
    });
    await handleProcessVideoRequest(post(PROBE), deps);
    const text = JSON.stringify(logs);
    expect(text).not.toContain("secret-in");
    expect(text).not.toContain("X-Amz-Signature");
    expect(text).toContain("Video operation failed");
  });
});
