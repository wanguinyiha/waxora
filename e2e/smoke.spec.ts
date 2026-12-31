import { expect, test } from "@playwright/test";
import { STUB_URL } from "./env.mjs";

test("home page and health endpoints respond", async ({ page, request }) => {
  const home = await page.goto("/");
  expect(home?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  expect((await request.get("/api/health")).status()).toBe(200);
  expect((await request.get("/api/ready")).status()).toBe(200);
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

  const inserts = await (await request.get(`${STUB_URL}/__inserts`)).json();
  expect(inserts).toContainEqual(
    expect.objectContaining({
      table: "bookings",
      row: expect.objectContaining({ appointment_date: date }),
    })
  );
});

test("/admin redirects signed-out visitors to login", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
});
