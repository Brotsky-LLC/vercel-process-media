import pino from "pino";

/**
 * The service's pino logger: JSON lines, ISO time, the level as a label, and sync
 * writes to stdout so Vercel keeps every line when the function freezes.
 * No transport: pino-pretty runs in a worker thread, which a traced function
 * does not ship.
 *
 * Every line carries `service` and the deployed commit, so a log drain can
 * tell this project's logs from your app's.
 */
export const logger = pino(
  {
    level: process.env.LOG_LEVEL || "info",
    timestamp: pino.stdTimeFunctions.isoTime,
    base: {
      service: "process-media",
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
    },
    // Never log a caller's token, even by accident.
    redact: {
      paths: ["authorization", "headers.authorization", "*.authorization"],
      censor: "[redacted]",
    },
    formatters: {
      level(label) {
        return { level: label };
      },
    },
  },
  pino.destination({ dest: 1, sync: true })
);

export type LogLevel = "info" | "warn" | "error";

/**
 * Writes one handler log line through pino. `fields.msg` becomes the pino
 * message; everything else is the merge object.
 */
export const logWithPino = (
  level: LogLevel,
  fields: Record<string, unknown>
): void => {
  const { msg, ...rest } = fields;
  logger[level](rest, typeof msg === "string" ? msg : undefined);
};
