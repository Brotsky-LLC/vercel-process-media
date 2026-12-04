import type { ProcessImageV1Request } from "./contract";
import { parseOperation } from "./operationSchema";

export type ParsedProcessImageV1Request =
  | { ok: true; value: ProcessImageV1Request }
  | { ok: false; error: string };

const REQUEST_KEYS = new Set([
  "input",
  "inputUrl",
  "outputUrl",
  "requestId",
  "orgId",
]);
const CORRELATION_ID = /^[\w.:-]{1,128}$/;

class InvalidRequestError extends Error {}

const fail = (message: string): never => {
  throw new InvalidRequestError(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseHttpsUrl = (value: unknown, label: string): string => {
  if (typeof value !== "string" || value.length > 8192)
    fail(`${label} must be a URL`);
  let url: URL;
  try {
    url = new URL(value as string);
  } catch {
    return fail(`${label} must be a URL`);
  }
  if (url.protocol !== "https:" || url.username || url.password)
    fail(`${label} must be an https URL without credentials`);
  return url.href;
};

const parseCorrelationId = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !CORRELATION_ID.test(value))
    fail(`${label} must be 1 to 128 letters, digits, '.', ':', '_' or '-'`);
  return value as string;
};

const parseRequest = (body: unknown): ProcessImageV1Request => {
  if (!isRecord(body)) return fail("Request body must be a JSON object");
  for (const key of Object.keys(body)) {
    if (!REQUEST_KEYS.has(key)) fail(`Unknown request field: ${key}`);
  }
  const hasInput = body.input !== undefined;
  if (hasInput === (body.inputUrl !== undefined))
    fail("Send exactly one of input and inputUrl");

  const request: ProcessImageV1Request = {};
  if (hasInput) {
    const parsed = parseOperation(body.input);
    if (!parsed.ok) fail(`input.${parsed.error}`);
    else request.input = parsed.value;
  } else {
    request.inputUrl = parseHttpsUrl(body.inputUrl, "inputUrl");
  }
  if (body.outputUrl !== undefined)
    request.outputUrl = parseHttpsUrl(body.outputUrl, "outputUrl");
  if (body.requestId !== undefined)
    request.requestId = parseCorrelationId(body.requestId, "requestId");
  if (body.orgId !== undefined)
    request.orgId = parseCorrelationId(body.orgId, "orgId");
  return request;
};

/**
 * Validates a `/v1/process-image` request body. Unknown fields are refused so
 * a caller typo fails loudly instead of being ignored. A staged operation
 * (`inputUrl`) is validated the same way once it has been downloaded.
 */
export const parseProcessImageV1Request = (
  body: unknown
): ParsedProcessImageV1Request => {
  try {
    return { ok: true, value: parseRequest(body) };
  } catch (error) {
    if (error instanceof InvalidRequestError)
      return { ok: false, error: error.message };
    throw error;
  }
};
