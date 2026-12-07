import { test, expect } from "@playwright/test";
import { scheduleInput } from "../../src/lib/schedule-validation";
import { calendarDate } from "../../src/lib/format";
import { nextMenuPickup } from "../../src/lib/availability";
import { openPickupMonth } from "../../src/lib/pickup-policy";
import { pickupConfig } from "../../src/data/pickup-config";
import type { PickupDate } from "../../src/types/content";

test("the mobile calendar locks navigation and rolls over at the last cutoff", async ({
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
  const now = new Date();
  const calendar = schedule.recurring;
  const dates = openPickupMonth(calendar, now);
  const last = dates.at(-1);
  if (!last) throw new Error("An open pickup date is required.");
  await page.clock.install({ time: now });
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
  async function expectOpeningNotice(lastPickup: PickupDate) {
    const opensAt = new Date(lastPickup.orderCutoff);
    const [nextPickup] = openPickupMonth(calendar, opensAt);
    const month = calendarDate(nextPickup.date).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    });
    const notice = dialog
      .locator(".pickup-calendar")
      .getByRole("status")
      .filter({
        hasText: month,
      });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(
      opensAt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: pickupConfig.timezone,
      }),
    );
    await expect(notice).toContainText(
      opensAt.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: pickupConfig.timezone,
      }),
      { ignoreCase: true },
    );
  }
  await expectOpeningNotice(last);
  const available = grid.locator("button:not([disabled])");
  const availableLabels = () =>
    available.evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("data-day")),
    );
  const labels = dates.map(({ date }) =>
    calendarDate(date).toLocaleDateString("en-US"),
  );
  await expect(available.first()).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /(?:next|previous) month/i }),
  ).toHaveCount(0);
  const selectedButton = available.first();
  await selectedButton.focus();
  expect(await availableLabels()).toEqual(labels);
  for (const key of ["PageDown", "PageUp"]) {
    await selectedButton.press(key);
    expect(await availableLabels()).toEqual(labels);
  }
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

  const cutoff = new Date(last.orderCutoff);
  const nextDates = openPickupMonth(calendar, cutoff);
  const browserNow = await page.evaluate(() => Date.now());
  await page.clock.fastForward(cutoff.getTime() - browserNow + 1);
  await expect
    .poll(availableLabels)
    .toEqual(
      nextDates.map(({ date }) =>
        calendarDate(date).toLocaleDateString("en-US"),
      ),
    );
  await expect(payment).toHaveCount(0);
  const nextLast = nextDates.at(-1);
  if (!nextLast)
    throw new Error("An open pickup date is required after rollover.");
  await expectOpeningNotice(nextLast);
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
    const deadline = surface.locator("time");
    await expect(deadline).toHaveAttribute("datetime", pickup!.orderCutoff);
    await expect(deadline).toHaveText(/at 11:59 pm$/);
  }
});
