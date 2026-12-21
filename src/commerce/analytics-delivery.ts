import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { withDatabase, type Database } from "../db/client";
import {
  analyticsEvents,
  checkoutAttempts,
  orderItems,
  orders,
} from "../db/schema";
import { analyticsIdentity } from "../lib/ecommerce";
import { productionAnalytics } from "../lib/analytics-policy";
import { checkoutSessionMode } from "./stripe-mode";
import {
  measurementPayload,
  purchaseItems,
  sendMeasurement,
  stripeLineTotals,
} from "./analytics-payload";
import { stripeClient } from "./config";

const paidStatuses = ["paid", "partially_refunded", "refunded"] as const;
const maxAge = 72 * 60 * 60 * 1000;
const config = () =>
  productionAnalytics() ? process.env.GA4_API_SECRET : undefined;

async function readOrder(db: Database, orderId: string) {
  const [row] = await db
    .select({
      order: {
        id: orders.id,
        paymentStatus: orders.paymentStatus,
        paidAt: orders.paidAt,
        stripeCheckoutSessionId: orders.stripeCheckoutSessionId,
        stripePaymentIntentId: orders.stripePaymentIntentId,
        subtotalCents: orders.subtotalCents,
        totalCents: orders.totalCents,
        analyticsCoupon: orders.analyticsCoupon,
      },
      identity: checkoutAttempts.analyticsIdentity,
    })
    .from(orders)
    .innerJoin(checkoutAttempts, eq(orders.id, checkoutAttempts.orderId))
    .where(eq(orders.id, orderId));
  const identity = analyticsIdentity.safeParse(row?.identity);
  if (
    !row ||
    !identity.success ||
    !row.order.paidAt ||
    checkoutSessionMode(row.order.stripeCheckoutSessionId) !== "live" ||
    row.order.paymentStatus === "pending"
  )
    return;
  return { order: row.order, identity: identity.data };
}

export async function stagePurchase(
  db: Database,
  orderId: string,
  stripe?: Stripe,
) {
  const row = await readOrder(db, orderId);
  if (!row) return false;
  const key = `purchase:${orderId}`;
  const [existing] = await db
    .select({ key: analyticsEvents.key })
    .from(analyticsEvents)
    .where(eq(analyticsEvents.key, key));
  if (existing) return true;
  let occurredAt = row.order.paidAt!;
  if (stripe && row.order.stripePaymentIntentId) {
    const intent = await stripe.paymentIntents.retrieve(
      row.order.stripePaymentIntentId,
      { expand: ["latest_charge"] },
    );
    const charge = intent.latest_charge;
    if (
      intent.id !== row.order.stripePaymentIntentId ||
      !intent.livemode ||
      intent.status !== "succeeded" ||
      intent.currency !== "usd" ||
      intent.amount_received !== row.order.totalCents ||
      !charge ||
      typeof charge === "string" ||
      !charge.livemode ||
      charge.currency !== "usd" ||
      !charge.paid ||
      !charge.captured ||
      charge.amount_captured !== row.order.totalCents
    )
      throw new Error("Unverified analytics charge");
    occurredAt = new Date(charge.created * 1000);
  }
  await db
    .insert(analyticsEvents)
    .values({
      key,
      name: "purchase",
      orderId,
      occurredAt,
      valueCents: row.order.totalCents,
    })
    .onConflictDoNothing();
  return true;
}

