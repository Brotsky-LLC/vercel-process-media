import { spawn } from "node:child_process";
import { resolveVideoBinary, type VideoBinary } from "./resolveVideoBinary";

/** Longest a single ffmpeg or ffprobe run may take. */
export const VIDEO_TOOL_MAX_MS = 240_000;

/**
 * Runs ffmpeg or ffprobe without a shell, with bounded output and time, and a
 * cancellation that kills the child. Decoder messages never leave this function: they can
 * carry file paths and link text.
 */
export const runVideoTool = ({
  tool,
  args,
  signal,
  timeoutMs = 180_000,
}: {
  tool: VideoBinary;
  args: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string> => {
  signal?.throwIfAborted();
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > VIDEO_TOOL_MAX_MS
  )
    throw new Error("The video tool timeout is invalid.");
  const binary = resolveVideoBinary(tool);
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let failed = false;
    const stop = () => {
      failed = true;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (Buffer.byteLength(output) > 262_144) stop();
    });
    child.stderr.resume();
    child.once("error", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      reject(new Error("The video worker requires ffmpeg and ffprobe."));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      if (failed || code !== 0)
        reject(
          new Error(
            "Video processing failed, was cancelled, or exceeded its worker limit."
          )
        );
      else resolve(output);
    });
  });
};
