import { afterAll, beforeAll, expect, test } from "bun:test";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { createVideoServiceServer } from "../src/createVideoServiceServer";

const TOKEN = "t".repeat(40);
const server = createVideoServiceServer({ INTERNAL_SERVICE_TOKEN: TOKEN });
let port = 0;

/** node:http client: the test preload swaps the global fetch. */
const call = (
  method: string,
  path: string,
  { token, body }: { token?: string; body?: unknown } = {}
) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          "Content-Type": "application/json",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString("utf8"),
          })
        );
      }
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test("the local video service answers health and refuses unknown paths", async () => {
  const health = await call("GET", "/v1/health");
  expect(health.status).toBe(200);
  expect(JSON.parse(health.text)).toEqual({ ok: true, api: "v1" });
  expect((await call("GET", "/nope")).status).toBe(404);
});

test("the local video service checks the token and runs the real handler", async () => {
  const body = { operation: "check-runtime" };
  expect((await call("POST", "/v1/process-video", { body })).status).toBe(401);
  const ok = await call("POST", "/v1/process-video", { token: TOKEN, body });
  expect(ok.status).toBe(200);
  expect(JSON.parse(ok.text).result).toMatchObject({
    operation: "check-runtime",
    ffmpeg: true,
  });
});

/** Starts a server for `env`, runs `run` against its port, then stops it. */
const withServer = async <T>(
  env: Record<string, string | undefined>,
  run: () => Promise<T>
): Promise<T> => {
  const local = createVideoServiceServer(env);
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  const previousPort = port;
  port = (local.address() as AddressInfo).port;
  try {
    return await run();
  } finally {
    port = previousPort;
    local.closeAllConnections();
    local.close();
  }
};

const probeBody = {
  operation: "probe",
  inputUrl:
    "http://127.0.0.1:9/bucket/in.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc",
};

test("the local video service honours the storage origins in its own env, not the process env", async () => {
  const without = await withServer({ INTERNAL_SERVICE_TOKEN: TOKEN }, () =>
    call("POST", "/v1/process-video", { token: TOKEN, body: probeBody })
  );
  const withOrigin = await withServer(
    {
      INTERNAL_SERVICE_TOKEN: TOKEN,
      PROCESS_MEDIA_STORAGE_ORIGINS: "http://127.0.0.1:9",
    },
    () => call("POST", "/v1/process-video", { token: TOKEN, body: probeBody })
  );
  // Without the origin the link is refused up front; with it the link passes
  // the check and the (unreachable) fetch fails later with a different answer.
  expect(without.text).not.toBe(withOrigin.text);
  expect(without.text).toMatch(/inputUrl|storage|link|origin/i);
});

test("the local video service answers 500 instead of hanging when the handler throws", async () => {
  const exploding = new Proxy({} as Record<string, string | undefined>, {
    get() {
      throw new Error("env exploded");
    },
  });
  const failed = await withServer(exploding, () =>
    call("POST", "/v1/process-video", { token: TOKEN, body: probeBody })
  );
  expect(failed.status).toBe(500);
  expect(JSON.parse(failed.text).error).toContain("env exploded");
});