// Refunds are enumerated from Stripe rather than inferred from cumulative charge
// totals. A pending or failed refund never results in a GA4 refund event.
export async function stageRefunds(
  db: Database,
  orderId: string,
  refunds: Pick<
    Stripe.Refund,
    "id" | "status" | "amount" | "currency" | "payment_intent" | "created"
  >[],
) {
  const row = await readOrder(db, orderId);
  if (!row || !row.order.stripePaymentIntentId) return;
  await db.transaction(async (tx) => {
    await tx
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update");
    const existing = await tx
      .select()
      .from(analyticsEvents)
      .where(
        and(
          eq(analyticsEvents.orderId, orderId),
          eq(analyticsEvents.name, "refund"),
        ),
      );
    let refunded = existing.reduce((sum, e) => sum + e.valueCents, 0);
    const keys = new Set(existing.map((e) => e.key));
    for (const refund of refunds) {
      const intent =
        typeof refund.payment_intent === "string"
          ? refund.payment_intent
          : refund.payment_intent?.id;
      const key = `refund:${refund.id}`;
      if (refund.status !== "succeeded" || keys.has(key)) continue;
      if (
        intent !== row.order.stripePaymentIntentId ||
        refund.currency !== "usd" ||
        !Number.isSafeInteger(refund.amount) ||
        refund.amount <= 0 ||
        refunded + refund.amount > row.order.totalCents ||
        !/^re_[a-zA-Z0-9]+$/.test(refund.id) ||
        !Number.isSafeInteger(refund.created) ||
        refund.created <= 0
      )
        throw new Error("Invalid analytics refund");
      await tx.insert(analyticsEvents).values({
        key,
        name: "refund",
        orderId,
        occurredAt: new Date(refund.created * 1000),
        valueCents: refund.amount,
      });
      keys.add(key);
      refunded += refund.amount;
    }
  });
}

