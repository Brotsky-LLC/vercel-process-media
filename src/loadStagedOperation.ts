import {
  PROCESS_IMAGE_REMOTE_INPUT_MAX_BYTES,
  type ProcessImageV1Operation,
} from "./contract";
import { parseOperation } from "./operationSchema";
import { readBodyWithLimit } from "./readBodyWithLimit";
import { REMOTE_IO_TIMEOUT_MS } from "./remoteIoTimeout";

/** The staged JSON downloaded fine but is not a valid operation. */
export class InvalidStagedInputError extends Error {}

/**
 * Downloads a staged operation from a presigned GET link and validates it the
 * same way as an inline one. Size-capped while reading.
 */
export const loadStagedOperation = async (
  inputUrl: string,
  fetchFn: typeof fetch
): Promise<ProcessImageV1Operation> => {
  const response = await fetchFn(inputUrl, {
    method: "GET",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(REMOTE_IO_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`inputUrl answered ${response.status}`);
  }
  const raw = await readBodyWithLimit(
    response.body,
    PROCESS_IMAGE_REMOTE_INPUT_MAX_BYTES
  );
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new InvalidStagedInputError("Staged input is not JSON");
  }
  const parsed = parseOperation(json);
  if (!parsed.ok) throw new InvalidStagedInputError(parsed.error);
  return parsed.value;
};
