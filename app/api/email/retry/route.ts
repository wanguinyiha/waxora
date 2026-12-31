import { createHash, timingSafeEqual } from "node:crypto";
import { deliverBookingEmail } from "@/lib/email";
import { processEmailOutbox } from "@/lib/email-outbox";

export const dynamic = "force-dynamic";

const digest = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response(null, { status: 404 });

  const provided = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(digest(provided), digest(`Bearer ${secret}`))) {
    return new Response(null, { status: 401 });
  }

  try {
    return Response.json(await processEmailOutbox(deliverBookingEmail));
  } catch (error) {
    console.error("Email retry run failed:", error);
    return Response.json({ error: "Retry run failed." }, { status: 500 });
  }
}
