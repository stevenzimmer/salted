import type Stripe from "stripe";
import { GA4_MEASUREMENT_ID } from "../lib/analytics-policy";
import type { AnalyticsIdentity, EcommerceItem } from "../lib/ecommerce";
import type { orderItems } from "../db/schema";

type Snapshot = Pick<
  typeof orderItems.$inferSelect,
  | "productId"
  | "variantId"
  | "productNameSnapshot"
  | "categorySnapshot"
  | "unitPriceCents"
  | "quantity"
>;

export function stripeLineTotals(
  lines: Snapshot[],
  stripeLines: Pick<
    Stripe.LineItem,
    | "metadata"
    | "quantity"
    | "amount_subtotal"
    | "amount_total"
    | "amount_discount"
    | "amount_tax"
    | "currency"
  >[],
  totalCents: number,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const stripeLine of stripeLines) {
    const product = stripeLine.metadata?.product_id;
    const variant = stripeLine.metadata?.variant_id;
    const key = `${product}:${variant}`;
    const snapshot = lines.find(
      (l) => l.productId === product && l.variantId === variant,
    );
    if (
      !snapshot ||
      totals.has(key) ||
      stripeLine.currency !== "usd" ||
      stripeLine.quantity !== snapshot.quantity ||
      stripeLine.amount_subtotal !==
        snapshot.quantity * snapshot.unitPriceCents ||
      stripeLine.amount_tax !== 0 ||
      !Number.isSafeInteger(stripeLine.amount_discount) ||
      stripeLine.amount_discount < 0 ||
      stripeLine.amount_total !==
        stripeLine.amount_subtotal - stripeLine.amount_discount ||
      stripeLine.amount_total < 0
    )
      throw new Error("Invalid analytics line allocation");
    totals.set(key, stripeLine.amount_total);
  }
  if (
    totals.size !== lines.length ||
    [...totals.values()].reduce((sum, n) => sum + n, 0) !== totalCents
  )
    throw new Error("Invalid analytics allocation total");
  return totals;
}

// Use verified Stripe line discounts. Split units when the discounted line
// total is not evenly divisible by its quantity, preserving every cent.
export function purchaseItems(
  lines: Snapshot[],
  totalCents: number,
  lineTotals?: Map<string, number>,
): EcommerceItem[] {
  const subtotal = lines.reduce(
    (sum, l) => sum + l.unitPriceCents * l.quantity,
    0,
  );
  if (
    !subtotal ||
    totalCents < 0 ||
    totalCents > subtotal ||
    (totalCents !== subtotal && totalCents !== 0 && !lineTotals)
  )
    throw new Error("Invalid analytics order total");
  return lines.flatMap((line) => {
    const net =
      lineTotals?.get(`${line.productId}:${line.variantId}`) ??
      (totalCents === 0 ? 0 : line.unitPriceCents * line.quantity);
    const unit = Math.floor(net / line.quantity);
    const remainder = net % line.quantity;
    const item = (price: number, quantity: number): EcommerceItem => ({
      item_id: line.productId,
      item_name: line.productNameSnapshot,
      item_variant: line.variantId,
      ...(line.categorySnapshot
        ? { item_category: line.categorySnapshot }
        : {}),
      price: price / 100,
      quantity,
      ...(line.unitPriceCents !== price
        ? { discount: (line.unitPriceCents - price) / 100 }
        : {}),
    });
    return [
      item(unit, line.quantity - remainder),
      ...(remainder ? [item(unit + 1, remainder)] : []),
    ];
  });
}

export function measurementPayload(input: {
  orderId: string;
  name: "purchase" | "refund";
  valueCents: number;
  occurredAt: Date;
  identity: AnalyticsIdentity;
  coupon?: string | null;
  refundReference?: string;
  items?: EcommerceItem[];
}) {
  return {
    client_id: input.identity.clientId,
    timestamp_micros: input.occurredAt.getTime() * 1000,
    consent: { ad_user_data: "DENIED", ad_personalization: "DENIED" },
    events: [
      {
        name: input.name,
        params: {
          transaction_id: input.orderId,
          currency: "USD",
          value: input.valueCents / 100,
          tax: 0,
          shipping: 0,
          ...(input.coupon ? { coupon: input.coupon } : {}),
          ...(input.name === "refund" && input.refundReference
            ? { refund_reference: input.refundReference }
            : {}),
          ...(input.identity.sessionId && input.name === "purchase"
            ? { session_id: input.identity.sessionId }
            : {}),
          ...(input.items ? { items: input.items } : {}),
        },
      },
    ],
  };
}

// Google accepts HTTP requests without guaranteeing processing. An ambiguous
// refund cannot be blindly replayed because GA4 only deduplicates purchases.
export async function sendMeasurement(
  payload: ReturnType<typeof measurementPayload>,
  secret: string,
  request = fetch,
): Promise<"sent" | "pending" | "review"> {
  const purchase = payload.events[0].name === "purchase";
  try {
    const url = new URL("https://www.google-analytics.com/mp/collect");
    url.searchParams.set("measurement_id", GA4_MEASUREMENT_ID);
    url.searchParams.set("api_secret", secret);
    const response = await request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000),
      redirect: "error",
    });
    if (response.ok) return "sent";
    if (response.status === 429) return "pending";
    if (response.status >= 500 && purchase) return "pending";
    return "review";
  } catch {
    return purchase ? "pending" : "review";
  }
}
