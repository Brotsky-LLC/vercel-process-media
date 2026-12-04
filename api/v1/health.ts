/** Unauthenticated liveness check. Reveals nothing beyond the API version. */
export function GET(): Response {
  return Response.json(
    { ok: true, api: "v1" },
    { headers: { "Cache-Control": "no-store" } }
  );
}
