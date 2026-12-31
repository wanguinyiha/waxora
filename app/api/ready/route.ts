export const dynamic = "force-dynamic";

const TIMEOUT_MS = 2000;

/** Readiness: can this instance reach Supabase? Liveness stays at /api/health. */
export async function GET() {
  let ready = false;

  try {
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    const response = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/business_hours?select=id&limit=1`,
      {
        headers: { apikey: key },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }
    );
    ready = response.ok;
    if (!ready) console.error(`Readiness check failed: HTTP ${response.status}`);
  } catch (error) {
    console.error("Readiness check failed:", error);
  }

  return Response.json(
    { status: ready ? "ready" : "unavailable" },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } }
  );
}
