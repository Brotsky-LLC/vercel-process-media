import { executeImageOperation } from "../../src/executeImageOperation";
import { handleProcessImageRequest } from "../../src/handleProcessImageRequest";
import { resolveServiceTokens } from "../../src/resolveServiceTokens";

/** `POST /v1/process-image`: see src/contract.ts for the request and response. */
export async function POST(request: Request): Promise<Response> {
  return handleProcessImageRequest(request, {
    acceptedTokens: resolveServiceTokens(process.env),
    execute: executeImageOperation,
  });
}
