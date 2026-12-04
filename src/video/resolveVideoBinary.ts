import { accessSync, constants } from "node:fs";
import { createRequire } from "node:module";

const load = createRequire(__filename);

export type VideoBinary = "ffmpeg" | "ffprobe";

/**
 * The ffmpeg and ffprobe executables. `FFMPEG_PATH` and
 * `FFPROBE_PATH` override the pinned packages; no PATH or shell lookup.
 */
export const resolveVideoBinary = (
  tool: VideoBinary,
  env: Record<string, string | undefined> = process.env
): string => {
  const override = (
    tool === "ffmpeg" ? env.FFMPEG_PATH : env.FFPROBE_PATH
  )?.trim();
  const path =
    override ||
    (tool === "ffmpeg"
      ? (load("ffmpeg-static") as string | null)
      : (() => {
          const record = load("@derhuerst/ffprobe-static") as
            | string
            | { path?: string };
          return typeof record === "string" ? record : record.path;
        })());
  if (typeof path !== "string" || !path.trim())
    throw new Error(`The ${tool} executable is unavailable.`);
  accessSync(path, constants.X_OK);
  return path;
};
