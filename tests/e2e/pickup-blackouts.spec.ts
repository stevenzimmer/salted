import { test, expect } from "@playwright/test";
import { scheduleInput } from "../../src/lib/schedule-validation";
import { calendarDate, dateKey } from "../../src/lib/format";
import { nextMenuPickup, pickupDateForCart } from "../../src/lib/availability";

test("server-provided pickup dates remain selectable without client availability refreshes", async ({
  page,
  request,
}) => {
  const response = await request.get("/api/commerce/availability");
  expect(response.status()).toBe(200);
  const schedule = scheduleInput.parse(await response.json());
  if (!schedule.recurring)
    throw new Error(
      "The storefront must use the published recurring pickup rules.",
    );
  const availabilityRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/commerce/availability"))
      availabilityRequests.push(request.url());
  });
  // A browser availability failure must not override the server-provided schedule.
  await page.route("**/api/commerce/availability", (route) =>
    route.fulfill({ status: 503, json: { dates: [], availability: [] } }),
  );
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const card = page.locator("article").filter({
    has: page.getByRole("link", {
      name: "View Classic Focaccia",
      exact: true,
    }),
  });
  await card.locator('input[type="radio"]:not([disabled])').first().check();
  await card.getByRole("button", { name: /Add to bag/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Checkout/ }).click();
  const grid = dialog.getByRole("grid");
  await expect(grid).toBeVisible();
  const available = grid.locator("button:not([disabled])");
  await expect(available.first()).toBeVisible();
  // Navigation has no artificial last month or pre-created database-date limit.
  for (let index = 0; index < 6; index++)
    await dialog.getByRole("button", { name: /next month/i }).click();
  const dayLabels = await available.evaluateAll((buttons) =>
    buttons.map((button) => button.getAttribute("data-day")),
  );
  expect(dayLabels.length).toBeGreaterThan(0);
  const activeItems = schedule.recurring.offerings
    .slice(0, 1)
    .map((offering) => ({
      ...offering,
      quantity: 1,
    }));
  for (const label of dayLabels)
    expect(
      pickupDateForCart(activeItems, schedule, dateKey(new Date(label ?? ""))),
    ).toBeDefined();
  const day = dateKey(new Date(dayLabels[0] ?? ""));
  const selectedButton = grid.locator(
    `button[data-day="${calendarDate(day).toLocaleDateString("en-US")}"]`,
  );
  await selectedButton.click();
  await expect(
    dialog.getByRole("status").filter({ hasText: /^Selected / }),
  ).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.clock.fastForward(16_000);
  await expect(selectedButton).toBeEnabled();
  await expect(
    dialog.getByRole("status").filter({ hasText: /^Selected / }),
  ).toBeVisible();

  // Checkout errors stay visible without a follow-up availability request.
  await page.route("**/api/commerce/checkout", (route) =>
    route.fulfill({
      status: 409,
      json: { code: "unavailable", error: "This pickup date is unavailable." },
    }),
  );
  const payment = dialog.getByRole("button", {
    name: /^Continue to (?:Payment|Stripe)$/i,
  });
  await payment.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "This pickup date is unavailable.",
  );
  await expect(payment).toBeEnabled();
  expect(availabilityRequests).toEqual([]);
});

test("the mobile announcement and pickup page use the same order deadline", async ({
  page,
  request,
}) => {
  const response = await request.get("/api/commerce/availability");
  expect(response.ok()).toBe(true);
  const pickup = nextMenuPickup(scheduleInput.parse(await response.json()));
  expect(pickup).toBeDefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pickup");

  const announcement = page.getByRole("region", { name: "Announcement" });
  const timing = page.locator(".pickup-info-card");
  for (const surface of [announcement, timing]) {
    await expect(surface.locator("time").nth(0)).toHaveAttribute(
      "datetime",
      pickup!.date,
    );
    await expect(surface.locator("time").nth(1)).toHaveAttribute(
      "datetime",
      pickup!.orderCutoff,
    );
    await expect(surface.locator("time").nth(1)).toContainText(
      "11:59 pm Pacific",
    );
  }
});
