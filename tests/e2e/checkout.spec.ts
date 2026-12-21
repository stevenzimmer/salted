import { test, expect, type Page } from "@playwright/test";
import { scheduleInput } from "../../src/lib/schedule-validation";
import { validPickupDates } from "../../src/lib/availability";
import { fillStripePaymentForm } from "./stripe-payment-form";

const sandboxBuyer = {
  email: "salted-phase3-qa@example.com",
  name: "Salted QA Customer",
};

async function selectPickup(page: Page) {
  await page.goto("/");
  const card = page.locator("article").filter({
    has: page.getByRole("link", {
      name: "View Classic Focaccia",
      exact: true,
    }),
  });
  const size = card.getByRole("radio", { name: '8" × 8"', exact: true });
  await card
    .locator("label.variant-option")
    .filter({ has: page.getByRole("radio", { name: '8" × 8"', exact: true }) })
    .click();
  await expect(size).toBeChecked();
  await card.getByRole("button", { name: /Add to bag/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^Checkout/ }).click();
  const available = dialog.getByRole("grid").locator("button:not([disabled])");
  await expect(available.first()).toBeVisible();
  await available.first().click();
  return dialog;
}
async function redirectToStripe(page: Page) {
  const dialog = await selectPickup(page);
  await dialog
    .getByRole("button", { name: /^Continue to (?:Payment|Stripe)$/i })
    .click();
  await expect(page).toHaveURL(/^https:\/\/checkout\.stripe\.com\//, {
    timeout: 45000,
  });
}
test("default Stripe checkout submits the bag from the pickup step", async ({
  page,
}) => {
  // Intercept creation so this UI regression creates no orders or Sessions.
  await page.route(
    /https:\/\/[^/]*(googletagmanager|google-analytics)\.com\//,
    (route) => route.abort(),
  );
  await page.route("**/api/commerce/checkout", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Checkout verification response." }),
    }),
  );
  const dialog = await selectPickup(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-ga4", "enabled");
  await expect(page.locator('script[src*="googletagmanager"]')).toHaveCount(0);
  const pay = dialog.getByRole("button", {
    name: /^Continue to (?:Payment|Stripe)$/i,
  });
  await expect(pay).toBeEnabled();
  const submission = page.waitForRequest(
    (request) =>
      request.url().endsWith("/api/commerce/checkout") &&
      request.method() === "POST",
  );
  await pay.click();
  const input = (await submission).postDataJSON();
  expect(input.items).toEqual([
    { productId: "classic-focaccia", variantId: "square", quantity: 1 },
  ]);
  expect(input.pickupDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(input.marketingOptIn).toBe(false);
  expect(input.analytics).toBeUndefined();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Checkout verification response.",
  );
  await expect(dialog.locator(".payment-preview")).toHaveCount(0);
});
test("checkout request guards validate origin and input without an enable flag", async ({
  request,
  baseURL,
}) => {
  const invalidOrigin = await request.post("/api/commerce/checkout", {
    headers: { Origin: "https://other.example" },
    data: {},
  });
  expect(invalidOrigin.status()).toBe(403);
  expect((await invalidOrigin.json()).code).toBe("invalid_origin");
  const invalidInput = await request.post("/api/commerce/checkout", {
    headers: { Origin: baseURL ?? "http://localhost:3000" },
    data: {},
  });
  expect(invalidInput.status()).toBe(400);
  expect((await invalidInput.json()).code).toBe("invalid_input");
});
test("existing storefront through real sandbox payment returns a verified confirmation and clears the paid bag", async ({
  page,
}) => {
  await redirectToStripe(page);
  const form = await fillStripePaymentForm(page, sandboxBuyer);
  await form.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page).toHaveURL(/\/order\/success\?session_id=cs_test_/, {
    timeout: 60000,
  });
  const pending = page.getByRole("button", { name: "Check payment status" });
  if (await pending.count()) await pending.click();
  await expect(
    page.getByRole("heading", { name: "Your order is confirmed", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.getByRole("button", { name: "Open cart, 0 items", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Storage & reheating instructions" }),
  ).toBeVisible();
  await expect(
    page.getByText("salted-phase3-qa@example.com", { exact: true }),
  ).toHaveCount(0);
});
test("declined sandbox card stays unpaid and returning preserves the bag", async ({
  page,
  baseURL,
}) => {
  await redirectToStripe(page);
  const form = await fillStripePaymentForm(page, {
    ...sandboxBuyer,
    cardNumber: "4000000000000002",
  });
  await form.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(
    form.getByRole("alert").filter({ hasText: /card was declined/i }),
  ).toBeVisible({ timeout: 30000 });
  await page.goto(`${baseURL}/?checkout=cancelled`);
  await expect(
    page.getByRole("button", { name: "Open cart, 1 item", exact: true }),
  ).toBeVisible();
});
test("unverified success URL cannot display a paid confirmation", async ({
  page,
}) => {
  await page.goto("/order/success?session_id=cs_test_invented");
  await expect(
    page.getByRole("heading", { name: "Order confirmation unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByText("Your order is confirmed", { exact: true }),
  ).toHaveCount(0);
});

test("an emailed live confirmation can open the local success route", async ({
  page,
}) => {
  const href = "/order/success?session_id=cs_live_browserFixture";
  await page.route("**/api/commerce/confirmation", (route) =>
    route.fulfill({ json: { href } }),
  );
  await page.goto("/order/open#confirmation=browser-fixture");
  await expect(page).toHaveURL((url) => url.pathname + url.search === href);
});

test("checkout rejects empty carts, changed client prices and invalid webhook signatures", async ({
  request,
  baseURL,
}) => {
  const headers = { Origin: baseURL ?? "http://localhost:3000" };
  const invalid = await request.post("/api/commerce/checkout", {
    headers,
    data: {
      items: [],
      pickupDate: "2026-11-20",
      requestKey: crypto.randomUUID(),
      reviewedPrices: [],
    },
  });
  expect(invalid.status()).toBe(400);
  const availability = await request.get("/api/commerce/availability");
  expect(availability.status()).toBe(200);
  const schedule = scheduleInput.parse(await availability.json());
  const pickup = validPickupDates(
    [{ productId: "classic-focaccia", variantId: "square", quantity: 1 }],
    schedule,
  )[0];
  if (!pickup)
    throw new Error("An active QA offering and eligible Friday are required.");
  const changed = await request.post("/api/commerce/checkout", {
    headers,
    data: {
      items: [
        { productId: "classic-focaccia", variantId: "square", quantity: 1 },
      ],
      pickupDate: pickup.date,
      requestKey: crypto.randomUUID(),
      reviewedPrices: [
        { productId: "classic-focaccia", variantId: "square", unitPrice: 1 },
      ],
    },
  });
  expect(changed.status()).toBe(409);
  expect((await changed.json()).code).toBe("price_changed");
  const signature = await request.post("/api/stripe/webhook", {
    data: { id: "evt_unsigned", type: "checkout.session.completed" },
  });
  expect(signature.status()).toBe(400);
});

test("authentication-required card completes Stripe's real test challenge before confirming", async ({
  page,
}) => {
  await redirectToStripe(page);
  const form = await fillStripePaymentForm(page, {
    ...sandboxBuyer,
    cardNumber: "4000002500003155",
  });
  await form.getByRole("button", { name: "Pay", exact: true }).click();
  await expect
    .poll(
      () => page.frames().some((f) => f.name() === "stripe-challenge-frame"),
      { timeout: 30000 },
    )
    .toBe(true);
  const challenge = page
    .frames()
    .find((f) => f.name() === "stripe-challenge-frame");
  if (!challenge) throw new Error("Stripe authentication challenge missing");
  await challenge
    .getByRole("button", { name: "Complete", exact: true })
    .press("Enter");
  await expect(page).toHaveURL(/\/order\/success\?session_id=cs_test_/, {
    timeout: 60000,
  });
  await expect(
    page.getByRole("heading", { name: "Your order is confirmed", exact: true }),
  ).toBeVisible({ timeout: 30000 });
});
