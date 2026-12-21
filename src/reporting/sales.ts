import { pickupConfig } from "../data/pickup-config";
import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  orders as o,
  checkoutAttempts as a,
  orderItems as i,
  pickupDates as p,
} from "../db/schema";
import type { Database } from "../db/client";
import { checkoutSessionMode, type StripeMode } from "../commerce/stripe-mode";
import { checkoutTotal } from "../commerce/checkout-payment";
import {
  verify,
  boundedMap,
  storefrontTagged,
  readActivity,
  type Reader,
  type Movement,
} from "./stripe-activity";
import type { Sales } from "./summary";
import type { Period } from "./period";

const sessionInput = z.object({
  id: z.string(),
  livemode: z.boolean(),
  mode: z.literal("payment"),
  status: z.literal("complete"),
  payment_status: z.literal("paid"),
  currency: z.literal("usd"),
  amount_total: z.int().positive(),
  amount_subtotal: z.int().positive(),
  total_details: z.object({
    amount_discount: z.int().nonnegative(),
    amount_shipping: z.int().nullable(),
    amount_tax: z.int(),
  }),
  payment_intent: z.union([
    z.string(),
    z.object({ id: z.string() }).transform((x) => x.id),
  ]),
  client_reference_id: z.string(),
  metadata: z.record(z.string(), z.string()),
});
async function loadOrders(db: Database, intents: string[]) {
  if (!intents.length) return [];
  return db
    .select({
      id: o.id,
      intent: o.stripePaymentIntentId,
      session: o.stripeCheckoutSessionId,
      payment: o.paymentStatus,
      currency: o.currency,
      total: o.totalCents,
      subtotal: o.subtotalCents,
      pickup: p.date,
      timezone: p.timezone,
      attempt: a.id,
      status: a.status,
      attemptSession: a.stripeCheckoutSessionId,
      promotions: sql<boolean>`coalesce(${a.stripeParams}->'allow_promotion_codes' = 'true'::jsonb, false)`,
      tags: sql<unknown>`${a.stripeParams}->'metadata'`,
    })
    .from(o)
    .leftJoin(a, eq(o.id, a.orderId))
    .leftJoin(p, eq(o.pickupDateId, p.id))
    .where(inArray(o.stripePaymentIntentId, intents));
}
type Order = Awaited<ReturnType<typeof loadOrders>>[number];
export async function matchSales(
  db: Database,
  movements: Movement[],
  reader: Reader,
  mode: StripeMode,
  signal: AbortSignal,
): Promise<Sales> {
  const orders = await loadOrders(db, [
    ...new Set(movements.map((m) => m.intent)),
  ]);
  const byIntent = new Map(orders.map((o) => [o.intent, o]));
  verify(byIntent.size === orders.length);
  const matched = new Map<string, Order>();
  const captures = new Map<string, Movement>();
  let refunds = 0,
    returned = 0;
  for (const m of movements) {
    const order = byIntent.get(m.intent);
    if (!order) {
      verify(!storefrontTagged(m.tags));
      continue;
    }
    verify(
      order.attempt &&
        order.status === "paid" &&
        order.session &&
        order.session === order.attemptSession &&
        checkoutSessionMode(order.session) === mode,
    );
    verify(
      ["paid", "refunded", "partially_refunded"].includes(order.payment) &&
        order.currency === "usd" &&
        order.total > 0 &&
        order.total === m.captured,
    );
    verify(
      order.timezone === pickupConfig.timezone &&
        z.iso.date().safeParse(order.pickup).success,
    );
    for (const tags of [
      ...m.tags,
      z.record(z.string(), z.string()).parse(order.tags ?? {}),
    ])
      checkTags(order, tags, mode);
    matched.set(order.id, order);
    if (m.kind === "payment") {
      verify(!captures.has(order.id) && order.total === m.amount);
      captures.set(order.id, m);
    } else if (m.kind === "refund" && m.amount < 0) refunds -= m.amount;
    else if (m.kind === "returned" && m.amount > 0) returned += m.amount;
    else throw Error("Unclassified posting");
  }
  const lines = matched.size
    ? await db
        .select({
          orderId: i.orderId,
          productId: i.productId,
          variantId: i.variantId,
          name: i.productNameSnapshot,
          size: i.variantNameSnapshot,
          quantity: i.quantity,
          price: i.unitPriceCents,
          total: i.lineTotalCents,
        })
        .from(i)
        .where(inArray(i.orderId, [...matched.keys()]))
    : [];
  const grouped = Map.groupBy(lines, (l) => l.orderId);
  const result: Sales = { orders: [], refunds, returned };
  await boundedMap([...matched.values()], async (order) => {
    signal.throwIfAborted();
    verify(order.session && order.pickup);
    const items = grouped.get(order.id);
    verify(
      items?.length &&
        items.every(
          (l) => l.quantity > 0 && l.price * l.quantity === l.total,
        ) &&
        items.reduce((sum, l) => sum + l.total, 0) === order.subtotal,
    );
    const session = sessionInput.parse(await reader.session(order.session));
    verify(
      session.id === order.session &&
        session.livemode === (mode === "live") &&
        session.client_reference_id === order.id &&
        session.payment_intent === order.intent,
    );
    checkTags(order, session.metadata, mode);
    verify(
      session.metadata.order_id === order.id &&
        session.metadata.checkout_attempt_id === order.attempt,
    );
    verify(
      checkoutTotal(session, order.subtotal, order.promotions) === order.total,
    );
    const capture = captures.get(order.id);
    if (capture)
      result.orders.push({
        id: order.id,
        pickup: order.pickup,
        posted: capture.created,
        amount: capture.amount,
        lines: items,
      });
  });
  return result;
}
function checkTags(
  order: Order,
  tags: Record<string, string>,
  mode: StripeMode,
) {
  for (const [key, value] of Object.entries({
    order_id: order.id,
    checkout_attempt_id: order.attempt,
    pickup_date: order.pickup,
    stripe_mode: mode,
  })) {
    verify(!(key in tags) || tags[key] === value);
  }
}
export async function salesFor(
  db: Database,
  reader: Reader,
  account: string,
  mode: StripeMode,
  range: Period,
  signal: AbortSignal,
) {
  return matchSales(
    db,
    await readActivity(reader, account, mode, range, signal),
    reader,
    mode,
    signal,
  );
}
