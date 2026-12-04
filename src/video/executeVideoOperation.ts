import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROCESS_VIDEO_MAX_VIDEO_BYTES,
  PROCESS_VIDEO_OUTPUT_CONTENT_TYPE,
  type ProcessVideoV1Request,
  type ProcessVideoV1Result,
  SCORM_MEDIA_CACHE_CONTROL,
  SCORM_MEDIA_PRESET_CONTENT_TYPE,
} from "../videoContract";
import { assertStorageUrl } from "./assertStorageUrl";
import { cutClip } from "./cutClip";
import { extractAudioChunk } from "./extractAudioChunk";
import { checkNarrationRuntime, joinNarration } from "./joinNarration";
import { prepareGeneratedVideo } from "./prepareGeneratedVideo";
import { probeVideoSource } from "./probeVideoFile";
import { downloadToFile, uploadFile } from "./remoteFiles";
import { optimizeScormMedia } from "./scorm/optimizeScormMedia";

export interface VideoOperationDeps {
  fetchFn?: typeof fetch;
  env?: Record<string, string | undefined>;
}

/**
 * Runs one fixed video operation. Every link is checked to be a
 * presigned S3 link before anything is fetched or uploaded, all work happens in
 * a private temporary folder that is removed on every outcome, and the result
 * file is uploaded to the caller's `outputUrl` only after it has been verified.
 */
export const executeVideoOperation = async (
  request: ProcessVideoV1Request,
  signal: AbortSignal,
  deps: VideoOperationDeps = {}
): Promise<ProcessVideoV1Result> => {
  const env = deps.env ?? process.env;
  const link = (value: string, label: string) =>
    assertStorageUrl(value, label, env).href;
  if (request.operation === "check-runtime") {
    await checkNarrationRuntime(signal);
    return { operation: "check-runtime", ffmpeg: true, mp3Encoder: true };
  }
  if (request.operation === "probe") {
    const probe = await probeVideoSource(
      { url: link(request.inputUrl, "inputUrl") },
      signal
    );
    return { operation: "probe", ...probe };
  }
  const directory = await mkdtemp(join(tmpdir(), "process-video-"));
  try {
    if (request.operation === "probe-scorm-media") {
      const { source } = await optimizeScormMedia({
        kind: request.kind,
        inputUrl: link(request.inputUrl, "inputUrl"),
        directory,
        signal,
        fetchFn: deps.fetchFn,
      });
      return { operation: "probe-scorm-media", ...source };
    }
    const outputUrl = link(request.outputUrl, "outputUrl");
    switch (request.operation) {
      case "optimize-scorm-media": {
        const optimized = await optimizeScormMedia({
          preset: request.preset,
          inputUrl: link(request.inputUrl, "inputUrl"),
          directory,
          signal,
          fetchFn: deps.fetchFn,
        });
        if (!optimized.outputPath || !optimized.output)
          throw new Error("The optimized file was not produced.");
        const upload = await uploadFile(
          outputUrl,
          optimized.outputPath,
          SCORM_MEDIA_PRESET_CONTENT_TYPE[request.preset],
          signal,
          deps.fetchFn,
          SCORM_MEDIA_CACHE_CONTROL
        );
        return {
          operation: "optimize-scorm-media",
          preset: request.preset,
          source: optimized.source,
          output: optimized.output,
          ...upload,
        };
      }
      case "cut-clip": {
        const outputPath = join(directory, "clip.mp4");
        const { durationSec } = await cutClip({
          inputUrl: link(request.inputUrl, "inputUrl"),
          outputPath,
          startSec: request.startSec,
          endSec: request.endSec,
          sourceDurationSec: request.sourceDurationSec,
          signal,
        });
        const upload = await uploadFile(
          outputUrl,
          outputPath,
          PROCESS_VIDEO_OUTPUT_CONTENT_TYPE["cut-clip"],
          signal,
          deps.fetchFn
        );
        return { operation: "cut-clip", durationSec, ...upload };
      }
      case "extract-audio-chunk": {
        const outputPath = join(directory, "audio.wav");
        const { durationSec } = await extractAudioChunk({
          inputUrl: link(request.inputUrl, "inputUrl"),
          outputPath,
          startSec: request.startSec,
          durationSec: request.durationSec,
          signal,
        });
        const upload = await uploadFile(
          outputUrl,
          outputPath,
          PROCESS_VIDEO_OUTPUT_CONTENT_TYPE["extract-audio-chunk"],
          signal,
          deps.fetchFn
        );
        return { operation: "extract-audio-chunk", durationSec, ...upload };
      }
      case "prepare-generated-video": {
        await downloadToFile(
          link(request.inputUrl, "inputUrl"),
          join(directory, "provider.mp4"),
          PROCESS_VIDEO_MAX_VIDEO_BYTES,
          signal,
          deps.fetchFn
        );
        const clip = await prepareGeneratedVideo({
          directory,
          durationSec: request.durationSec,
          signal,
        });
        const upload = await uploadFile(
          outputUrl,
          clip.outputPath,
          PROCESS_VIDEO_OUTPUT_CONTENT_TYPE["prepare-generated-video"],
          signal,
          deps.fetchFn
        );
        return {
          operation: "prepare-generated-video",
          durationSec: clip.durationSec,
          width: clip.width,
          height: clip.height,
          ...upload,
        };
      }
      case "join-narration": {
        const outputPath = join(directory, "narration.mp3");
        const parts = request.parts.map((part, index) =>
          part.kind === "speech"
            ? {
                ...part,
                inputUrl: link(part.inputUrl, `parts.${index}.inputUrl`),
              }
            : part
        );
        const joined = await joinNarration({
          parts,
          outputPath,
          signal,
          fetchFn: deps.fetchFn,
        });
        const upload = await uploadFile(
          outputUrl,
          outputPath,
          PROCESS_VIDEO_OUTPUT_CONTENT_TYPE["join-narration"],
          signal,
          deps.fetchFn
        );
        return { operation: "join-narration", ...joined, ...upload };
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
