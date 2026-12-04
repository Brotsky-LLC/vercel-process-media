import { z } from "zod";
import type { ScormMediaKind, ScormMediaStats } from "../../videoContract";
import { REMOTE_INPUT_FLAGS } from "../probeVideoFile";
import { runVideoTool } from "../runVideoTool";
import { withRemoteVideoInput } from "../withRemoteVideoInput";

const LOCAL_INPUT_FLAGS = ["-protocol_whitelist", "file,pipe"];

const finite = z.coerce.number().finite().optional();
const probeOutput = z.object({
  format: z.object({ duration: finite, bit_rate: finite }).optional(),
  streams: z
    .array(
      z.object({
        codec_type: z.string(),
        codec_name: z.string().optional(),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        channels: z.number().int().positive().optional(),
        sample_rate: finite,
        bit_rate: finite,
      })
    )
    .max(100),
});

/** What a probe reads besides the public stats, for building encoder settings. */
export interface ScormMediaProbe extends ScormMediaStats {
  /** Audio sample rate in Hz, when there is an audio stream. */
  audioSampleRate: number | null;
  /** Audio stream bitrate in kbps, when ffprobe reports one. */
  audioBitrateKbps: number | null;
}

const kbps = (bitsPerSecond: number | undefined): number | null =>
  bitsPerSecond && bitsPerSecond > 0 ? Math.round(bitsPerSecond / 1000) : null;

/**
 * Measures one SCORM package media file with ffprobe: length,
 * pixel size, bitrate, codecs and audio channels. A source video is read from
 * its storage link through the loopback range endpoint; audio, images and
 * every encoded result are read from a local file. Refuses a file that is not the
 * expected kind, so a renamed file never reaches an encoder.
 */
export const probeScormMediaFile = async (
  kind: ScormMediaKind,
  source: { url: string } | { path: string },
  signal: AbortSignal
): Promise<ScormMediaProbe> => {
  const remote = "url" in source;
  if (remote && kind !== "video")
    throw new Error("Audio and images are read from a downloaded file.");
  if (!remote && (!source.path.startsWith("/") || source.path.includes("\0")))
    throw new Error("A local media worker path is required.");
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
        "format=duration,bit_rate:stream=codec_type,codec_name,width,height,channels,sample_rate,bit_rate",
        "-of",
        "json",
        input,
      ],
    });
  const output = remote
    ? await withRemoteVideoInput(source.url, signal, run)
    : await run(source.path);
  const parsed = probeOutput.parse(JSON.parse(output));
  const video = parsed.streams.find((s) => s.codec_type === "video");
  const audio = parsed.streams.find((s) => s.codec_type === "audio");
  if (kind !== "audio" && (!video?.width || !video.height))
    throw new Error("The file has no readable picture.");
  if (kind === "audio" && !audio)
    throw new Error("The file has no readable audio.");
  const durationSec =
    kind === "image" ? null : (parsed.format?.duration ?? null);
  if (kind !== "image" && (!durationSec || durationSec <= 0))
    throw new Error("The file has no readable length.");
  return {
    durationSec,
    width: kind === "audio" ? null : (video?.width ?? null),
    height: kind === "audio" ? null : (video?.height ?? null),
    bitrateKbps: kind === "image" ? null : kbps(parsed.format?.bit_rate),
    videoCodec: kind === "audio" ? null : (video?.codec_name ?? null),
    audioCodec: audio?.codec_name ?? null,
    audioChannels: audio?.channels ?? null,
    audioSampleRate: audio?.sample_rate ?? null,
    audioBitrateKbps: kbps(audio?.bit_rate),
  };
};
