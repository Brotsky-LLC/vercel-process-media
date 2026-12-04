import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeVideoOperation } from "../src/video/executeVideoOperation";
import { resolveVideoBinary } from "../src/video/resolveVideoBinary";
import { startFakeStorage } from "./fixtures/fakeStorage";

const storage = startFakeStorage();
const run = (request: Parameters<typeof executeVideoOperation>[0]) =>
  executeVideoOperation(request, new AbortController().signal, {
    env: storage.env,
    fetchFn: storage.fetchFn,
  });

/** A real synthetic file made with the pinned ffmpeg. */
const make = async (name: string, args: string[]): Promise<Uint8Array> => {
  const directory = await mkdtemp(join(tmpdir(), "scorm-media-fixture-"));
  try {
    const target = join(directory, name);
    execFileSync(resolveVideoBinary("ffmpeg"), [
      "-nostdin",
      "-v",
      "error",
      "-y",
      ...args,
      target,
    ]);
    return new Uint8Array(await readFile(target));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/**
 * The heavy clip's length. One second is enough to prove each version keeps
 * the length (to within 0.1 s, a tighter share than the old ±0.5 s on three
 * seconds), and each 1080p encode is a third of the work.
 */
const HEAVY_SECONDS = 1;

beforeAll(async () => {
  // 1920x1080 noise at a high bitrate: what a heavy course clip looks like.
  storage.put(
    "heavy.mp4",
    await make("v.mp4", [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=1920x1080:r=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      String(HEAVY_SECONDS),
      "-c:v",
      "libx264",
      "-b:v",
      "12M",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ac",
      "2",
    ]),
    "video/mp4"
  );
  storage.put(
    "small.mp4",
    await make("s.mp4", [
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x180:r=24",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
    ]),
    "video/mp4"
  );
  storage.put(
    "voice.mp3",
    await make("a.mp3", [
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=300:sample_rate=48000",
      "-ac",
      "2",
      "-t",
      "3",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "192k",
    ]),
    "audio/mpeg"
  );
  storage.put(
    "slide.png",
    await make("i.png", [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=3000x1800",
      "-frames:v",
      "1",
    ]),
    "image/png"
  );
});
afterAll(() => storage.stop());

describe("SCORM media in the media service", () => {
  test("probe-scorm-media measures a video's length, pixels and bitrate", async () => {
    const result = await run({
      operation: "probe-scorm-media",
      kind: "video",
      inputUrl: storage.url("heavy.mp4"),
    });
    expect(result).toMatchObject({
      operation: "probe-scorm-media",
      width: 1920,
      height: 1080,
      videoCodec: "h264",
      audioCodec: "aac",
      audioChannels: 2,
    });
    const probe = result as { durationSec: number; bitrateKbps: number };
    expect(Math.abs(probe.durationSec - HEAVY_SECONDS)).toBeLessThan(0.1);
    expect(probe.bitrateKbps).toBeGreaterThan(4000);
  });

  test("each video version fits its box, keeps the length and is smaller", async () => {
    const source = storage.must("heavy.mp4").body.byteLength;
    const heights: Record<string, number> = {
      "video-phone": 540,
      "video-standard": 720,
      "video-desktop": 1080,
    };
    for (const preset of [
      "video-phone",
      "video-standard",
      "video-desktop",
    ] as const) {
      const key = `out/${preset}.mp4`;
      const result = await run({
        operation: "optimize-scorm-media",
        preset,
        inputUrl: storage.url("heavy.mp4"),
        outputUrl: storage.url(key),
      });
      const stored = storage.must(key);
      expect(stored.contentType).toBe("video/mp4");
      expect(result).toMatchObject({
        operation: "optimize-scorm-media",
        preset,
        size: stored.body.byteLength,
        output: { height: heights[preset], videoCodec: "h264" },
      });
      const output = (result as { output: { durationSec: number } }).output;
      expect(Math.abs(output.durationSec - HEAVY_SECONDS)).toBeLessThan(0.1);
      expect(stored.body.byteLength).toBeLessThan(source);
      // Fast start: the index (moov) comes before the media (mdat).
      const text = Buffer.from(stored.body).toString("latin1");
      expect(text.indexOf("moov")).toBeLessThan(text.indexOf("mdat"));
    }
  });

  test("a video is never upscaled", async () => {
    const result = await run({
      operation: "optimize-scorm-media",
      preset: "video-desktop",
      inputUrl: storage.url("small.mp4"),
      outputUrl: storage.url("out/small.mp4"),
    });
    expect(result).toMatchObject({ output: { width: 320, height: 180 } });
  });

  test("speech audio becomes a mono MP3 at no more than 64 kbps", async () => {
    const result = await run({
      operation: "optimize-scorm-media",
      preset: "audio-speech",
      inputUrl: storage.url("voice.mp3"),
      outputUrl: storage.url("out/voice.mp3"),
    });
    expect(storage.must("out/voice.mp3").contentType).toBe("audio/mpeg");
    expect(result).toMatchObject({
      output: { audioCodec: "mp3", audioChannels: 1 },
    });
    expect(
      (result as { output: { bitrateKbps: number } }).output.bitrateKbps
    ).toBeLessThanOrEqual(70);
    expect(storage.must("out/voice.mp3").body.byteLength).toBeLessThan(
      storage.must("voice.mp3").body.byteLength
    );
  });

  test("an image stays a PNG and shrinks only to twice the course stage", async () => {
    const result = await run({
      operation: "optimize-scorm-media",
      preset: "image-png",
      inputUrl: storage.url("slide.png"),
      outputUrl: storage.url("out/slide.png"),
    });
    const stored = storage.must("out/slide.png");
    expect(stored.contentType).toBe("image/png");
    expect(Buffer.from(stored.body.subarray(1, 4)).toString()).toBe("PNG");
    expect(result).toMatchObject({
      source: { width: 3000, height: 1800 },
      output: { width: 2048, height: 1228 },
    });
  });

  test("a file of the wrong kind is refused before any encoder runs", async () => {
    await expect(
      run({
        operation: "optimize-scorm-media",
        preset: "audio-speech",
        inputUrl: storage.url("slide.png"),
        outputUrl: storage.url("out/never.mp3"),
      })
    ).rejects.toThrow();
    expect(storage.get("out/never.mp3")).toBeUndefined();
  });
});
