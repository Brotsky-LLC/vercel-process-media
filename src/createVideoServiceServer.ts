import { createServer, type Server } from "node:http";
import { Readable } from "node:stream";
import { handleProcessVideoRequest } from "./handleProcessVideoRequest";
import { resolveServiceTokens } from "./resolveServiceTokens";
import { executeVideoOperation } from "./video/executeVideoOperation";

/**
 * A plain Node server that serves `POST /v1/process-video` and
 * `GET /v1/health` with the same handler code Vercel runs. It does
 * not listen: the caller picks the port. Local development and the E2E suite
 * use it as a stand-in for the deployed media service. Tokens and storage
 * origins are read from `env` on every request.
 *
 * @example
 * ```ts
 * import { createVideoServiceServer } from "./createVideoServiceServer";
 *
 * const server = createVideoServiceServer(process.env);
 * server.listen(0, "127.0.0.1");
 * ```
 */
export const createVideoServiceServer = (
  env: Record<string, string | undefined>
): Server =>
  createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url ?? "/", "http://localhost");
      let response: Response;
      if (url.pathname === "/v1/health") {
        response = Response.json({ ok: true, api: "v1" });
      } else if (url.pathname === "/v1/process-video") {
        const hasBody = incoming.method !== "GET" && incoming.method !== "HEAD";
        response = await handleProcessVideoRequest(
          new Request(url, {
            method: incoming.method,
            headers: incoming.headers as Record<string, string>,
            body: hasBody
              ? (Readable.toWeb(incoming) as unknown as ReadableStream)
              : undefined,
            // @ts-expect-error Node needs this for a streamed request body.
            duplex: "half",
          }),
          {
            acceptedTokens: resolveServiceTokens(env),
            execute: (request, signal) =>
              executeVideoOperation(request, signal, { env }),
          }
        );
      } else {
        response = new Response("Not found", { status: 404 });
      }
      outgoing.writeHead(
        response.status,
        Object.fromEntries(response.headers.entries())
      );
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      // An unexpected failure must answer, not leave the caller hanging.
      const message = error instanceof Error ? error.message : String(error);
      if (!outgoing.headersSent) {
        outgoing.writeHead(500, { "Content-Type": "application/json" });
      }
      outgoing.end(JSON.stringify({ error: message }));
    }
  });
