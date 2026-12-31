import { expect, test } from "@playwright/test";
import { appEnv, STUB_URL } from "./env.mjs";

test("home page and health endpoints respond", async ({ page, request }) => {
  const home = await page.goto("/");
  expect(home?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  expect((await request.get("/api/health")).status()).toBe(200);
  expect((await request.get("/api/ready")).status()).toBe(200);

  const photo = encodeURIComponent(
    "/images/studio/photo-1522337360788-8b13dee7a37e.jpg"
  );
  expect(
    (await request.get(`/_next/image?url=${photo}&w=640&q=75`)).status()
  ).toBe(200);
});

test("a customer can request a booking", async ({ page, request }) => {
  const date = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  await page.goto("/booking");
  await page.getByRole("button", { name: /Smoke Test Wax/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Select a date").fill(date);
  await page.getByRole("button", { name: "10:00 AM" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Full name").fill("Smoke Test");
  await page.getByLabel("Email").fill("smoke@example.com");
  await page.getByLabel("Phone").fill("0700000000");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Confirm appointment" }).click();

  await expect(
    page.getByRole("heading", { name: "Appointment requested" })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Manage appointment" })
  ).toHaveAttribute("href", /^\/booking\/manage\/[a-f0-9]{64}$/);

  const table = async (name: string) =>
    (await request.get(`${STUB_URL}/__tables/${name}`)).json();
  expect(await table("bookings")).toContainEqual(
    expect.objectContaining({ appointment_date: date })
  );

  // Mail is down, so the confirmation is queued, without a readable link.
  const [queued] = await table("email_outbox");
  expect(queued.payload).not.toContain("/booking/manage/");

  expect((await request.post("/api/email/retry")).status()).toBe(401);
  const retry = await request.post("/api/email/retry", {
    headers: { authorization: `Bearer ${appEnv.CRON_SECRET}` },
  });
  expect(await retry.json()).toEqual({ sent: 0, dropped: 0, failed: 1 });
  expect(await table("email_outbox")).toEqual([
    expect.objectContaining({ attempts: 1 }),
  ]);
});

test("/admin redirects signed-out visitors to login", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
});
