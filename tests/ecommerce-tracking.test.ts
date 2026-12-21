import test from "node:test";
import assert from "node:assert/strict";
import {
  measurementPayload,
  purchaseItems,
  sendMeasurement,
  stripeLineTotals,
} from "../src/commerce/analytics-payload";
import { analyticsIdentity } from "../src/lib/ecommerce";

const lines = [
  {
    productId: "classic",
    variantId: "square",
    categorySnapshot: "focaccia",
    productNameSnapshot: "Classic",
    unitPriceCents: 1500,
    quantity: 3,
  },
  {
    productId: "pesto",
    variantId: "round",
    categorySnapshot: "focaccia",
    productNameSnapshot: "Pesto",
    unitPriceCents: 999,
    quantity: 2,
  },
];
const stripeLines = [
  {
    metadata: { product_id: "classic", variant_id: "square" },
    quantity: 3,
    amount_subtotal: 4500,
    amount_total: 4001,
    amount_discount: 499,
    amount_tax: 0,
    currency: "usd",
  },
  {
    metadata: { product_id: "pesto", variant_id: "round" },
    quantity: 2,
    amount_subtotal: 1998,
    amount_total: 1778,
    amount_discount: 220,
    amount_tax: 0,
    currency: "usd",
  },
];
const input = {
  orderId: "00000000-0000-4000-8000-000000000001",
  occurredAt: new Date("2026-12-20T12:00:00Z"),
  identity: { clientId: "123456.1700000000", sessionId: 1700000001 },
  coupon: "promo_123",
};
const cents = (items: ReturnType<typeof purchaseItems>) =>
  items.reduce((n, i) => n + Math.round(i.price! * 100) * i.quantity, 0);

test("Stripe allocations reconcile all product, variant and unit prices to the exact event value", () => {
  const allocations = stripeLineTotals(lines, stripeLines, 5779);
  const items = purchaseItems(lines, 5779, allocations);
  assert.equal(cents(items), 5779);
  assert.equal(
    items.reduce((n, i) => n + i.quantity, 0),
    5,
  );
  assert.equal(
    items.reduce(
      (n, i) => n + Math.round((i.discount ?? 0) * 100) * i.quantity,
      0,
    ),
    719,
  );
  assert.equal(
    items.find((i) => i.item_id === "classic")?.item_category,
    "focaccia",
  );
  assert.equal(cents(purchaseItems(lines, 6498)), 6498);
  assert.equal(cents(purchaseItems(lines, 0)), 0);
  assert.throws(() => stripeLineTotals(lines, stripeLines, 5780));
  assert.throws(() => stripeLineTotals(lines, stripeLines.slice(1), 5779));
});
test("Measurement Protocol payload uses approved identifiers and no order/contact data", () => {
  const payload = measurementPayload({
    ...input,
    name: "purchase",
    valueCents: 5779,
    items: purchaseItems(
      lines,
      5779,
      stripeLineTotals(lines, stripeLines, 5779),
    ),
  });
  assert.equal(payload.client_id, input.identity.clientId);
  assert.equal(payload.timestamp_micros, input.occurredAt.getTime() * 1000);
  assert.equal(payload.events[0].name, "purchase");
  assert.deepEqual(
    { ...payload.events[0].params, items: undefined },
    {
      transaction_id: input.orderId,
      currency: "USD",
      value: 57.79,
      tax: 0,
      shipping: 0,
      coupon: "promo_123",
      session_id: 1700000001,
      items: undefined,
    },
  );
  assert.deepEqual(payload.consent, {
    ad_user_data: "DENIED",
    ad_personalization: "DENIED",
  });
  assert.equal(
    analyticsIdentity.safeParse({ clientId: "buyer@example.com" }).success,
    false,
  );
  assert.equal(
    analyticsIdentity.safeParse({
      clientId: input.identity.clientId,
      email: "buyer@example.com",
    }).success,
    false,
  );
});
test("free purchases and full and partial refunds have positive/zero reconciled values", () => {
  const free = measurementPayload({
    ...input,
    name: "purchase",
    valueCents: 0,
    items: purchaseItems(lines, 0),
  });
  assert.equal(free.events[0].params.value, 0);
  const full = measurementPayload({
    ...input,
    name: "refund",
    valueCents: 6498,
    items: purchaseItems(lines, 6498),
  });
  assert.equal(full.events[0].params.value, 64.98);
  assert.equal(full.events[0].params.session_id, undefined);
  const partial = measurementPayload({
    ...input,
    name: "refund",
    valueCents: 123,
  });
  assert.equal(partial.events[0].params.value, 1.23);
  assert.equal(partial.events[0].params.items, undefined);
});
test("mock delivery classifies receipt, temporary errors and ambiguous refund failures", async () => {
  const purchase = measurementPayload({
    ...input,
    name: "purchase",
    valueCents: 6498,
    items: purchaseItems(lines, 6498),
  });
  const refund = measurementPayload({
    ...input,
    name: "refund",
    valueCents: 100,
  });
  const request: typeof fetch = async (url, options) => {
    assert.equal(new URL(String(url)).pathname, "/mp/collect");
    assert.equal(
      new URL(String(url)).searchParams.get("measurement_id"),
      "G-FF1JFYJLTV",
    );
    assert.deepEqual(JSON.parse(String(options?.body)), purchase);
    return new Response(null, { status: 204 });
  };
  assert.equal(await sendMeasurement(purchase, "test-secret", request), "sent");
  assert.equal(
    await sendMeasurement(
      purchase,
      "test-secret",
      async () => new Response(null, { status: 503 }),
    ),
    "pending",
  );
  assert.equal(
    await sendMeasurement(
      refund,
      "test-secret",
      async () => new Response(null, { status: 429 }),
    ),
    "pending",
  );
  assert.equal(
    await sendMeasurement(refund, "test-secret", async () => {
      throw new Error("unknown outcome");
    }),
    "review",
  );
  assert.equal(
    await sendMeasurement(purchase, "test-secret", async () => {
      throw new Error("network");
    }),
    "pending",
  );
});
