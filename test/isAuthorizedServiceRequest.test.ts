import { describe, expect, test } from "bun:test";
import { isAuthorizedServiceRequest } from "../src/isAuthorizedServiceRequest";
import { resolveServiceTokens } from "../src/resolveServiceTokens";

const TOKEN = "t".repeat(40);
const NEXT_TOKEN = "n".repeat(40);

describe("isAuthorizedServiceRequest", () => {
  test("accepts the current and the rotation token", () => {
    expect(
      isAuthorizedServiceRequest(`Bearer ${TOKEN}`, [TOKEN, NEXT_TOKEN])
    ).toBe(true);
    expect(
      isAuthorizedServiceRequest(`Bearer ${NEXT_TOKEN}`, [TOKEN, NEXT_TOKEN])
    ).toBe(true);
  });

  test.each([
    ["no header", null],
    ["a wrong token", `Bearer ${"x".repeat(40)}`],
    ["a token prefix", `Bearer ${TOKEN.slice(0, 39)}`],
    ["another scheme", `Basic ${TOKEN}`],
    ["the bare token", TOKEN],
  ])("refuses %s", (_label, header) => {
    expect(isAuthorizedServiceRequest(header, [TOKEN])).toBe(false);
  });

  test("refuses everything when no token is configured", () => {
    expect(isAuthorizedServiceRequest("Bearer ", [])).toBe(false);
    expect(isAuthorizedServiceRequest(`Bearer ${TOKEN}`, [])).toBe(false);
  });
});

describe("resolveServiceTokens", () => {
  test("keeps only tokens of at least 32 characters", () => {
    expect(
      resolveServiceTokens({
        INTERNAL_SERVICE_TOKEN: ` ${TOKEN} `,
        INTERNAL_SERVICE_TOKEN_NEXT: "short",
      })
    ).toEqual([TOKEN]);
    expect(resolveServiceTokens({})).toEqual([]);
  });
});
