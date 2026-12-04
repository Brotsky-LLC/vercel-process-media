import {
  PROCESS_IMAGE_INLINE_RESULT_MAX_BYTES,
  type ProcessImageV1ErrorCode,
  type ProcessImageV1ErrorResponse,
  type ProcessImageV1InlineResponse,
  type ProcessImageV1Operation,
  type ProcessImageV1Result,
  type ProcessImageV1UploadedResponse,
  VERCEL_BODY_MAX_BYTES,
} from "./contract";
import { isAuthorizedServiceRequest } from "./isAuthorizedServiceRequest";
import {
  InvalidStagedInputError,
  loadStagedOperation,
} from "./loadStagedOperation";
import { type LogLevel, logWithPino } from "./logger";
import { parseProcessImageV1Request } from "./parseProcessImageV1Request";
import { BodyTooLargeError, readBodyWithLimit } from "./readBodyWithLimit";
import { uploadResult } from "./uploadResult";

export interface ProcessImageHandlerDeps {
  acceptedTokens: readonly string[];
  execute: (
    input: ProcessImageV1Operation,
    signal: AbortSignal
  ) => Promise<ProcessImageV1Result>;
  fetchFn?: typeof fetch;
  /** Defaults to the service's pino logger. */
  log?: (level: LogLevel, fields: Record<string, unknown>) => void;
  now?: () => number;
  /** The whole request's budget; under the function's 120 s limit. */
  deadlineMs?: number;
}

/** Leaves room for the response under the function's 120 s limit. */
const DEFAULT_DEADLINE_MS = 110_000;

const NO_STORE = { "Cache-Control": "no-store" };

const jsonError = (
  status: number,
  code: ProcessImageV1ErrorCode,
  error: string
): Response =>
  Response.json({ error, code } satisfies ProcessImageV1ErrorResponse, {
    status,
    headers: NO_STORE,
  });

/** Only the host goes to the logs; a presigned query string is a credential. */
const hostOf = (url: string): string => new URL(url).host;

/** The error name only: a message can carry payload text. */
const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : "Error";

/**
 * `POST /v1/process-image`: token check, request validation, one
 * fixed image operation, then the result inline or uploaded to a presigned
 * link. The service holds no data and no credentials beyond its own token.
 */
export const handleProcessImageRequest = async (
  request: Request,
  deps: ProcessImageHandlerDeps
): Promise<Response> => {
  const fetchFn = deps.fetchFn ?? fetch;
  const log = deps.log ?? logWithPino;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  if (request.method !== "POST")
    return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST");
  if (deps.acceptedTokens.length === 0) {
    log("error", { msg: "INTERNAL_SERVICE_TOKEN is not set or too short" });
    return jsonError(503, "NOT_CONFIGURED", "Image service is not configured");
  }
  if (
    !isAuthorizedServiceRequest(
      request.headers.get("authorization"),
      deps.acceptedTokens
    )
  ) {
    log("warn", { msg: "Unauthorized image request" });
    return jsonError(401, "UNAUTHORIZED", "Unauthorized");
  }

  let body: unknown;
  try {
    const raw = await readBodyWithLimit(request.body, VERCEL_BODY_MAX_BYTES);
    body = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      return jsonError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    return jsonError(400, "INVALID_REQUEST", "Request body must be JSON");
  }

  const parsed = parseProcessImageV1Request(body);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const imageRequest = parsed.value;
  const context: Record<string, unknown> = {
    requestId: imageRequest.requestId,
    orgId: imageRequest.orgId,
    source: imageRequest.inputUrl ? "inputUrl" : "input",
    delivery: imageRequest.outputUrl ? "uploaded" : "inline",
  };

  let operation: ProcessImageV1Operation;
  if (imageRequest.input) {
    operation = imageRequest.input;
  } else {
    try {
      operation = await loadStagedOperation(
        imageRequest.inputUrl as string,
        fetchFn
      );
    } catch (error) {
      if (error instanceof InvalidStagedInputError)
        return jsonError(
          400,
          "INVALID_REQUEST",
          `Staged input: ${error.message}`
        );
      log("warn", {
        ...context,
        msg: "Could not load inputUrl",
        host: hostOf(imageRequest.inputUrl as string),
        err: errorName(error),
      });
      return jsonError(
        error instanceof BodyTooLargeError ? 413 : 502,
        error instanceof BodyTooLargeError
          ? "PAYLOAD_TOO_LARGE"
          : "INPUT_FETCH_FAILED",
        error instanceof BodyTooLargeError
          ? "Staged input is too large"
          : "Could not load inputUrl"
      );
    }
  }
  context.operation = operation.operation;

  const remainingMs = Math.max(
    1,
    (deps.deadlineMs ?? DEFAULT_DEADLINE_MS) - (now() - startedAt)
  );
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(remainingMs),
  ]);
  let result: ProcessImageV1Result;
  try {
    result = await deps.execute(operation, signal);
    signal.throwIfAborted();
  } catch (error) {
    const timedOut = signal.aborted;
    log(timedOut ? "error" : "warn", {
      ...context,
      msg: "Image operation failed",
      ms: now() - startedAt,
      err: errorName(error),
    });
    return timedOut
      ? jsonError(504, "PROCESSING_TIMEOUT", "Image operation timed out")
      : jsonError(
          422,
          "PROCESSING_FAILED",
          error instanceof Error
            ? error.message.slice(0, 300)
            : "Image operation failed"
        );
  }

  if (imageRequest.outputUrl) {
    const resultBody = Buffer.from(JSON.stringify(result));
    try {
      await uploadResult(imageRequest.outputUrl, resultBody, fetchFn, signal);
    } catch (error) {
      log("error", {
        ...context,
        msg: "Result upload failed",
        host: hostOf(imageRequest.outputUrl),
        err: errorName(error),
        deadlineReached: signal.aborted,
      });
      return signal.aborted
        ? jsonError(
            504,
            "PROCESSING_TIMEOUT",
            "Result upload ran past the deadline"
          )
        : jsonError(502, "UPLOAD_FAILED", "Could not upload to outputUrl");
    }
    log("info", {
      ...context,
      msg: "Processed",
      byteLength: resultBody.byteLength,
      ms: now() - startedAt,
    });
    return Response.json(
      {
        delivery: "uploaded",
        byteLength: resultBody.byteLength,
      } satisfies ProcessImageV1UploadedResponse,
      { headers: NO_STORE }
    );
  }

  const response = {
    delivery: "inline",
    result,
  } satisfies ProcessImageV1InlineResponse;
  const byteLength = Buffer.byteLength(JSON.stringify(response));
  if (byteLength > PROCESS_IMAGE_INLINE_RESULT_MAX_BYTES)
    return jsonError(
      413,
      "RESULT_TOO_LARGE_FOR_INLINE",
      "Result is too large to return inline; send outputUrl"
    );
  log("info", {
    ...context,
    msg: "Processed",
    byteLength,
    ms: now() - startedAt,
  });
  return Response.json(response, { headers: NO_STORE });
};
