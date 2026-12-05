# vercel-process-media

<p>
  <a href="https://www.prlane.com/"><img src="https://www.prlane.com/brand/prlane/prlane-symbol-dark.png" alt="" height="24" align="absmiddle"> Proudly uses PRLane</a>
  &nbsp;·&nbsp;
  <a href="https://www.brotskydesigns.com/"><img src="https://www.brotskydesigns.com/apple-touch-icon.png" alt="" height="24" align="absmiddle"> By Brotsky, LLC</a>
</p>

A small Vercel project for image work (sharp) and video and audio work
(ffmpeg). Run it as its own project so your main app's functions stop shipping
sharp's native library and the ffmpeg binaries, and so the code that decodes
uploaded media cannot reach your database.

The service needs no database credentials or cloud keys. The operation comes
in inline or through a presigned GET link. The result goes back inline or
through a presigned PUT link.

## Used by

<p>
  <a href="https://www.myguardforce.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://www.myguardforce.com/myguardforce-logo-dark.svg"><img src="https://www.myguardforce.com/myguardforce-logo.png" alt="" height="24" align="absmiddle"></picture> MyGuardForce</a>
</p>

MyGuardForce uses the original service to process media.

## Image operations (`POST /v1/process-image`)

A fixed list; none accepts a URL, file path, bucket, key or pipeline spec, and
every image is decoded with a 40 megapixel cap before any operation touches it.

| Operation | What it does |
| --- | --- |
| `scan-evidence-hash` | Perceptual dHash of a photo, for spotting re-used images. |
| `vision-image` | Resize and compress one image for a vision model. |
| `vision-cap` | Keep up to three page images under an in-band byte cap. |
| `email-logo` | Square, padded PNG sized for an email header. |
| `thumbnail` | Thumbnail, optionally with a preset (`email-announcement`, `marketplace-product`). |
| `image-metadata` | Width, height, page count and content type. |
| `png` | Convert to PNG under a caller-set pixel cap. |
| `reencode` | Re-encode as compressed PNG or white-backed JPEG. |
| `stamp-photo` | Burn up to 12 lines of text (and an optional mini map) into a photo. |

Send `input` inline when its JSON is under 3 MB, otherwise stage it and send
`inputUrl` (presigned GET, up to 32 MB). A response over 4 MB needs
`outputUrl` (presigned PUT); without one the service answers 413
`RESULT_TOO_LARGE_FOR_INLINE`.

## Video and audio operations (`POST /v1/process-video`)

One operation per call, shapes in `src/videoContract.ts`: `probe`, `cut-clip`,
`extract-audio-chunk`, `prepare-generated-video`, `join-narration`,
`probe-scorm-media`, `optimize-scorm-media` (phone, standard and desktop
renditions) and `check-runtime` (a preflight for the MP3 encoder and
temporary disk).

Every media file moves through presigned S3 links the caller made: `inputUrl`
(GET) and `outputUrl` (PUT). The result is small JSON with the upload's size,
SHA-256 and `versionId`, so the caller can prove the stored bytes are the file
the service produced. Long recordings are read in ranges through a loopback
endpoint and never staged to disk.

`GET /v1/health` returns `{ "ok": true, "api": "v1" }`.

## Environment

| Variable | Purpose |
| --- | --- |
| `INTERNAL_SERVICE_TOKEN` | The token callers must send. At least 32 characters; shorter or missing means every call gets 503. |
| `INTERNAL_SERVICE_TOKEN_NEXT` | Optional second token during a rotation. |
| `PROCESS_MEDIA_STORAGE_BUCKET` | Optional. When set, video links may only name this bucket. Recommended in production. |
| `PROCESS_MEDIA_STORAGE_ORIGINS` | Optional, comma-separated exact origins (for example LocalStack) that count as storage besides Amazon S3. |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Optional paths that replace the pinned `ffmpeg-static` and `@derhuerst/ffprobe-static` binaries. |
| `LOG_LEVEL` | pino level, default `info`. |

## Deploy

1. Create a Vercel project from this repo, Framework Preset: Other.
2. Set `INTERNAL_SERVICE_TOKEN` (and `PROCESS_MEDIA_STORAGE_BUCKET`).
3. Deploy. sharp's musl binaries are left out of the function, since Vercel
   runs glibc.

Locally, `bun run dev` serves the video endpoint on http://localhost:3999.
Keep the bearer token on trusted application servers. Those callers supply
the storage links, and should use application-controlled links for image and
video processing.

## Tests

```bash
bun install
bun test
bun run typecheck
```

## License

The service code is [MIT licensed](LICENSE) © Brotsky, LLC. The photo-stamp
glyph outlines are derived from Montserrat Bold and distributed under the
[SIL Open Font License 1.1](LICENSE-Montserrat.txt).
