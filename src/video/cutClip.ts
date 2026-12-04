import { stat } from "node:fs/promises";
import {
  PROCESS_VIDEO_MAX_CLIP_SECONDS,
  PROCESS_VIDEO_MAX_VIDEO_BYTES,
} from "../videoContract";
import { probeVideoSource, REMOTE_INPUT_FLAGS } from "./probeVideoFile";
import { runVideoTool } from "./runVideoTool";
import { withRemoteVideoInput } from "./withRemoteVideoInput";

/**
 * Produces a mobile-playable MP4 clip of at most five minutes from a storage
 * link and checks the real file before it is uploaded.
 */
export const cutClip = async ({
  inputUrl,
  outputPath,
  startSec,
  endSec,
  sourceDurationSec,
  signal,
}: {
  inputUrl: string;
  outputPath: string;
  startSec: number;
  endSec: number;
  sourceDurationSec: number;
  signal: AbortSignal;
}) => {
  if (
    !outputPath.startsWith("/") ||
    !outputPath.endsWith(".mp4") ||
    !Number.isFinite(startSec) ||
    startSec < 0 ||
    !Number.isFinite(endSec) ||
    endSec <= startSec ||
    endSec - startSec > PROCESS_VIDEO_MAX_CLIP_SECONDS ||
    !Number.isFinite(sourceDurationSec) ||
    endSec > sourceDurationSec
  )
    throw new Error("Select a valid video range of at most five minutes.");
  await withRemoteVideoInput(inputUrl, signal, (input) =>
    runVideoTool({
      tool: "ffmpeg",
      signal,
      args: [
        "-nostdin",
        "-v",
        "error",
        "-y",
        ...REMOTE_INPUT_FLAGS,
        "-ss",
        String(startSec),
        "-i",
        input,
        "-t",
        String(endSec - startSec),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-sn",
        "-dn",
        "-vf",
        "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-b:v",
        "1800k",
        "-maxrate",
        "2M",
        "-bufsize",
        "4M",
        "-b:a",
        "128k",
        "-fs",
        String(PROCESS_VIDEO_MAX_VIDEO_BYTES),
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
        outputPath,
      ],
    })
  );
  const size = (await stat(outputPath)).size;
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > PROCESS_VIDEO_MAX_VIDEO_BYTES
  )
    throw new Error(
      "The extracted clip exceeds the supported media file size."
    );
  const actual = await probeVideoSource({ path: outputPath }, signal);
  if (
    !actual.hasVideo ||
    Math.abs(actual.durationSec - (endSec - startSec)) > 0.1
  )
    throw new Error("The clip duration does not match the selected range.");
  return { durationSec: actual.durationSec };
};
