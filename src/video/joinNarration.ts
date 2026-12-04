import { execFile } from "node:child_process";
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  PROCESS_VIDEO_MAX_NARRATION_CLIP_BYTES,
  PROCESS_VIDEO_MAX_NARRATION_PARTS,
  PROCESS_VIDEO_MAX_NARRATION_TOTAL_BYTES,
  type ProcessVideoV1NarrationCue,
  type ProcessVideoV1NarrationPart,
} from "../videoContract";
import { downloadToFile } from "./remoteFiles";
import { resolveVideoBinary } from "./resolveVideoBinary";

const execute = promisify(execFile);
const SAMPLE_RATE = 44100;
const MAX_FRAMES = SAMPLE_RATE * 600;
const MIN_FREE_BYTES = 256 * 1024 * 1024;

/**
 * Decodes real clips into bounded PCM, inserts actual zero samples for pauses,
 * and encodes one measured MP3. The cue times come from decoded sample counts,
 * never from estimates. The MP3 is left at `outputPath`.
 */
export const joinNarration = async ({
  parts,
  outputPath,
  signal,
  fetchFn,
}: {
  parts: ProcessVideoV1NarrationPart[];
  outputPath: string;
  signal: AbortSignal;
  fetchFn?: typeof fetch;
}): Promise<{
  durationMs: number;
  cues: ProcessVideoV1NarrationCue[];
  cueTimesMs: number[];
}> => {
  if (!parts.length || parts.length > PROCESS_VIDEO_MAX_NARRATION_PARTS)
    throw new Error("Invalid narration clip count.");
  const binary = resolveVideoBinary("ffmpeg");
  const directory = await mkdtemp(join(tmpdir(), "narration-"));
  const pcm: Buffer[] = [];
  const cues: ProcessVideoV1NarrationCue[] = [];
  const cueTimesMs: number[] = [];
  let frames = 0;
  let sourceBytes = 0;
  let lastTurn = -1;
  const run = async (args: string[]) => {
    try {
      signal.throwIfAborted();
      await execute(
        binary,
        ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...args],
        {
          timeout: 120_000,
          signal,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
        }
      );
    } catch {
      // Do not expose tool stderr, private filenames, script text or provider details.
      throw new Error(
        "Narration audio processing failed; verify the deployed FFmpeg executable and retry."
      );
    }
  };
  try {
    const disk = await statfs(directory);
    if (disk.bavail * disk.bsize < MIN_FREE_BYTES)
      throw new Error(
        "Narration requires at least 256 MiB of available temporary storage."
      );
    for (const [index, part] of parts.entries()) {
      if (part.kind === "cue") {
        // Cumulative decoded frames, so the time is measured, never estimated.
        cueTimesMs.push(Math.round((frames * 1000) / SAMPLE_RATE));
        continue;
      }
      let decoded: Buffer;
      if (part.kind === "silence") {
        if (
          !Number.isFinite(part.durationMs) ||
          part.durationMs <= 0 ||
          part.durationMs > 10000
        )
          throw new Error("Invalid narration pause duration.");
        decoded = Buffer.alloc(
          Math.round((part.durationMs * SAMPLE_RATE) / 1000) * 2
        );
      } else {
        const source = join(directory, `${index}.audio`);
        const target = join(directory, `${index}.pcm`);
        sourceBytes += await downloadToFile(
          part.inputUrl,
          source,
          Math.min(
            PROCESS_VIDEO_MAX_NARRATION_CLIP_BYTES,
            PROCESS_VIDEO_MAX_NARRATION_TOTAL_BYTES - sourceBytes
          ),
          signal,
          fetchFn
        );
        if (!(await stat(source)).size)
          throw new Error("Narration clip exceeds the audio processing limit.");
        await run([
          "-i",
          source,
          "-t",
          "601",
          "-vn",
          "-ac",
          "1",
          "-ar",
          String(SAMPLE_RATE),
          "-f",
          "s16le",
          target,
        ]);
        const size = (await stat(target)).size;
        if (!size || size % 2 || size > MAX_FRAMES * 2)
          throw new Error("Invalid or oversized decoded narration.");
        decoded = await readFile(target);
        await rm(source);
        await rm(target);
        const startMs = Math.round((frames * 1000) / SAMPLE_RATE);
        const endMs = Math.round(
          ((frames + decoded.length / 2) * 1000) / SAMPLE_RATE
        );
        if (endMs <= startMs)
          throw new Error("Narration clip has no measurable duration.");
        const previous = cues[cues.length - 1];
        if (lastTurn === part.turnIndex && previous) {
          previous.text += ` ${part.text}`;
          previous.endMs = endMs;
        } else
          cues.push({ speaker: part.speaker, text: part.text, startMs, endMs });
        lastTurn = part.turnIndex;
      }
      frames += decoded.length / 2;
      if (frames > MAX_FRAMES)
        throw new Error(
          "Narration exceeds the ten-minute audio processing limit."
        );
      pcm.push(decoded);
    }
    if (!cues.length) throw new Error("Narration has no spoken audio.");
    const source = join(directory, "joined.pcm");
    const verified = join(directory, "verified.pcm");
    await writeFile(source, Buffer.concat(pcm));
    await run([
      "-f",
      "s16le",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      "1",
      "-i",
      source,
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      outputPath,
    ]);
    await run([
      "-i",
      outputPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(SAMPLE_RATE),
      "-f",
      "s16le",
      verified,
    ]);
    const actualFrames = (await stat(verified)).size / 2;
    if (Math.abs(actualFrames - frames) > 1)
      throw new Error("Joined narration timing changed during MP3 encoding.");
    return {
      durationMs: Math.round((actualFrames * 1000) / SAMPLE_RATE),
      cues,
      cueTimesMs,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/**
 * Checks the actual executable, the MP3 encoder and writable temporary disk
 * before a caller spends anything on a paid voice.
 */
export const checkNarrationRuntime = async (signal: AbortSignal) => {
  const directory = await mkdtemp(
    join(tmpdir(), "narration-preflight-")
  );
  try {
    const binary = resolveVideoBinary("ffmpeg");
    const options = {
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      signal,
    };
    const version = await execute(
      binary,
      ["-nostdin", "-hide_banner", "-version"],
      options
    );
    const encoders = await execute(
      binary,
      ["-nostdin", "-hide_banner", "-encoders"],
      options
    );
    if (
      !/ffmpeg version /i.test(version.stdout) ||
      !/^\s*A\S*\s+libmp3lame\s/m.test(encoders.stdout)
    )
      throw new Error("Unsupported audio executable");
    const disk = await statfs(directory);
    if (disk.bavail * disk.bsize < MIN_FREE_BYTES)
      throw new Error("Insufficient temporary audio storage");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
