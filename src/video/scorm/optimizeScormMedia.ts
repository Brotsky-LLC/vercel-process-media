import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  PROCESS_VIDEO_MAX_VIDEO_BYTES,
  SCORM_MEDIA_MAX_AUDIO_BYTES,
  SCORM_MEDIA_MAX_IMAGE_BYTES,
  SCORM_MEDIA_MAX_VIDEO_SECONDS,
  type ScormMediaKind,
  type ScormMediaPreset,
  type ScormMediaStats,
} from "../../videoContract";
import { REMOTE_INPUT_FLAGS } from "../probeVideoFile";
import { downloadToFile } from "../remoteFiles";
import { runVideoTool } from "../runVideoTool";
import { withRemoteVideoInput } from "../withRemoteVideoInput";
import { buildScormMediaEncodeArgs } from "./buildScormMediaEncodeArgs";
import {
  probeScormMediaFile,
  type ScormMediaProbe,
} from "./probeScormMediaFile";

const KIND_OF_PRESET: Record<ScormMediaPreset, ScormMediaKind> = {
  "video-phone": "video",
  "video-standard": "video",
  "video-desktop": "video",
  "audio-speech": "audio",
  "image-png": "image",
  "image-jpeg": "image",
};

const OUTPUT_NAME: Record<
  ScormMediaKind,
  (preset: ScormMediaPreset) => string
> = {
  video: () => "out.mp4",
  audio: () => "out.mp3",
  image: (preset) => (preset === "image-png" ? "out.png" : "out.jpg"),
};

const publicStats = ({
  audioSampleRate: _rate,
  audioBitrateKbps: _audio,
  ...stats
}: ScormMediaProbe): ScormMediaStats => stats;

/** Download audio or an image, which are small, so ffmpeg reads a local file. */
const stageLocalInput = async (
  kind: ScormMediaKind,
  inputUrl: string,
  directory: string,
  signal: AbortSignal,
  fetchFn?: typeof fetch
): Promise<string> => {
  const path = join(directory, kind === "audio" ? "in.audio" : "in.image");
  await downloadToFile(
    inputUrl,
    path,
    kind === "audio"
      ? SCORM_MEDIA_MAX_AUDIO_BYTES
      : SCORM_MEDIA_MAX_IMAGE_BYTES,
    signal,
    fetchFn
  );
  return path;
};

/**
 * Measures one SCORM media file, or makes one smaller copy of it with a fixed
 * preset. `directory` is the operation's private temporary folder.
 * The copy is checked before it is returned: same kind, a real picture or
 * sound, the same length within half a second, and never bigger in pixels.
 * Videos longer than `SCORM_MEDIA_MAX_VIDEO_SECONDS` are refused, because
 * encoding them would not finish inside one function call.
 */
export const optimizeScormMedia = async ({
  kind,
  preset,
  inputUrl,
  directory,
  signal,
  fetchFn,
}: {
  kind?: ScormMediaKind;
  preset?: ScormMediaPreset;
  inputUrl: string;
  directory: string;
  signal: AbortSignal;
  fetchFn?: typeof fetch;
}): Promise<{
  source: ScormMediaStats;
  output: ScormMediaStats | null;
  outputPath: string | null;
}> => {
  const mediaKind = preset ? KIND_OF_PRESET[preset] : kind;
  if (!mediaKind) throw new Error("Choose a media kind or preset.");
  const localInput =
    mediaKind === "video"
      ? null
      : await stageLocalInput(mediaKind, inputUrl, directory, signal, fetchFn);
  const sourceProbe = await probeScormMediaFile(
    mediaKind,
    localInput ? { path: localInput } : { url: inputUrl },
    signal
  );
  if (!preset)
    return { source: publicStats(sourceProbe), output: null, outputPath: null };
  if (
    mediaKind === "video" &&
    (sourceProbe.durationSec ?? 0) > SCORM_MEDIA_MAX_VIDEO_SECONDS
  )
    throw new Error(
      "This video is too long for the media service; it needs the long-running worker."
    );
  const outputPath = join(directory, OUTPUT_NAME[mediaKind](preset));
  const encode = (input: string) =>
    runVideoTool({
      tool: "ffmpeg",
      signal,
      timeoutMs: 230_000,
      args: [
        "-nostdin",
        "-v",
        "error",
        "-y",
        ...(localInput
          ? ["-protocol_whitelist", "file,pipe"]
          : REMOTE_INPUT_FLAGS),
        "-i",
        input,
        ...buildScormMediaEncodeArgs(preset, sourceProbe),
        "-fs",
        String(PROCESS_VIDEO_MAX_VIDEO_BYTES),
        outputPath,
      ],
    });
  if (localInput) await encode(localInput);
  else await withRemoteVideoInput(inputUrl, signal, encode);
  const outputProbe = await probeScormMediaFile(
    mediaKind,
    { path: outputPath },
    signal
  ).catch(() => {
    throw new Error("The optimized file could not be read back.");
  });
  const sameLength =
    mediaKind === "image" ||
    Math.abs((outputProbe.durationSec ?? 0) - (sourceProbe.durationSec ?? 0)) <=
      0.5;
  const notUpscaled =
    mediaKind === "audio" ||
    ((outputProbe.width ?? 0) <= (sourceProbe.width ?? 0) &&
      (outputProbe.height ?? 0) <= (sourceProbe.height ?? 0));
  const size = (await stat(outputPath)).size;
  if (
    !sameLength ||
    !notUpscaled ||
    size <= 0 ||
    size >= PROCESS_VIDEO_MAX_VIDEO_BYTES
  )
    throw new Error("The optimized file did not verify against its source.");
  return {
    source: publicStats(sourceProbe),
    output: publicStats(outputProbe),
    outputPath,
  };
};
