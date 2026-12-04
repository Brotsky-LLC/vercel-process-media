import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeStorageObject {
  body: Uint8Array;
  contentType: string;
  versionId: string;
}

/**
 * A stand-in for S3 on 127.0.0.1: GET with byte ranges, PUT that
 * answers with an `x-amz-version-id`, and a recorded copy of every object. The
 * links it makes carry an `X-Amz-Signature`, as the service requires. Built on
 * `node:http`, not `Bun.serve`, because the suite's happy-dom preload swaps the
 * global `Response` that `Bun.serve` insists on.
 */
export const startFakeStorage = () => {
  const objects = new Map<string, FakeStorageObject>();
  let versions = 0;
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://x").pathname;
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        versions += 1;
        objects.set(path, {
          body: new Uint8Array(Buffer.concat(chunks)),
          contentType: request.headers["content-type"] ?? "",
          versionId: `version-${versions}`,
        });
        response.writeHead(200, { "x-amz-version-id": `version-${versions}` });
        response.end();
      });
      return;
    }
    const object = objects.get(path);
    if (!object) {
      response.writeHead(404).end("missing");
      return;
    }
    const total = object.body.byteLength;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
    const common = {
      "accept-ranges": "bytes",
      "content-type": object.contentType,
    };
    if (!range) {
      response.writeHead(200, { ...common, "content-length": total });
      response.end(request.method === "HEAD" ? undefined : object.body);
      return;
    }
    const start = range[1] ? Number(range[1]) : total - Number(range[2]);
    const end = range[1] && range[2] ? Number(range[2]) : total - 1;
    const slice = object.body.slice(start, Math.min(end, total - 1) + 1);
    response.writeHead(206, {
      ...common,
      "content-length": slice.byteLength,
      "content-range": `bytes ${start}-${start + slice.byteLength - 1}/${total}`,
    });
    response.end(request.method === "HEAD" ? undefined : slice);
  });
  server.listen(0, "127.0.0.1");
  /**
   * The service's `fetchFn` for whole-file GET and PUT, answered from memory.
   * Under the suite's happy-dom preload the global `fetch` enforces browser
   * cross-origin rules, so the tests hand the service this instead.
   */
  const fetchFn = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const path = new URL(String(input)).pathname;
    if (init?.method === "PUT") {
      versions += 1;
      objects.set(path, {
        body: new Uint8Array(init.body as Uint8Array),
        contentType: new Headers(init.headers).get("content-type") ?? "",
        versionId: `version-${versions}`,
      });
      return new Response(null, {
        status: 200,
        headers: { "x-amz-version-id": `version-${versions}` },
      });
    }
    const object = objects.get(path);
    return object
      ? new Response(object.body.slice(), { status: 200 })
      : new Response("missing", { status: 404 });
  }) as typeof fetch;
  const origin = () =>
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    objects,
    fetchFn,
    get env() {
      return { PROCESS_MEDIA_STORAGE_ORIGINS: origin() };
    },
    url: (key: string) => `${origin()}/${key}?X-Amz-Signature=test`,
    put: (
      key: string,
      body: Uint8Array,
      contentType = "application/octet-stream"
    ) => {
      versions += 1;
      objects.set(`/${key}`, {
        body,
        contentType,
        versionId: `version-${versions}`,
      });
      return `version-${versions}`;
    },
    get: (key: string) => objects.get(`/${key}`),
    /** The stored object, or a failure naming the key when it is missing. */
    must: (key: string): FakeStorageObject => {
      const object = objects.get(`/${key}`);
      if (!object) throw new Error(`No stored object at ${key}`);
      return object;
    },
    stop: () => server.close(),
  };
};
