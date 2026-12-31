import { headers } from "next/headers";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_SUBMISSIONS = 5;
const MAX_TRACKED_KEYS = 10_000;

export const RATE_LIMIT_MESSAGE =
  "Too many submissions. Please wait a few minutes and try again.";

// Held in memory: each replica counts separately and a restart resets it.
const submissions = new Map<string, number[]>();

async function getClientIp(): Promise<string> {
  const requestHeaders = await headers();

  // Netlify sets this itself. Anywhere else a client could send it, so it is
  // only trusted in Netlify builds.
  if (process.env.BUILT_ON_NETLIFY) {
    const ip = requestHeaders.get("x-nf-client-connection-ip");
    if (ip) return ip;
  }

  // The last entry is the one appended by the closest proxy; earlier entries
  // are whatever the client chose to send.
  const forwarded = requestHeaders.get("x-forwarded-for");
  return forwarded?.split(",").at(-1)?.trim() || "unknown";
}

export async function isRateLimited(action: string): Promise<boolean> {
  const key = `${action}:${await getClientIp()}`;
  const now = Date.now();
  const recent = (submissions.get(key) ?? []).filter(
    (time) => now - time < WINDOW_MS
  );

  if (recent.length >= MAX_SUBMISSIONS) return true;

  submissions.delete(key);
  submissions.set(key, [...recent, now]);
  // Map keeps insertion order, so the first key is the least recently used.
  if (submissions.size > MAX_TRACKED_KEYS) {
    submissions.delete(submissions.keys().next().value!);
  }

  return false;
}
