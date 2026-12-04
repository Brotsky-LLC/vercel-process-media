import { z } from "zod";
import { runVideoTool } from "./runVideoTool";
import { withRemoteVideoInput } from "./withRemoteVideoInput";

/** Flags that stop ffmpeg and ffprobe from reading anything but the loopback link. */
export const REMOTE_INPUT_FLAGS = [
  "-protocol_whitelist",
  "http,https,tcp,tls",
  "-rw_timeout",
  "30000000",
  "-http_proxy",
  "",
  "-f",
  "mov",
  "-enable_drefs",
  "0",
  "-use_absolute_path",
  "0",
];

const LOCAL_INPUT_FLAGS = ["-protocol_whitelist", "file,pipe"];

const probeOutput = z.object({
  format: z.object({ duration: z.string() }),
  streams: z.array(z.object({ codec_type: z.string() })).max(100),
});

export interface VideoProbe {
  durationSec: number;
  hasAudio: boolean;
  hasVideo: boolean;
}

/**
 * Reads the real duration and streams of a local file, or of a storage link
 * through the loopback range endpoint.
 */
export const probeVideoSource = async (
  source: { path: string } | { url: string },
  signal?: AbortSignal
): Promise<VideoProbe> => {
  const remote = "url" in source;
  if (!remote && (!source.path.startsWith("/") || source.path.includes("\0")))
    throw new Error("A local video worker path is required.");
  const run = (input: string) =>
    runVideoTool({
      tool: "ffprobe",
      signal,
      timeoutMs: 60_000,
      args: [
        "-v",
        "error",
        ...(remote ? REMOTE_INPUT_FLAGS : LOCAL_INPUT_FLAGS),
        "-show_entries",
        "format=duration:stream=codec_type",
        "-of",
        "json",
        input,
      ],
    });
  const output = remote
    ? await withRemoteVideoInput(source.url, signal, run)
    : await run(source.path);
  const parsed = probeOutput.parse(JSON.parse(output));
  const durationSec = Number(parsed.format.duration);
  if (
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    durationSec > 600 * 10_000
  )
    throw new Error(
      "The video duration is invalid or exceeds the worker chunk limit."
    );
  return {
    durationSec,
    hasAudio: parsed.streams.some((s) => s.codec_type === "audio"),
    hasVideo: parsed.streams.some((s) => s.codec_type === "video"),
  };
};
