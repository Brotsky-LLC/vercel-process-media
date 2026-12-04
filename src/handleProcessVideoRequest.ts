import { isAuthorizedServiceRequest } from "./isAuthorizedServiceRequest";
import { type LogLevel, logWithPino } from "./logger";
import { BodyTooLargeError, readBodyWithLimit } from "./readBodyWithLimit";
import { StorageUrlError } from "./video/assertStorageUrl";
import { parseProcessVideoV1Request } from "./video/parseProcessVideoV1Request";
import {
  InputFetchError,
  InputTooLargeError,
  OutputUploadError,
} from "./video/remoteFiles";
import {
  PROCESS_VIDEO_BODY_MAX_BYTES,
  PROCESS_VIDEO_DEADLINE_MS,
  type ProcessVideoV1ErrorCode,
  type ProcessVideoV1ErrorResponse,
  type ProcessVideoV1Request,
  type ProcessVideoV1Response,
  type ProcessVideoV1Result,
} from "./videoContract";

export interface ProcessVideoHandlerDeps {
  acceptedTokens: readonly string[];
  execute: (
    request: ProcessVideoV1Request,
    signal: AbortSignal
  ) => Promise<ProcessVideoV1Result>;
  /** Defaults to the service's pino logger. */
  log?: (level: LogLevel, fields: Record<string, unknown>) => void;
  now?: () => number;
  /** The whole request's budget; under the function's 300 s limit. */
  deadlineMs?: number;
}

const NO_STORE = { "Cache-Control": "no-store" };

const jsonError = (
  status: number,
  code: ProcessVideoV1ErrorCode,
  error: string
): Response =>
  Response.json({ error, code } satisfies ProcessVideoV1ErrorResponse, {
    status,
    headers: NO_STORE,
  });

/** The error name only: a message can carry link text or script text. */
const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : "Error";

/**
 * `POST /v1/process-video`: token check, request validation, one
 * fixed ffmpeg operation reading and writing presigned S3 links, then a small
 * JSON result. The service holds no data and no credentials beyond its token.
 */
export const handleProcessVideoRequest = async (
  request: Request,
  deps: ProcessVideoHandlerDeps
): Promise<Response> => {
  const log = deps.log ?? logWithPino;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  if (request.method !== "POST")
    return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST");
  if (deps.acceptedTokens.length === 0) {
    log("error", { msg: "INTERNAL_SERVICE_TOKEN is not set or too short" });
    return jsonError(503, "NOT_CONFIGURED", "Video service is not configured");
  }
  if (
    !isAuthorizedServiceRequest(
      request.headers.get("authorization"),
      deps.acceptedTokens
    )
  ) {
    log("warn", { msg: "Unauthorized video request" });
    return jsonError(401, "UNAUTHORIZED", "Unauthorized");
  }

  let body: unknown;
  try {
    const raw = await readBodyWithLimit(
      request.body,
      PROCESS_VIDEO_BODY_MAX_BYTES
    );
    body = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      return jsonError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    return jsonError(400, "INVALID_REQUEST", "Request body must be JSON");
  }

  const parsed = parseProcessVideoV1Request(body);
  if (!parsed.ok) return jsonError(400, "INVALID_REQUEST", parsed.error);
  const videoRequest = parsed.value;
  const context = {
    requestId: videoRequest.requestId,
    orgId: videoRequest.orgId,
    operation: videoRequest.operation,
  };

  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(deps.deadlineMs ?? PROCESS_VIDEO_DEADLINE_MS),
  ]);
  try {
    const result = await deps.execute(videoRequest, signal);
    signal.throwIfAborted();
    log("info", { ...context, msg: "Processed", ms: now() - startedAt });
    return Response.json({ result } satisfies ProcessVideoV1Response, {
      headers: NO_STORE,
    });
  } catch (error) {
    log(signal.aborted ? "error" : "warn", {
      ...context,
      msg: "Video operation failed",
      ms: now() - startedAt,
      err: errorName(error),
    });
    if (signal.aborted)
      return jsonError(504, "PROCESSING_TIMEOUT", "Video operation timed out");
    if (error instanceof StorageUrlError)
      return jsonError(400, "INVALID_REQUEST", error.message);
    if (error instanceof InputTooLargeError)
      return jsonError(413, "PAYLOAD_TOO_LARGE", error.message);
    if (error instanceof InputFetchError)
      return jsonError(502, "INPUT_FETCH_FAILED", error.message);
    if (error instanceof OutputUploadError)
      return jsonError(502, "UPLOAD_FAILED", error.message);
    return jsonError(
      422,
      "PROCESSING_FAILED",
      error instanceof Error
        ? error.message.slice(0, 300)
        : "Video operation failed"
    );
  }
};
