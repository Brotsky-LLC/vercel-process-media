import { z } from "zod";
import {
  PROCESS_VIDEO_AUDIO_CHUNK_SECONDS,
  PROCESS_VIDEO_MAX_CLIP_SECONDS,
  PROCESS_VIDEO_MAX_NARRATION_PARTS,
  type ProcessVideoV1Request,
} from "../videoContract";

export type ParsedProcessVideoV1Request =
  | { ok: true; value: ProcessVideoV1Request }
  | { ok: false; error: string };

const url = z
  .string()
  .max(8192)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }, "must be a URL without credentials");
const seconds = z
  .number()
  .finite()
  .min(0)
  .max(60 * 60 * 1000);
const correlationId = z.string().regex(/^[\w.:-]{1,128}$/);
const common = {
  requestId: correlationId.optional(),
  orgId: correlationId.optional(),
};

const narrationPart = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("speech"),
      speaker: z.enum(["HOST", "COHOST"]),
      text: z.string().min(1).max(16000),
      turnIndex: z.number().int().min(0).max(1000),
      inputUrl: url,
    })
    .strict(),
  z
    .object({
      kind: z.literal("silence"),
      durationMs: z.number().finite().positive().max(10_000),
    })
    .strict(),
  z.object({ kind: z.literal("cue") }).strict(),
]);

const requestSchema = z.discriminatedUnion("operation", [
  z.object({ ...common, operation: z.literal("check-runtime") }).strict(),
  z
    .object({ ...common, operation: z.literal("probe"), inputUrl: url })
    .strict(),
  z
    .object({
      ...common,
      operation: z.literal("cut-clip"),
      inputUrl: url,
      outputUrl: url,
      startSec: seconds,
      endSec: seconds,
      sourceDurationSec: seconds,
    })
    .strict()
    .refine(
      (value) =>
        value.endSec > value.startSec &&
        value.endSec - value.startSec <= PROCESS_VIDEO_MAX_CLIP_SECONDS &&
        value.endSec <= value.sourceDurationSec,
      "Select a valid video range of at most five minutes"
    ),
  z
    .object({
      ...common,
      operation: z.literal("extract-audio-chunk"),
      inputUrl: url,
      outputUrl: url,
      startSec: seconds,
      durationSec: z
        .number()
        .finite()
        .positive()
        .max(PROCESS_VIDEO_AUDIO_CHUNK_SECONDS),
    })
    .strict(),
  z
    .object({
      ...common,
      operation: z.literal("prepare-generated-video"),
      inputUrl: url,
      outputUrl: url,
      durationSec: z.number().int().min(1).max(30),
    })
    .strict(),
  z
    .object({
      ...common,
      operation: z.literal("probe-scorm-media"),
      kind: z.enum(["video", "audio", "image"]),
      inputUrl: url,
    })
    .strict(),
  z
    .object({
      ...common,
      operation: z.literal("optimize-scorm-media"),
      preset: z.enum([
        "video-phone",
        "video-standard",
        "video-desktop",
        "audio-speech",
        "image-png",
        "image-jpeg",
      ]),
      inputUrl: url,
      outputUrl: url,
    })
    .strict(),
  z
    .object({
      ...common,
      operation: z.literal("join-narration"),
      parts: z
        .array(narrationPart)
        .min(1)
        .max(PROCESS_VIDEO_MAX_NARRATION_PARTS),
      outputUrl: url,
    })
    .strict(),
]);

/**
 * Validates a `/v1/process-video` request body. Unknown fields are refused so
 * a caller typo fails loudly instead of being ignored. Whether a link points at
 * allowed storage is checked separately (`assertStorageUrl`).
 */
export const parseProcessVideoV1Request = (
  body: unknown
): ParsedProcessVideoV1Request => {
  const parsed = requestSchema.safeParse(body);
  if (parsed.success)
    return { ok: true, value: parsed.data as ProcessVideoV1Request };
  const issue = parsed.error.issues[0];
  const path = issue?.path.join(".");
  return {
    ok: false,
    error:
      `${path ? `${path}: ` : ""}${issue?.message ?? "Invalid request"}`.slice(
        0,
        300
      ),
  };
};
