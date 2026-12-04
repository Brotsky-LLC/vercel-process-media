/**
 * The `/v1/process-video` contract. Callers can copy or import this file so
 * both sides compile against the same shapes. A breaking change becomes `/v2`,
 * served alongside `/v1` until callers have moved.
 *
 * The operations are a fixed list of ffmpeg jobs. None accepts a command line, file path, bucket or key. Every
 * media file travels through a presigned S3 link the caller made: a GET link
 * to read it and a PUT link for the result. The service holds no AWS keys.
 *
 * Keep this file free of imports: it is read from both projects.
 */

export const PROCESS_VIDEO_V1_PATH = "/v1/process-video";

/** Vercel caps a function request and response body at 4.5 MB. */
export const PROCESS_VIDEO_BODY_MAX_BYTES = 4.5 * 1024 * 1024;

/** The request budget, under the function's 300 s limit. */
export const PROCESS_VIDEO_DEADLINE_MS = 285_000;

/** Longest clip the cut operation produces (five minutes). */
export const PROCESS_VIDEO_MAX_CLIP_SECONDS = 300;
/** Longest audio chunk the extract operation produces (ten minutes). */
export const PROCESS_VIDEO_AUDIO_CHUNK_SECONDS = 600;
/** Largest extracted audio chunk, the transcription upload limit. */
export const PROCESS_VIDEO_MAX_AUDIO_CHUNK_BYTES = 25_000_000;
/** Largest produced or provider video file. */
export const PROCESS_VIDEO_MAX_VIDEO_BYTES = 100_000_000;
/** Most narration parts one join accepts. */
export const PROCESS_VIDEO_MAX_NARRATION_PARTS = 180;
/** Largest single narration clip. */
export const PROCESS_VIDEO_MAX_NARRATION_CLIP_BYTES = 30 * 1024 * 1024;
/** Largest combined narration source audio. */
export const PROCESS_VIDEO_MAX_NARRATION_TOTAL_BYTES = 100 * 1024 * 1024;

export type ProcessVideoV1NarrationPart =
  | {
      kind: "speech";
      speaker: "HOST" | "COHOST";
      text: string;
      turnIndex: number;
      /** A presigned HTTPS GET link to the clip's audio. */
      inputUrl: string;
    }
  | { kind: "silence"; durationMs: number }
  | { kind: "cue" };

export type ProcessVideoV1Request = {
  /** Log correlation only. The service never looks either one up. */
  requestId?: string;
  orgId?: string;
} & (
  | { operation: "check-runtime" }
  | {
      /** Read the real duration and streams of a stored video. */
      operation: "probe";
      inputUrl: string;
    }
  | {
      /** Cut one MP4 clip of at most five minutes. */
      operation: "cut-clip";
      inputUrl: string;
      /** A presigned PUT link whose signed content type is `video/mp4`. */
      outputUrl: string;
      startSec: number;
      endSec: number;
      sourceDurationSec: number;
    }
  | {
      /** Extract one mono 16 kHz WAV chunk of at most ten minutes. */
      operation: "extract-audio-chunk";
      inputUrl: string;
      /** A presigned PUT link whose signed content type is `audio/wav`. */
      outputUrl: string;
      startSec: number;
      durationSec: number;
    }
  | {
      /** Trim and re-encode a provider video to the authored duration. */
      operation: "prepare-generated-video";
      inputUrl: string;
      /** A presigned PUT link whose signed content type is `video/mp4`. */
      outputUrl: string;
      durationSec: number;
    }
  | {
      /** Join narration clips and pauses into one measured MP3. */
      operation: "join-narration";
      parts: ProcessVideoV1NarrationPart[];
      /** A presigned PUT link whose signed content type is `audio/mpeg`. */
      outputUrl: string;
    }
  | {
      /**
       * Measure one SCORM package media file: length, pixel size
       * and bitrate. Reads only; nothing is uploaded.
       */
      operation: "probe-scorm-media";
      kind: ScormMediaKind;
      inputUrl: string;
    }
  | {
      /**
       * Make one smaller copy of a SCORM package media file in the same
       * format: an MP4 stays an H.264/AAC MP4, an MP3 stays an MP3,
       * a PNG stays a PNG and a JPEG stays a JPEG. Never upscales and never
       * raises a bitrate. The output link must be signed for
       * `SCORM_MEDIA_PRESET_CONTENT_TYPE[preset]`.
       */
      operation: "optimize-scorm-media";
      preset: ScormMediaPreset;
      inputUrl: string;
      outputUrl: string;
    }
);

