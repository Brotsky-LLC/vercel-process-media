import { describe, expect, spyOn, test } from "bun:test";
import {
  logger,
  logWithPino,
} from "../src/logger";

describe("process-media pino logger", () => {
  test("every line names the service", () => {
    expect(logger.bindings()).toMatchObject({ service: "process-media" });
  });

  test("handler fields go to pino with msg as the message", () => {
    const warn = spyOn(logger, "warn").mockImplementation(() => undefined);
    try {
      logWithPino("warn", { msg: "Unauthorized request", requestId: "r-1" });
      expect(warn).toHaveBeenCalledWith(
        { requestId: "r-1" },
        "Unauthorized request"
      );
    } finally {
      warn.mockRestore();
    }
  });
});
