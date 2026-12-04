import { z } from "zod";
import {
  PHOTO_STAMP_MAX_LINE_LENGTH,
  PHOTO_STAMP_MAX_LINES,
  PROCESS_IMAGE_MAX_PIXELS,
  PROCESS_IMAGE_REMOTE_INPUT_MAX_BYTES,
  type ProcessImageV1Operation,
  STAMP_MAP_ENCODED_MAX_BYTES,
} from "./contract";
import { isCanonicalBase64 } from "./isCanonicalBase64";

// Char walk, not one regex: a quantified base64 pattern throws RangeError on
// a multi-megabyte photo.
const base64Bytes = z
  .string()
  .min(4)
  .refine(isCanonicalBase64, "Invalid base64");
const bytes = base64Bytes.max(PROCESS_IMAGE_REMOTE_INPUT_MAX_BYTES);

/**
 * The operations `/v1/process-image` accepts, field for field with
 * `ProcessImageV1Operation` in `contract.ts`.
 */
export const operationSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("scan-evidence-hash"), bytes }).strict(),
  z.object({ operation: z.literal("vision-image"), bytes }).strict(),
  z
    .object({
      operation: z.literal("vision-cap"),
      images: z.array(bytes).min(1).max(3),
    })
    .strict(),
  z.object({ operation: z.literal("email-logo"), bytes }).strict(),
  z
    .object({
      operation: z.literal("thumbnail"),
      bytes,
      preset: z.enum(["email-announcement", "marketplace-product"]).optional(),
    })
    .strict(),
  z.object({ operation: z.literal("image-metadata"), bytes }).strict(),
  z
    .object({
      operation: z.literal("png"),
      bytes,
      maxPixels: z.number().int().positive().max(PROCESS_IMAGE_MAX_PIXELS),
    })
    .strict(),
  z
    .object({
      operation: z.literal("reencode"),
      bytes,
      kind: z.enum(["PNG", "JPEG"]),
    })
    .strict(),
  // Lines are plain printable ASCII: the glyph table has nothing else.
  z
    .object({
      operation: z.literal("stamp-photo"),
      bytes,
      lines: z
        .array(
          z
            .string()
            .min(1)
            .max(PHOTO_STAMP_MAX_LINE_LENGTH)
            .regex(/^[\x20-\x7e]+$/)
        )
        .min(1)
        .max(PHOTO_STAMP_MAX_LINES),
      map: base64Bytes.max(STAMP_MAP_ENCODED_MAX_BYTES).optional(),
    })
    .strict(),
]) satisfies z.ZodType<ProcessImageV1Operation>;

export type ParsedOperation =
  | { ok: true; value: ProcessImageV1Operation }
  | { ok: false; error: string };

/** Validates one operation; the error names the first bad field only. */
export const parseOperation = (value: unknown): ParsedOperation => {
  const parsed = operationSchema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const path = issue?.path.length ? issue.path.join(".") : "input";
  return { ok: false, error: `${path}: ${issue?.message ?? "invalid"}` };
};
