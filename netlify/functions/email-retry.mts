// Netlify scheduled function: resends booking emails that failed. Netlify sets
// URL to the site's address; CRON_SECRET comes from the site's environment.
export default async function emailRetry() {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.log("CRON_SECRET is not set; nothing to do.");
    return;
  }

  const response = await fetch(new URL("/api/email/retry", process.env.URL), {
    method: "POST",
    headers: { authorization: `Bearer ${secret}` },
  });
  console.log(response.status, await response.text());
  if (!response.ok) throw new Error(`Email retry failed: ${response.status}`);
}

export const config = { schedule: "*/15 * * * *" };
