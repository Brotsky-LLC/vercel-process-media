#!/usr/bin/env bun
/**
 * A local stand-in for the deployed media service: serves
 * `POST /v1/process-video` and `GET /v1/health` on http://localhost:3999 using
 * the same handler code Vercel runs. Point your app at it with
 * `PROCESS_VIDEO_SERVICE_URL=http://localhost:3999` and a
 * `INTERNAL_SERVICE_TOKEN` of at least 32 characters (the same value in both).
 * For LocalStack storage also set
 * `PROCESS_MEDIA_STORAGE_ORIGINS=http://localhost:4566`.
 */
import { createVideoServiceServer } from "../src/createVideoServiceServer";

const port = Number(process.env.PORT ?? 3999);

createVideoServiceServer(process.env).listen(port, () => {
  console.log(`process-media dev server on http://localhost:${port}`);
});
