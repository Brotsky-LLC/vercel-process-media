/**
 * The `/v1/process-image` contract. Callers can copy or import this file so
 * both sides compile against the same shapes. A breaking change becomes `/v2`,
 * served alongside `/v1` until callers have moved.
 *
 * The operations are a fixed list. None of them accepts a URL,
 * file path, bucket, key or pipeline spec: image bytes travel as base64.
 *
 * Keep this file free of imports: it is read from both projects.
 */

export const PROCESS_IMAGE_V1_PATH = "/v1/process-image";

/** Vercel caps a function request and response body at 4.5 MB. */
export const VERCEL_BODY_MAX_BYTES = 4.5 * 1024 * 1024;

/** A bigger operation goes through a presigned `inputUrl` instead of the body. */
export const PROCESS_IMAGE_INLINE_INPUT_MAX_BYTES = 3 * 1024 * 1024;

/** Largest staged operation JSON. */
export const PROCESS_IMAGE_REMOTE_INPUT_MAX_BYTES = 32 * 1024 * 1024;

/** A bigger result JSON needs a presigned `outputUrl`. */
export const PROCESS_IMAGE_INLINE_RESULT_MAX_BYTES = 4 * 1024 * 1024;

/** No decoded image may be larger than this many pixels. */
export const PROCESS_IMAGE_MAX_PIXELS = 40_000_000;

/** Photo stamp limits. */
export const PHOTO_STAMP_MAX_LINES = 12;
export const PHOTO_STAMP_MAX_LINE_LENGTH = 96;
/** Largest mini map picture the stamp operation accepts, base64. */
export const STAMP_MAP_ENCODED_MAX_BYTES = 2 * 1024 * 1024;

export type ThumbnailPreset = "email-announcement" | "marketplace-product";

/** One image operation. `bytes` is always base64. */
export type ProcessImageV1Operation =
  | { operation: "scan-evidence-hash"; bytes: string }
  | { operation: "vision-image"; bytes: string }
  | { operation: "vision-cap"; images: string[] }
  | { operation: "email-logo"; bytes: string }
  | { operation: "thumbnail"; bytes: string; preset?: ThumbnailPreset }
  | { operation: "image-metadata"; bytes: string }
  | { operation: "png"; bytes: string; maxPixels: number }
  | { operation: "reencode"; bytes: string; kind: "PNG" | "JPEG" }
  | { operation: "stamp-photo"; bytes: string; lines: string[]; map?: string };

export type ProcessImageV1OperationName = ProcessImageV1Operation["operation"];

/** The result of one image operation. */
export interface ProcessImageV1Result {
  perceptualDHash?: string;
  bytes?: string;
  images?: string[];
  width?: number;
  height?: number;
  pageCount?: number;
  contentType?: "image/png" | "image/webp" | "image/jpeg";
}

export interface ProcessImageV1Request {
  /** The operation, inline. Exactly one of `input` and `inputUrl`. */
  input?: ProcessImageV1Operation;
  /** A presigned HTTPS GET link to the staged operation JSON. */
  inputUrl?: string;
  /** A presigned HTTPS PUT link; the service uploads the result JSON there. */
  outputUrl?: string;
  /** Log correlation only. The service never looks either one up. */
  requestId?: string;
  orgId?: string;
}

/** Returned when the result fits in the response. */
export interface ProcessImageV1InlineResponse {
  delivery: "inline";
  result: ProcessImageV1Result;
}

/** Returned when the result JSON was uploaded to `outputUrl`. */
export interface ProcessImageV1UploadedResponse {
  delivery: "uploaded";
  byteLength: number;
}

export type ProcessImageV1Response =
  | ProcessImageV1InlineResponse
  | ProcessImageV1UploadedResponse;

export type ProcessImageV1ErrorCode =
  | "METHOD_NOT_ALLOWED"
  | "NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_REQUEST"
  | "INPUT_FETCH_FAILED"
  | "PROCESSING_TIMEOUT"
  | "PROCESSING_FAILED"
  | "RESULT_TOO_LARGE_FOR_INLINE"
  | "UPLOAD_FAILED";

export interface ProcessImageV1ErrorResponse {
  error: string;
  code: ProcessImageV1ErrorCode;
}