/** What kind of SCORM media file a probe reads. */
export type ScormMediaKind = "video" | "audio" | "image";

/**
 * The fixed SCORM media presets. Video has three versions so a
 * phone, a laptop and a large screen each get one that looks right; the course
 * stage is 1024 x 627, so nothing above 1080p is made.
 */
export type ScormMediaPreset =
  | "video-phone"
  | "video-standard"
  | "video-desktop"
  | "audio-speech"
  | "image-png"
  | "image-jpeg";

/** The content type each SCORM media preset's output link is signed for. */
export const SCORM_MEDIA_PRESET_CONTENT_TYPE = {
  "video-phone": "video/mp4",
  "video-standard": "video/mp4",
  "video-desktop": "video/mp4",
  "audio-speech": "audio/mpeg",
  "image-png": "image/png",
  "image-jpeg": "image/jpeg",
} as const satisfies Record<ScormMediaPreset, string>;

/**
 * The `Cache-Control` every SCORM media upload carries, so a browser keeps a
 * version across modules and launches. The output link must be signed for it.
 * Versions are stored under their content fingerprint, so they never change.
 */
export const SCORM_MEDIA_CACHE_CONTROL = "private, max-age=31536000, immutable";

/** Longest video one optimize call accepts; longer needs a long-running worker. */
export const SCORM_MEDIA_MAX_VIDEO_SECONDS = 180;
/** Largest audio file one optimize call downloads. */
export const SCORM_MEDIA_MAX_AUDIO_BYTES = 60 * 1024 * 1024;
/** Largest image file one optimize call downloads. */
export const SCORM_MEDIA_MAX_IMAGE_BYTES = 30 * 1024 * 1024;

/** What a SCORM media probe or optimize measured about one file. */
export interface ScormMediaStats {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  /** Overall bitrate in kilobits per second, for video and audio. */
  bitrateKbps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  audioChannels: number | null;
}

export type ProcessVideoV1OperationName = ProcessVideoV1Request["operation"];

/** The content type each output link must be signed for. */
export const PROCESS_VIDEO_OUTPUT_CONTENT_TYPE = {
  "cut-clip": "video/mp4",
  "extract-audio-chunk": "audio/wav",
  "prepare-generated-video": "video/mp4",
  "join-narration": "audio/mpeg",
} as const;

/** What the service reports about the file it uploaded to `outputUrl`. */
export interface ProcessVideoV1Upload {
  /** Byte length of the uploaded file. */
  size: number;
  /** Lower-case hex SHA-256 of the uploaded bytes. */
  sha256: string;
  /** The `x-amz-version-id` S3 answered with, when the bucket is versioned. */
  versionId: string | null;
}

export interface ProcessVideoV1NarrationCue {
  speaker: "HOST" | "COHOST";
  text: string;
  startMs: number;
  endMs: number;
}

export type ProcessVideoV1Result =
  | { operation: "check-runtime"; ffmpeg: true; mp3Encoder: true }
  | {
      operation: "probe";
      durationSec: number;
      hasAudio: boolean;
      hasVideo: boolean;
    }
  | ({ operation: "cut-clip"; durationSec: number } & ProcessVideoV1Upload)
  | ({
      operation: "extract-audio-chunk";
      durationSec: number;
    } & ProcessVideoV1Upload)
  | ({
      operation: "prepare-generated-video";
      durationSec: number;
      width: number;
      height: number;
    } & ProcessVideoV1Upload)
  | ({ operation: "probe-scorm-media" } & ScormMediaStats)
  | ({
      operation: "optimize-scorm-media";
      preset: ScormMediaPreset;
      source: ScormMediaStats;
      output: ScormMediaStats;
    } & ProcessVideoV1Upload)
  | ({
      operation: "join-narration";
      durationMs: number;
      cues: ProcessVideoV1NarrationCue[];
      /** Measured time of each `cue` part, in script order. */
      cueTimesMs: number[];
    } & ProcessVideoV1Upload);

export interface ProcessVideoV1Response {
  result: ProcessVideoV1Result;
}

export type ProcessVideoV1ErrorCode =
  | "METHOD_NOT_ALLOWED"
  | "NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_REQUEST"
  | "INPUT_FETCH_FAILED"
  | "PROCESSING_TIMEOUT"
  | "PROCESSING_FAILED"
  | "UPLOAD_FAILED";

export interface ProcessVideoV1ErrorResponse {
  error: string;
  code: ProcessVideoV1ErrorCode;
}
