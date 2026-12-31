-- ============================================
-- Waxora: Retry queue for booking emails
-- Migration: 010_email_outbox
-- ============================================

CREATE TABLE IF NOT EXISTS email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payload TEXT NOT NULL, -- encrypted by the application
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- No policies: only the service role, which bypasses RLS, can touch this table.
ALTER TABLE email_outbox ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_email_outbox_next_attempt
  ON email_outbox (next_attempt_at);
