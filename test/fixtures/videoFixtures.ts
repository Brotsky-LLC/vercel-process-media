import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveVideoBinary } from "../../src/video/resolveVideoBinary";

/** A real synthetic MP4 or audio file made with the pinned ffmpeg, as bytes. */
export const makeMedia = async (
  kind: "mp4" | "mp3" | "silent-mp4",
  seconds: number
): Promise<Uint8Array> => {
  const directory = await mkdtemp(join(tmpdir(), "process-video-fixture-"));
  try {
    const target = join(directory, kind === "mp3" ? "a.mp3" : "v.mp4");
    const video = ["-f", "lavfi", "-i", "color=c=blue:s=160x120:r=24"];
    const audio = ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000"];
    const args =
      kind === "mp3"
        ? [...audio, "-t", String(seconds), "-c:a", "libmp3lame", target]
        : kind === "silent-mp4"
          ? [
              ...video,
              "-t",
              String(seconds),
              "-c:v",
              "libx264",
              "-pix_fmt",
              "yuv420p",
              target,
            ]
          : [
              ...video,
              ...audio,
              "-t",
              String(seconds),
              "-c:v",
              "libx264",
              "-pix_fmt",
              "yuv420p",
              "-c:a",
              "aac",
              target,
            ];
    execFileSync(resolveVideoBinary("ffmpeg"), [
      "-nostdin",
      "-v",
      "error",
      "-y",
      ...args,
    ]);
    return new Uint8Array(await readFile(target));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
