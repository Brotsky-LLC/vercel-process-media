import type { ScormMediaPreset } from "../../videoContract";
import type { ScormMediaProbe } from "./probeScormMediaFile";

interface VideoTarget {
  boxWidth: number;
  boxHeight: number;
  maxrateKbps: number;
  crf: number;
  audioKbps: number;
}

/** Phone, standard and desktop video versions. */
const VIDEO_TARGETS: Record<
  "video-phone" | "video-standard" | "video-desktop",
  VideoTarget
> = {
  "video-phone": {
    boxWidth: 960,
    boxHeight: 540,
    maxrateKbps: 900,
    crf: 27,
    audioKbps: 64,
  },
  "video-standard": {
    boxWidth: 1280,
    boxHeight: 720,
    maxrateKbps: 1800,
    crf: 24,
    audioKbps: 96,
  },
  "video-desktop": {
    boxWidth: 1920,
    boxHeight: 1080,
    maxrateKbps: 4500,
    crf: 22,
    audioKbps: 128,
  },
};

/** Speech MP3: mono at 64 kbps, never above the source. */
const SPEECH_KBPS = 64;
/** Twice the 1024 x 627 course stage, so images stay sharp on a retina screen. */
const IMAGE_BOX = { width: 2048, height: 1254 };

const box = (width: number, height: number) =>
  `scale=w='min(${width},iw)':h='min(${height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`;

const capKbps = (target: number, source: number | null): number =>
  source && source > 0 ? Math.max(16, Math.min(target, source)) : target;

/**
 * The ffmpeg output arguments for one SCORM media preset. Every
 * preset keeps the source's format, shrinks only to fit its box (never
 * upscales), and caps bitrate at the lower of the target and the source, so a
 * version is never heavier than the file it came from. Video gets H.264 and
 * AAC with the index at the front (fast start), so it plays while it loads.
 */
export const buildScormMediaEncodeArgs = (
  preset: ScormMediaPreset,
  source: ScormMediaProbe
): string[] => {
  if (preset === "audio-speech") {
    const sampleRate = Math.min(source.audioSampleRate ?? 44_100, 44_100);
    return [
      "-map",
      "0:a:0",
      "-vn",
      "-sn",
      "-dn",
      "-map_metadata",
      "-1",
      "-c:a",
      "libmp3lame",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-b:a",
      `${capKbps(SPEECH_KBPS, source.audioBitrateKbps ?? source.bitrateKbps)}k`,
      "-f",
      "mp3",
    ];
  }
  if (preset === "image-png" || preset === "image-jpeg") {
    return [
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-update",
      "1",
      "-vf",
      box(IMAGE_BOX.width, IMAGE_BOX.height),
      ...(preset === "image-png"
        ? ["-c:v", "png", "-compression_level", "9", "-pred", "mixed"]
        : ["-c:v", "mjpeg", "-q:v", "4", "-pix_fmt", "yuvj420p"]),
      "-f",
      "image2",
    ];
  }
  const target = VIDEO_TARGETS[preset];
  const maxrate = capKbps(target.maxrateKbps, source.bitrateKbps);
  const audio = source.audioCodec
    ? [
        "-c:a",
        "aac",
        "-b:a",
        `${capKbps(target.audioKbps, source.audioBitrateKbps)}k`,
        "-ac",
        String(Math.min(source.audioChannels ?? 2, 2)),
      ]
    : [];
  return [
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-sn",
    "-dn",
    "-vf",
    box(target.boxWidth, target.boxHeight),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    String(target.crf),
    "-maxrate",
    `${maxrate}k`,
    "-bufsize",
    `${maxrate * 2}k`,
    ...audio,
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
  ];
};
