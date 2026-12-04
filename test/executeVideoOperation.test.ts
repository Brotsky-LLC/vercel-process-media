import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { executeVideoOperation } from "../src/video/executeVideoOperation";
import { startFakeStorage } from "./fixtures/fakeStorage";
import { makeMedia } from "./fixtures/videoFixtures";

const storage = startFakeStorage();
const signal = () => new AbortController().signal;
const run = (request: Parameters<typeof executeVideoOperation>[0]) =>
  executeVideoOperation(request, signal(), {
    env: storage.env,
    fetchFn: storage.fetchFn,
  });

let video: Uint8Array;
let silentVideo: Uint8Array;
let speech: Uint8Array;

beforeAll(async () => {
  video = await makeMedia("mp4", 6);
  silentVideo = await makeMedia("silent-mp4", 6);
  speech = await makeMedia("mp3", 1);
  storage.put("source.mp4", video, "video/mp4");
  storage.put("silent.mp4", silentVideo, "video/mp4");
  storage.put("speech.mp3", speech, "audio/mpeg");
});
afterAll(() => storage.stop());

describe("executeVideoOperation", () => {
  test("check-runtime proves ffmpeg, the MP3 encoder and disk", async () => {
    expect(await run({ operation: "check-runtime" })).toEqual({
      operation: "check-runtime",
      ffmpeg: true,
      mp3Encoder: true,
    });
  });

  test("probe reads the real duration and streams through range reads", async () => {
    const result = await run({
      operation: "probe",
      inputUrl: storage.url("source.mp4"),
    });
    expect(result).toMatchObject({
      operation: "probe",
      hasAudio: true,
      hasVideo: true,
    });
    expect((result as { durationSec: number }).durationSec).toBeCloseTo(6, 0);
    const silent = await run({
      operation: "probe",
      inputUrl: storage.url("silent.mp4"),
    });
    expect(silent).toMatchObject({ hasAudio: false, hasVideo: true });
  });

  test("cut-clip uploads a verified MP4 and reports its digest and version", async () => {
    const result = await run({
      operation: "cut-clip",
      inputUrl: storage.url("source.mp4"),
      outputUrl: storage.url("out/clip.mp4"),
      startSec: 1,
      endSec: 3,
      sourceDurationSec: 6,
    });
    const stored = storage.get("out/clip.mp4");
    expect(stored?.contentType).toBe("video/mp4");
    expect(result).toMatchObject({
      operation: "cut-clip",
      size: stored?.body.byteLength,
      sha256: createHash("sha256")
        .update(storage.must("out/clip.mp4").body)
        .digest("hex"),
      versionId: storage.must("out/clip.mp4").versionId,
    });
    expect((result as { durationSec: number }).durationSec).toBeCloseTo(2, 1);
    const probed = await run({
      operation: "probe",
      inputUrl: storage.url("out/clip.mp4"),
    });
    expect(probed).toMatchObject({ hasVideo: true, hasAudio: true });
  });

  test("cut-clip refuses a range past the source or over five minutes", async () => {
    await expect(
      run({
        operation: "cut-clip",
        inputUrl: storage.url("source.mp4"),
        outputUrl: storage.url("out/never.mp4"),
        startSec: 1,
        endSec: 9,
        sourceDurationSec: 6,
      })
    ).rejects.toThrow("valid video range");
    expect(storage.get("out/never.mp4")).toBeUndefined();
  });

  test("extract-audio-chunk uploads a 16 kHz mono WAV of the asked length", async () => {
    const result = await run({
      operation: "extract-audio-chunk",
      inputUrl: storage.url("source.mp4"),
      outputUrl: storage.url("out/audio.wav"),
      startSec: 0,
      durationSec: 4,
    });
    const stored = storage.get("out/audio.wav");
    expect(stored?.contentType).toBe("audio/wav");
    expect(
      Buffer.from(storage.must("out/audio.wav").body.slice(0, 4)).toString()
    ).toBe("RIFF");
    expect(result).toMatchObject({
      operation: "extract-audio-chunk",
      size: stored?.body.byteLength,
    });
    expect((result as { durationSec: number }).durationSec).toBeCloseTo(4, 1);
  });

  test("extract-audio-chunk refuses a recording with no audio", async () => {
    await expect(
      run({
        operation: "extract-audio-chunk",
        inputUrl: storage.url("silent.mp4"),
        outputUrl: storage.url("out/none.wav"),
        startSec: 0,
        durationSec: 2,
      })
    ).rejects.toThrow();
    expect(storage.get("out/none.wav")).toBeUndefined();
  });

  test("prepare-generated-video trims to the authored duration", async () => {
    storage.put("provider.mp4", video, "video/mp4");
    const result = await run({
      operation: "prepare-generated-video",
      inputUrl: storage.url("provider.mp4"),
      outputUrl: storage.url("out/generated.mp4"),
      durationSec: 4,
    });
    expect(result).toMatchObject({
      operation: "prepare-generated-video",
      width: 160,
      height: 120,
    });
    expect((result as { durationSec: number }).durationSec).toBeCloseTo(4, 1);
    expect(storage.get("out/generated.mp4")?.contentType).toBe("video/mp4");
  });

  test("prepare-generated-video refuses footage with no audio", async () => {
    await expect(
      run({
        operation: "prepare-generated-video",
        inputUrl: storage.url("silent.mp4"),
        outputUrl: storage.url("out/bad.mp4"),
        durationSec: 4,
      })
    ).rejects.toThrow("playable footage and audio");
  });

  test("join-narration measures cue times from decoded audio", async () => {
    const result = await run({
      operation: "join-narration",
      outputUrl: storage.url("out/narration.mp3"),
      parts: [
        { kind: "cue" },
        {
          kind: "speech",
          speaker: "HOST",
          text: "First line.",
          turnIndex: 0,
          inputUrl: storage.url("speech.mp3"),
        },
        { kind: "silence", durationMs: 500 },
        { kind: "cue" },
        {
          kind: "speech",
          speaker: "COHOST",
          text: "Second line.",
          turnIndex: 1,
          inputUrl: storage.url("speech.mp3"),
        },
      ],
    });
    if (result.operation !== "join-narration") throw new Error("wrong result");
    expect(result.cues).toHaveLength(2);
    expect(result.cues[0]).toMatchObject({ speaker: "HOST", startMs: 0 });
    expect(result.cues[0]?.endMs).toBeGreaterThan(900);
    expect(result.cueTimesMs[0]).toBe(0);
    const [first, second] = result.cues;
    expect(result.cueTimesMs[1]).toBe((first?.endMs ?? 0) + 500);
    expect(second?.startMs).toBe(result.cueTimesMs[1]);
    expect(result.durationMs).toBeGreaterThan(2400);
    expect(storage.get("out/narration.mp3")?.contentType).toBe("audio/mpeg");
    expect(result.versionId).toStartWith("version-");
  });

  test("join-narration refuses a script with no spoken audio", async () => {
    await expect(
      run({
        operation: "join-narration",
        outputUrl: storage.url("out/empty.mp3"),
        parts: [{ kind: "silence", durationMs: 500 }],
      })
    ).rejects.toThrow("no spoken audio");
  });

  test("an input that is missing from storage is an input fetch error", async () => {
    await expect(
      run({
        operation: "prepare-generated-video",
        inputUrl: storage.url("not-there.mp4"),
        outputUrl: storage.url("out/x.mp4"),
        durationSec: 4,
      })
    ).rejects.toMatchObject({ name: "InputFetchError" });
  });

  test("a link outside the allowed storage is refused before any fetch", async () => {
    await expect(
      executeVideoOperation(
        {
          operation: "probe",
          inputUrl: "https://example.com/video.mp4?X-Amz-Signature=x",
        },
        signal(),
        { env: {} }
      )
    ).rejects.toMatchObject({ name: "StorageUrlError" });
  });
});
