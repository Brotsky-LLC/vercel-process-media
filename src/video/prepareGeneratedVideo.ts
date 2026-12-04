import { stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { PROCESS_VIDEO_MAX_VIDEO_BYTES } from "../videoContract";
import { runVideoTool } from "./runVideoTool";

const probeSchema = z.object({
  format: z.object({
    duration: z.coerce.number().finite().positive(),
    format_name: z.string(),
  }),
  streams: z.array(
    z.object({
      codec_type: z.string(),
      width: z.number().optional(),
      height: z.number().optional(),
    })
  ),
});

/**
 * Decodes the provider's real bytes, trims combined extensions to the authored
 * duration, keeps the audio, and checks the resulting MP4. `directory` holds the downloaded
 * `provider.mp4`; the result is `clip.mp4` beside it.
 */
export const prepareGeneratedVideo = async ({
  directory,
  durationSec,
  signal,
}: {
  directory: string;
  durationSec: number;
  signal: AbortSignal;
}) => {
  if (!Number.isSafeInteger(durationSec) || durationSec < 1 || durationSec > 30)
    throw new Error("Choose a video duration from 1 to 30 seconds.");
  const source = join(directory, "provider.mp4");
  const output = join(directory, "clip.mp4");
  const probe = async (path: string) =>
    probeSchema.parse(
      JSON.parse(
        await runVideoTool({
          tool: "ffprobe",
          args: [
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            path,
          ],
          timeoutMs: 10_000,
          signal,
        })
      )
    );
  const before = await probe(source);
  if (
    !before.format.format_name.split(",").includes("mp4") ||
    before.format.duration < durationSec - 0.05 ||
    before.format.duration > 37 ||
    !before.streams.some((stream) => stream.codec_type === "audio") ||
    before.streams.filter((stream) => stream.codec_type === "video").length !==
      1
  )
    throw new Error(
      "The provider video does not contain the requested playable footage and audio."
    );
  await runVideoTool({
    tool: "ffmpeg",
    args: [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-i",
      source,
      "-t",
      String(durationSec),
      "-map",
      "0:v:0",
      "-map",
      "0:a:0",
      "-map_metadata",
      "-1",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      "-fs",
      String(PROCESS_VIDEO_MAX_VIDEO_BYTES),
      output,
    ],
    timeoutMs: 90_000,
    signal,
  });
  const after = await probe(output);
  const video = after.streams.find((stream) => stream.codec_type === "video");
  if (
    !video?.width ||
    !video.height ||
    after.format.duration > 30 ||
    Math.abs(after.format.duration - durationSec) > 0.05 ||
    !after.streams.some((stream) => stream.codec_type === "audio") ||
    (await stat(output)).size > PROCESS_VIDEO_MAX_VIDEO_BYTES
  )
    throw new Error(
      "The generated clip did not verify its actual duration, video and audio."
    );
  return {
    outputPath: output,
    durationSec: after.format.duration,
    width: video.width,
    height: video.height,
  };
};
