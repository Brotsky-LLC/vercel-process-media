import { REMOTE_IO_TIMEOUT_MS } from "./remoteIoTimeout";

/**
 * PUTs the result JSON to the caller's presigned link. The upload
 * stops at whichever comes first: its own 30 s budget or the request deadline
 * (`deadline`), so delivery never runs past the function's maxDuration.
 */
export const uploadResult = async (
  outputUrl: string,
  body: Buffer,
  fetchFn: typeof fetch,
  deadline: AbortSignal
): Promise<void> => {
  const response = await fetchFn(outputUrl, {
    method: "PUT",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: new Uint8Array(body),
    signal: AbortSignal.any([
      deadline,
      AbortSignal.timeout(REMOTE_IO_TIMEOUT_MS),
    ]),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`outputUrl answered ${response.status}`);
};
