import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import {
  checkoutInput,
  CommerceError,
  totalCents,
  pricesMatch,
} from "../src/commerce/validation";
import { priceCart } from "../src/commerce/catalog";
import { pickupCutoff } from "../src/commerce/pickups";
import { sessionParams } from "../src/commerce/checkout";
import { verifyWebhook, webhookFailureReason } from "../src/commerce/webhook";
import { stripeClient, stripeMode } from "../src/commerce/config";
import { checkoutSessionMode } from "../src/commerce/stripe-mode";
import { POST as stripeWebhook } from "../src/app/api/stripe/webhook/route";
const input = () => ({
  marketingOptIn: false,
  items: [{ productId: "bread", variantId: "loaf", quantity: 2 }],
  pickupDate: "2026-11-20",
  requestKey: randomUUID(),
  reviewedPrices: [{ productId: "bread", variantId: "loaf", unitPrice: 1250 }],
});
const catalog = [
  {
    _id: "product-bread",
    id: "bread",
    active: true,
    displayName: "Bread",
    variants: [{ id: "loaf", active: true, label: "Loaf", price: 1250 }],
  },
];
test("webhook diagnostics classify configuration failures without exposing error data", () => {
  assert.equal(
    webhookFailureReason(
      new Error("A dedicated order confirmation secret is required."),
    ),
    "order_confirmation_secret_missing_or_invalid",
  );
  assert.equal(
    webhookFailureReason(new Error("Transactional email is not configured.")),
    "transactional_email_not_configured",
  );
  const sensitiveError = Object.assign(
    new Error("query failed: customer@example.com whsec_private"),
    { cause: new Error("postgres://user:password@private.example/db") },
  );
  for (const error of [
    sensitiveError,
    "sk_test_private",
    null,
    { message: "private" },
  ])
    assert.equal(webhookFailureReason(error), "processing_failed");
});
test("Stripe client accepts secret and restricted keys in either mode", () => {
  const before = process.env.STRIPE_SECRET_KEY;
  try {
    for (const key of [
      undefined,
      "",
      "sk_test_",
      "pk_live_unit_only",
      "whsec_unit_only",
    ]) {
      if (key === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = key;
      assert.throws(
        () => stripeClient(),
        (error: unknown) =>
          error instanceof CommerceError &&
          error.code === "stripe_not_configured" &&
          error.status === 503,
      );
    }
    for (const [key, mode] of [
      ["sk_test_unit_only", "test"],
      ["rk_test_unit_only", "test"],
      ["sk_live_unit_only", "live"],
      ["rk_live_unit_only", "live"],
    ]) {
      process.env.STRIPE_SECRET_KEY = key;
      assert.doesNotThrow(() => stripeClient());
      assert.equal(stripeMode(), mode);
    }
  } finally {
    if (before === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = before;
  }
});
test("confirmation session IDs identify the Stripe mode and reject malformed IDs", () => {
  assert.equal(checkoutSessionMode("cs_test_A123"), "test");
  assert.equal(checkoutSessionMode("cs_live_A123"), "live");
  for (const id of [null, "cs_live_", "cs_demo_A123", "cs_live_A123&other=x"])
    assert.equal(checkoutSessionMode(id), null);
});
test("strict checkout input accepts a single valid date on any weekday and rejects invalid fields", () => {
  assert.ok(checkoutInput.safeParse(input()).success);
  assert.ok(
    checkoutInput.safeParse({ ...input(), pickupDate: "2026-11-19" }).success,
  );
  for (const invalid of [
    { ...input(), total: 1 },
    { ...input(), pickupDate: ["2026-11-19", "2026-11-20"] },
    { ...input(), pickupDate: "2026-02-30" },
    { ...input(), items: [] },
    { ...input(), items: [input().items[0], input().items[0]] },
    ...[-1, 0, 1.1, 21, Infinity, "2"].map((quantity) => ({
      ...input(),
      items: [{ ...input().items[0], quantity }],
    })),
  ])
    assert.equal(checkoutInput.safeParse(invalid).success, false);
});
test("pricing uses published catalog integer cents and rejects disabled identities", () => {
  const lines = priceCart(input(), catalog);
  assert.equal(totalCents(lines), 2500);
  assert.equal(
    pricesMatch(lines, [
      { productId: "bread", variantId: "loaf", unitPrice: 1 },
    ]),
    false,
  );
  assert.throws(() => priceCart(input(), [{ ...catalog[0], active: false }]));
  assert.throws(() =>
    priceCart(input(), [
      {
        ...catalog[0],
        variants: [{ ...catalog[0].variants[0], active: false }],
      },
    ]),
  );
  assert.throws(() =>
    priceCart(input(), [
      { ...catalog[0], variants: [{ ...catalog[0].variants[0], price: 12.5 }] },
    ]),
  );
  assert.throws(() => priceCart(input(), [catalog[0], catalog[0]]));
  assert.throws(() => totalCents([{ unitPrice: 10_000_000, quantity: 20 }]));
});
test("Wednesday cutoff uses Pacific offset across both DST transitions", () => {
  assert.equal(
    pickupCutoff("2026-03-06").toISOString(),
    "2026-03-05T07:59:59.000Z",
  );
  assert.equal(
    pickupCutoff("2026-03-13").toISOString(),
    "2026-03-12T06:59:59.000Z",
  );
  assert.equal(
    pickupCutoff("2026-10-30").toISOString(),
    "2026-10-29T06:59:59.000Z",
  );
  assert.equal(
    pickupCutoff("2026-11-06").toISOString(),
    "2026-11-05T07:59:59.000Z",
  );
});
test("Session parameters set validated prices, card payments and native customer contact collection", () => {
  const i = input();
  const params = sessionParams(
    i,
    priceCart(i, catalog),
    randomUUID(),
    new Date(Date.now() + 32 * 60_000),
    "live",
  );
  assert.equal(params.mode, "payment");
  assert.deepEqual(params.allowed_payment_method_types, ["card"]);
  assert.equal(params.wallet_options?.link?.display, "never");
  assert.equal(params.phone_number_collection?.enabled, true);
  assert.equal(params.customer_creation, "always");
  assert.equal(params.line_items?.[0].price_data?.unit_amount, 1250);
  assert.equal(params.shipping_address_collection, undefined);
  assert.equal(params.allow_promotion_codes, true);
  assert.equal(params.metadata?.pickup_date, "2026-11-20");
  assert.equal(params.metadata?.stripe_mode, "live");
  assert.equal(params.adaptive_pricing?.enabled, false);
});
test("webhook route rejects valid signatures for events in the other Stripe mode", async () => {
  const secret = "whsec_webhook_mode_unit_only";
  const beforeKey = process.env.STRIPE_SECRET_KEY;
  const beforeSecret = process.env.STRIPE_WEBHOOK_SECRET;
  try {
    process.env.STRIPE_WEBHOOK_SECRET = secret;
    for (const mode of ["test", "live"]) {
      process.env.STRIPE_SECRET_KEY = `sk_${mode}_webhook_mode_unit_only`;
      const body = JSON.stringify({
        id: "evt_mode_unit",
        object: "event",
        type: "checkout.session.completed",
        livemode: mode === "test",
      });
      const signature = stripeClient().webhooks.generateTestHeaderString({
        payload: body,
        secret,
      });
      const response = await stripeWebhook(
        new Request("https://salted.example/api/stripe/webhook", {
          method: "POST",
          body,
          headers: { "stripe-signature": signature },
        }),
      );
      assert.equal(response.status, 400);
      assert.equal(await response.text(), "Stripe mode mismatch");
    }
  } finally {
    if (beforeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = beforeKey;
    if (beforeSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = beforeSecret;
  }
});
test("Stripe signature verifier accepts signed raw bodies and rejects changed bodies and invalid/old signatures", () => {
  const before = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_test_signature_unit_only";
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const secret = "whsec_signature_unit_only";
    const body = JSON.stringify({
      id: "evt_unit",
      object: "event",
      type: "checkout.session.completed",
    });
    const signature = stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret,
    });
    assert.equal(verifyWebhook(body, signature, secret).id, "evt_unit");
    assert.throws(() => verifyWebhook(body + " ", signature, secret));
    assert.throws(() => verifyWebhook(body, "invalid", secret));
    assert.throws(() =>
      verifyWebhook(
        body,
        stripe.webhooks.generateTestHeaderString({
          payload: body,
          secret,
          timestamp: 1,
        }),
        secret,
      ),
    );
  } finally {
    if (before) process.env.STRIPE_SECRET_KEY = before;
    else delete process.env.STRIPE_SECRET_KEY;
  }
});