// One active claimant per event. Purchase retries use the same transaction ID.
// A crashed/uncertain refund is held for operator review to avoid double revenue loss.
export async function deliverAnalyticsEvent(
  db: Database,
  key: string,
  secret: string,
  request = fetch,
  stripe?: Stripe,
) {
  const leaseId = randomUUID();
  const event = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(analyticsEvents)
      .where(eq(analyticsEvents.key, key))
      .for("update");
    if (!row || row.status === "sent" || row.status === "review") return;
    const now = new Date();
    if (row.status === "sending" && row.leaseUntil && row.leaseUntil > now)
      return;
    if (
      now.getTime() - row.occurredAt.getTime() >= maxAge ||
      (row.status === "sending" && row.name === "refund")
    ) {
      await tx
        .update(analyticsEvents)
        .set({
          status: "review",
          leaseId: null,
          leaseUntil: null,
          updatedAt: now,
        })
        .where(eq(analyticsEvents.key, key));
      return;
    }
    if (row.name === "refund") {
      const [purchase] = await tx
        .select({ status: analyticsEvents.status })
        .from(analyticsEvents)
        .where(eq(analyticsEvents.key, `purchase:${row.orderId}`));
      if (purchase?.status !== "sent") return;
    }
    await tx
      .update(analyticsEvents)
      .set({
        status: "sending",
        leaseId,
        leaseUntil: new Date(now.getTime() + 60_000),
        updatedAt: now,
      })
      .where(eq(analyticsEvents.key, key));
    return row;
  });
  if (!event) return;
  let status: "sent" | "pending" | "review" = "review";
  try {
    const row = await readOrder(db, event.orderId);
    if (row) {
      const lines = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, event.orderId));
      let items;
      if (
        event.name === "purchase" ||
        event.valueCents === row.order.totalCents
      ) {
        let lineTotals;
        if (
          row.order.totalCents > 0 &&
          row.order.totalCents < row.order.subtotalCents
        ) {
          if (!stripe || !row.order.stripeCheckoutSessionId)
            throw new Error("Stripe allocations unavailable");
          const stripeLines: Stripe.LineItem[] = [];
          for await (const line of stripe.checkout.sessions.listLineItems(
            row.order.stripeCheckoutSessionId,
            { limit: 100 },
          ))
            stripeLines.push(line);
          lineTotals = stripeLineTotals(
            lines,
            stripeLines,
            row.order.totalCents,
          );
        }
        items = purchaseItems(lines, row.order.totalCents, lineTotals);
      }
      const payload = measurementPayload({
        orderId: event.orderId,
        name: event.name,
        valueCents: event.valueCents,
        occurredAt: event.occurredAt,
        identity: row.identity,
        coupon: row.order.analyticsCoupon,
        refundReference:
          event.name === "refund"
            ? createHash("sha256").update(event.key).digest("hex")
            : undefined,
        items,
      });
      status = await sendMeasurement(payload, secret, request);
    }
  } catch {
    status = "pending";
  }
  await db
    .update(analyticsEvents)
    .set({
      status,
      leaseId: null,
      leaseUntil: null,
      sentAt: status === "sent" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(
      and(eq(analyticsEvents.key, key), eq(analyticsEvents.leaseId, leaseId)),
    );
  return status;
}

async function syncOrder(
  db: Database,
  orderId: string,
  secret: string,
  stripe: Stripe,
  checkRefunds: boolean,
) {
  if (!(await stagePurchase(db, orderId, stripe))) return;
  await deliverAnalyticsEvent(db, `purchase:${orderId}`, secret, fetch, stripe);
  const row = await readOrder(db, orderId);
  if (checkRefunds && row?.order.stripePaymentIntentId) {
    const refunds: Stripe.Refund[] = [];
    for await (const refund of stripe.refunds.list({
      payment_intent: row.order.stripePaymentIntentId,
      limit: 100,
    }))
      refunds.push(refund);
    await stageRefunds(db, orderId, refunds);
  }
  const pending = await db
    .select({ key: analyticsEvents.key })
    .from(analyticsEvents)
    .where(
      and(
        eq(analyticsEvents.orderId, orderId),
        eq(analyticsEvents.name, "refund"),
        inArray(analyticsEvents.status, ["pending", "sending"]),
      ),
    )
    .orderBy(analyticsEvents.occurredAt)
    .limit(5);
  for (const event of pending)
    await deliverAnalyticsEvent(db, event.key, secret, fetch, stripe);
}

// The order commits before this best-effort side effect. Reconciliation can
// recreate any missing purchase/refund records from durable authoritative state.
export async function deliverPaymentAnalytics(
  reference: { sessionId: string } | { intentId: string },
  checkRefunds = false,
) {
  const secret = config();
  if (!secret) return;
  try {
    await withDatabase(async (db) => {
      const [order] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(
          "sessionId" in reference
            ? eq(orders.stripeCheckoutSessionId, reference.sessionId)
            : eq(orders.stripePaymentIntentId, reference.intentId),
        );
      if (order)
        await syncOrder(db, order.id, secret, stripeClient(), checkRefunds);
    });
  } catch {
    console.warn("GA4 ecommerce delivery deferred to reconciliation.");
  }
}

export async function reconcileAnalytics() {
  const secret = config();
  if (!secret) return { enabled: false, failed: 0, pending: 0, review: 0 };
  let failed = 0;
  try {
    return await withDatabase(async (db) => {
      const candidates = await db
        .select({ id: orders.id })
        .from(orders)
        .innerJoin(checkoutAttempts, eq(orders.id, checkoutAttempts.orderId))
        .where(
          and(
            inArray(orders.paymentStatus, [...paidStatuses]),
            isNotNull(orders.paidAt),
            isNotNull(checkoutAttempts.analyticsIdentity),
            sql`${orders.stripeCheckoutSessionId} like 'cs_live_%'`,
          ),
        )
        .orderBy(
          sql`exists (select 1 from ${analyticsEvents} where ${analyticsEvents.orderId} = ${orders.id} and ${analyticsEvents.status} in ('pending','sending')) desc`,
          sql`${orders.analyticsCheckedAt} asc nulls first`,
        )
        .limit(50);
      const stripe = stripeClient();
      for (const order of candidates) {
        try {
          await syncOrder(db, order.id, secret, stripe, true);
        } catch {
          failed++;
        }
        await db
          .update(orders)
          .set({ analyticsCheckedAt: new Date() })
          .where(eq(orders.id, order.id));
      }
      const counts = await db
        .select({
          status: analyticsEvents.status,
          count: sql<number>`count(*)::int`,
        })
        .from(analyticsEvents)
        .groupBy(analyticsEvents.status);
      const count = (status: string) =>
        counts.find((c) => c.status === status)?.count ?? 0;
      return {
        enabled: true,
        failed,
        pending: count("pending") + count("sending"),
        review: count("review"),
      };
    });
  } catch {
    return { enabled: true, failed: failed + 1, pending: 0, review: 0 };
  }
}
