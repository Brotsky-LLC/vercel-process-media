import { stat } from "node:fs/promises";
import {
  PROCESS_VIDEO_AUDIO_CHUNK_SECONDS,
  PROCESS_VIDEO_MAX_AUDIO_CHUNK_BYTES,
} from "../videoContract";
import { probeVideoSource, REMOTE_INPUT_FLAGS } from "./probeVideoFile";
import { runVideoTool } from "./runVideoTool";
import { withRemoteVideoInput } from "./withRemoteVideoInput";

/**
 * Extracts a bounded mono 16 kHz PCM WAV chunk from a storage link and checks
 * its real byte count and duration.
 */
export const extractAudioChunk = async ({
  inputUrl,
  outputPath,
  startSec,
  durationSec,
  signal,
}: {
  inputUrl: string;
  outputPath: string;
  startSec: number;
  durationSec: number;
  signal: AbortSignal;
}) => {
  if (
    !outputPath.startsWith("/") ||
    !outputPath.endsWith(".wav") ||
    !Number.isFinite(startSec) ||
    startSec < 0 ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    durationSec > PROCESS_VIDEO_AUDIO_CHUNK_SECONDS
  )
    throw new Error("The video audio chunk range is invalid.");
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
        String(durationSec),
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-dn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        "-f",
        "wav",
        outputPath,
      ],
    })
  );
  const bytes = (await stat(outputPath)).size;
  if (bytes < 44 || bytes > PROCESS_VIDEO_MAX_AUDIO_CHUNK_BYTES)
    throw new Error(
      "The extracted audio exceeds the transcription upload limit."
    );
  const actual = await probeVideoSource({ path: outputPath }, signal);
  if (!actual.hasAudio || Math.abs(actual.durationSec - durationSec) > 0.1)
    throw new Error(
      "The extracted audio duration does not match the requested chunk."
    );
  return { durationSec: actual.durationSec };
};
