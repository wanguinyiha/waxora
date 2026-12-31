// Every external dependency is pointed somewhere local, so the smoke test can
// never touch a real database or mail server (process env beats .env files).
export const APP_PORT = 3100;
export const STUB_PORT = 54329;
export const APP_URL = `http://127.0.0.1:${APP_PORT}`;
export const STUB_URL = `http://127.0.0.1:${STUB_PORT}`;

export const appEnv = {
  NEXT_PUBLIC_SUPABASE_URL: STUB_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "stub-publishable-key",
  SUPABASE_SERVICE_ROLE_KEY: "stub-service-role-key",
  SITE_URL: APP_URL,
  CRON_SECRET: "stub-cron-secret",
  // Nothing listens on port 1: also checks that a mail outage keeps bookings.
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: "1",
  SMTP_USER: "smoke@example.com",
  SMTP_PASSWORD: "stub",
  ADMIN_NOTIFICATION_EMAIL: "smoke@example.com",
};
