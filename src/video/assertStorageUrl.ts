/**
 * The only places a media link may point. The service holds no AWS
 * keys, but it does fetch and upload to links a caller sends, so a link must be
 * a presigned S3 link and nothing else: https, no credentials, an Amazon S3
 * host, and a signature. `PROCESS_MEDIA_STORAGE_ORIGINS` (comma separated exact
 * origins) adds LocalStack or another dev storage, and
 * `PROCESS_MEDIA_STORAGE_BUCKET` pins the one bucket the service may touch.
 */
const S3_HOST =
  /^(?:([a-z0-9][a-z0-9.-]*)\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com$/;

export class StorageUrlError extends Error {
  constructor(label: string) {
    super(`${label} must be a presigned S3 link`);
    this.name = "StorageUrlError";
  }
}

const isSigned = (url: URL): boolean =>
  url.searchParams.has("X-Amz-Signature") || url.searchParams.has("Signature");

export const assertStorageUrl = (
  value: string,
  label: string,
  env: Record<string, string | undefined> = process.env
): URL => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new StorageUrlError(label);
  }
  if (url.username || url.password || url.hash || !isSigned(url))
    throw new StorageUrlError(label);
  const origins = (env.PROCESS_MEDIA_STORAGE_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.includes(url.origin)) return url;
  if (url.protocol !== "https:") throw new StorageUrlError(label);
  const match = S3_HOST.exec(url.hostname);
  if (!match) throw new StorageUrlError(label);
  const pinned = env.PROCESS_MEDIA_STORAGE_BUCKET?.trim();
  if (pinned) {
    const bucket = match[1] ?? url.pathname.split("/")[1];
    if (bucket !== pinned) throw new StorageUrlError(label);
  }
  return url;
};
