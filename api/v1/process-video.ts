import { handleProcessVideoRequest } from "../../src/handleProcessVideoRequest";
import { resolveServiceTokens } from "../../src/resolveServiceTokens";
import { executeVideoOperation } from "../../src/video/executeVideoOperation";

/** `POST /v1/process-video`: see src/videoContract.ts for the request and response. */
export async function POST(request: Request): Promise<Response> {
  return handleProcessVideoRequest(request, {
    acceptedTokens: resolveServiceTokens(process.env),
    execute: (videoRequest, signal) =>
      executeVideoOperation(videoRequest, signal),
  });
}
