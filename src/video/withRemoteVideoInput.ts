import { randomBytes } from "node:crypto";
import {
  type ClientRequest,
  createServer,
  request as httpRequest,
  type IncomingMessage,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import { pipeline } from "node:stream/promises";

/**
 * , moved here by keep the storage link's DNS and TLS in
 * the service runtime. The static decoder receives only a private,
 * bounded-lifetime numeric loopback endpoint that forwards range reads, so a
 * multi-gigabyte recording is never staged to disk. `input` must already have
 * passed `assertStorageUrl`.
 */
export async function withRemoteVideoInput<T>(
  input: string,
  signal: AbortSignal | undefined,
  action: (decoderInput: string) => Promise<T>
): Promise<T> {
  const source = new URL(input).toString();
  signal?.throwIfAborted();
  const route = `/${randomBytes(24).toString("hex")}`;
  const sockets = new Set<Socket>();
  const requests = new Set<() => void>();
  let host = "";
  let sourceFailed = false;
  const server = createServer((request, response) => {
    if (request.url !== route || request.headers.host !== host) {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405).end();
      return;
    }
    const range = request.headers.range;
    const [start, end] = range?.slice(6).split("-") ?? [];
    if (
      range &&
      (!/^bytes=(?:\d+-\d*|-\d+)$/.test(range) ||
        range
          .slice(6)
          .split("-")
          .filter(Boolean)
          .some((part) => !Number.isSafeInteger(Number(part))) ||
        (start && end && Number(end) < Number(start)) ||
        (start === "" && Number(end) === 0))
    ) {
      response.writeHead(416).end();
      return;
    }
    const controller = new AbortController();
    let sourceRequest: ClientRequest | undefined;
    let sourceResponse: IncomingMessage | undefined;
    const abort = () => {
      controller.abort();
      sourceResponse?.destroy();
      sourceRequest?.destroy();
    };
    requests.add(abort);
    signal?.addEventListener("abort", abort, { once: true });
    response.once("close", abort);
    void (async () => {
      try {
        const upstream = await new Promise<IncomingMessage>(
          (resolve, reject) => {
            // Node owns DNS/TLS, does not follow redirects, and keeps this request's socket separate from shared pools.
            const options: import("node:https").RequestOptions = {
              method: request.method,
              headers: {
                "accept-encoding": "identity",
                ...(range ? { range } : {}),
              },
              agent: false,
              signal: controller.signal,
              rejectUnauthorized: true,
            };
            sourceRequest = (
              new URL(source).protocol === "https:" ? httpsRequest : httpRequest
            )(source, options, (incoming) => {
              sourceResponse = incoming;
              resolve(incoming);
            });
            sourceRequest.once("error", reject);
            sourceRequest.end();
          }
        );
        const status = upstream.statusCode ?? 0;
        const encoding = upstream.headers["content-encoding"];
        if (
          ![200, 206, 416].includes(status) ||
          (encoding !== undefined && encoding !== "identity")
        )
          throw new Error("The pinned video source could not be read.");
        response.statusCode = status;
        response.setHeader("cache-control", "no-store");
        for (const name of [
          "content-type",
          "content-length",
          "content-range",
          "accept-ranges",
        ]) {
          const value = upstream.headers[name];
          if (typeof value === "string") response.setHeader(name, value);
        }
        if (request.method === "HEAD" || status === 416) {
          if (status === 416) response.setHeader("content-length", "0");
          upstream.destroy();
          response.end();
          return;
        }
        await pipeline(upstream, response);
      } catch {
        // Never pass presigned URLs or provider error bodies into decoder/product errors or logs.
        if (!controller.signal.aborted) sourceFailed = true;
        if (!response.headersSent) response.writeHead(502).end();
        else response.destroy();
      } finally {
        signal?.removeEventListener("abort", abort);
        response.removeListener("close", abort);
        abort();
        requests.delete(abort);
      }
    })();
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("The video range endpoint is unavailable.");
    host = `127.0.0.1:${address.port}`;
    signal?.throwIfAborted();
    const result = await action(`http://${host}${route}`);
    signal?.throwIfAborted();
    if (sourceFailed)
      throw new Error("The pinned video source could not be read.");
    return result;
  } finally {
    for (const abort of requests) abort();
    const closed = new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    for (const socket of sockets) socket.destroy();
    await closed;
  }
}
