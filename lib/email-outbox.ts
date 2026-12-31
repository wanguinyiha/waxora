import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { formatTimeForInput } from "@/lib/booking-policy";
import { createAdminClient } from "@/lib/supabase/admin";

export type BookingEmailKind =
  | "received"
  | "confirmed"
  | "rescheduled"
  | "cancelled";

export type BookingEmailInput = {
  customerName: string;
  customerEmail: string;
  serviceName: string;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  managementUrl?: string;
};

type QueuedEmail = { kind: BookingEmailKind; input: BookingEmailInput };

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 10;
// Netlify cuts scheduled runs off at 30s; leave room for the last send.
const TIME_BUDGET_MS = 15_000;
// Wait after the 1st, 2nd, 3rd and 4th failed retry.
const RETRY_DELAY_MINUTES = [5, 15, 60, 240];

/** A queued email is only still true while its booking looks like this. */
const EXPECTED_STATUSES: Record<BookingEmailKind, string[]> = {
  received: ["pending", "confirmed"],
  confirmed: ["confirmed"],
  rescheduled: ["pending", "confirmed"],
  cancelled: ["cancelled"],
};

// Queued emails carry the manage-booking link, while bookings only store its
// hash, so the queue is encrypted to keep a database read from exposing links.
function getKey(): Buffer {
  return createHash("sha256")
    .update(`email-outbox:${process.env.SUPABASE_SERVICE_ROLE_KEY}`)
    .digest();
}

function encrypt(email: QueuedEmail): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(email), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

function decrypt(payload: string): QueuedEmail {
  const bytes = Buffer.from(payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", getKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const data = Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]);
  return JSON.parse(data.toString("utf8")) as QueuedEmail;
}

/** Never throws: a queueing problem must not fail the booking itself. */
export async function queueBookingEmail(
  kind: BookingEmailKind,
  input: BookingEmailInput
): Promise<void> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;

  try {
    const { error } = await createAdminClient()
      .from("email_outbox")
      .insert({ payload: encrypt({ kind, input }) });
    if (error) console.error("Failed to queue email for retry:", error);
  } catch (error) {
    console.error("Failed to queue email for retry:", error);
  }
}

export async function processEmailOutbox(
  deliver: (
    kind: BookingEmailKind,
    input: BookingEmailInput
  ) => Promise<{ error: string | null }>
) {
  const supabase = createAdminClient();
  const result = { sent: 0, dropped: 0, failed: 0 };
  const deadline = Date.now() + TIME_BUDGET_MS;

  const { data: due, error } = await supabase
    .from("email_outbox")
    .select("id, payload, attempts")
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at")
    .limit(BATCH_SIZE);
  if (error) throw new Error(`Could not read email_outbox: ${error.message}`);

  const remove = async (id: string) => {
    const { error } = await supabase.from("email_outbox").delete().eq("id", id);
    if (error) console.error("Failed to remove queued email:", error);
  };

  for (const row of due ?? []) {
    // Whatever is left stays due for the next run.
    if (Date.now() > deadline) break;

    const attempts = row.attempts + 1;
    const delay = RETRY_DELAY_MINUTES[row.attempts] ?? 0;

    // Claim the row first, so overlapping runs cannot both send it.
    const { data: claimed } = await supabase
      .from("email_outbox")
      .update({
        attempts,
        next_attempt_at: new Date(Date.now() + delay * 60_000).toISOString(),
      })
      .eq("id", row.id)
      .eq("attempts", row.attempts)
      .select("id")
      .maybeSingle();
    if (!claimed) continue;

    let email: QueuedEmail;
    try {
      email = decrypt(row.payload);
    } catch (error) {
      console.error(`Dropping unreadable queued email ${row.id}:`, error);
      await remove(row.id);
      result.dropped += 1;
      continue;
    }

    const { kind, input } = email;
    const { data: bookings, error: bookingError } = await supabase
      .from("bookings")
      .select("id")
      .eq("customer_email", input.customerEmail)
      .eq("appointment_date", input.appointmentDate)
      .eq("start_time", `${formatTimeForInput(input.startTime)}:00`)
      .in("status", EXPECTED_STATUSES[kind])
      .limit(1);

    // Cancelled or moved since: sending now would tell the customer old news.
    if (!bookingError && bookings.length === 0) {
      await remove(row.id);
      result.dropped += 1;
      continue;
    }

    if (!bookingError && !(await deliver(kind, input)).error) {
      await remove(row.id);
      result.sent += 1;
      continue;
    }

    result.failed += 1;
    if (attempts >= MAX_ATTEMPTS) {
      console.error(`Giving up on queued email ${row.id} after ${attempts} attempts.`);
      await remove(row.id);
    }
  }

  return result;
}
