import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { withDatabase, type Database } from "../src/db/client";
import {
  monthlyOwnerReports as reports,
  checkoutAttempts,
  orders,
  orderItems,
  pickupDates,
} from "../src/db/schema";
import { deliver } from "../src/reporting/delivery";
import { buildReport, mailbox, origin } from "../src/reporting/build";
import { matchSales } from "../src/reporting/sales";
import type { Reader, Movement } from "../src/reporting/stripe-activity";
import { sampleReport } from "../scripts/monthly-fixture";
import { period } from "../src/reporting/period";
import { summarize } from "../src/reporting/summary";

const qa = process.env.TEST_DATABASE_URL,
  app = process.env.DATABASE_URL;
if (
  !qa ||
  !app ||
  new URL(qa).hostname.replace("-pooler.", ".") ===
    new URL(app).hostname.replace("-pooler.", ".")
)
  throw Error("Separate QA database required");
const database = <T>(fn: (db: Database) => Promise<T>) => withDatabase(fn, qa);
const month = "2097-12",
  range = period(month),
  now = new Date("2098-01-01T16:00Z");
const where = eq(reports.month, range.start);
const payload = {
  from: mailbox,
  to: mailbox,
  replyTo: mailbox,
  subject: "Fixture",
  html: "<p>Frozen</p>",
  text: "Frozen",
};
const build = async () => ({
  aggregate: {
    ...sampleReport(),
    period: range,
    prior: null,
    pickups: {
      dates: 1,
      leaders: ["2097-12-05"],
      inside: 70,
      outside: 0,
      maximum: 70,
    },
    channels: {
      ga: { reason: "disabled" as const },
      search: { reason: "disabled" as const },
    },
  },
  payload,
});
Object.assign(process.env, {
  VERCEL_ENV: "production",
  NEXT_PUBLIC_SITE_URL: origin,
  MONTHLY_OWNER_REPORT_ENABLED: "true",
  ORDER_NOTIFICATION_EMAIL: mailbox,
  EMAIL_FROM: mailbox,
  RESEND_API_KEY: "mock",
  STRIPE_REPORTING_ACCOUNT_ID: "acct_fixture",
  ADMIN_STRIPE_READ_KEY: ["rk", "live", "fixture"].join("_"),
});
async function fixture(fn: (db: Database) => Promise<void>) {
  await database(async (db) => {
    // A pre-existing report must survive even in QA.
    const [row] = await db
      .insert(reports)
      .values({ month: range.start, schemaVersion: 1 })
      .returning();
    try {
      await fn(db);
    } finally {
      await db.delete(reports).where(eq(reports.id, row.id));
    }
  });
}
test("concurrent workers, ambiguous acceptance and frozen retry", () =>
  fixture(async (db) => {
    let calls = 0;
    const send = async (data: typeof payload, key: string) => {
      assert.deepEqual(data, payload);
      assert.equal(key, "salted-owner-month/" + month);
      calls++;
      throw Error("lost response");
    };
    const results = await Promise.all(
      [1, 2].map(() =>
        deliver(db, month, now, {
          build,
          send: async (...args) => {
            await new Promise((r) => setTimeout(r, 150));
            return send(...args);
          },
        }),
      ),
    );
    assert.deepEqual(results.sort(), ["failed", "skipped"]);
    assert.equal(calls, 1);
    const retry = () =>
      deliver(db, month, now, {
        build: async () => {
          throw Error("must not rebuild");
        },
        send: async (data, key) => {
          assert.deepEqual(data, payload);
          assert.equal(key, "salted-owner-month/" + month);
          calls++;
          return randomUUID();
        },
      });
    assert.equal(await retry(), "accepted");
    assert.equal(await retry(), "skipped");
    assert.equal(calls, 2);
    const [saved] = await db.select().from(reports).where(where);
    assert.equal(saved.attempts, 2);
    assert.ok(saved.acceptedAt && saved.providerId);
  }));
test("build failures release the lease, ambiguity expires into permanent review", () =>
  fixture(async (db) => {
    let calls = 0;
    const send = async () => {
      calls++;
      throw Error("timeout");
    };
    assert.equal(
      await deliver(db, month, now, {
        build: async () => {
          throw Error("source");
        },
        send,
      }),
      "failed",
    );
    const [saved] = await db.select().from(reports).where(where);
    assert.equal(saved.firstAttemptAt, null);
    assert.equal(saved.leaseId, null);
    assert.equal(await deliver(db, month, now, { build, send }), "failed");
    await db
      .update(reports)
      .set({ firstAttemptAt: sql`now()-interval '23 hours'` })
      .where(where);
    for (let n = 0; n < 2; n++)
      assert.equal(await deliver(db, month, now, { build, send }), "review");
    assert.equal(calls, 1);
  }));
test("lease takeover prevents a stale builder from sending or overwriting success", () =>
  fixture(async (db) => {
    let calls = 0;
    const send = async () => {
      calls++;
      return randomUUID();
    };
    const result = await deliver(db, month, now, {
      send,
      build: async () => {
        await db
          .update(reports)
          .set({ leaseUntil: sql`now()-interval '1 second'` })
          .where(where);
        assert.equal(
          await deliver(db, month, now, { build, send }),
          "accepted",
        );
        return build();
      },
    });
    assert.equal(result, "failed");
    assert.equal(calls, 1);
    assert.equal(
      (await db.select().from(reports).where(where))[0].state,
      "accepted",
    );
  }));
test("stored recipient changes block retries", () =>
  fixture(async (db) => {
    const send = async () => {
      throw Error("timeout");
    };
    await deliver(db, month, now, { build, send });
    await db
      .update(reports)
      .set({ payload: { ...payload, to: "wrong@example.org" } })
      .where(where);
    assert.equal(await deliver(db, month, now, { build, send }), "review");
  }));

test("saved discounted multi-line order reconciles across refunds and calendar changes", () =>
  database(async (db) => {
    const orderId = randomUUID(),
      attempt = randomUUID(),
      intent = "pi_" + orderId,
      session = "cs_live_" + orderId.replaceAll("-", "");
    const day = "2097-12-15";
    const tags = {
      order_id: orderId,
      checkout_attempt_id: attempt,
      pickup_date: day,
      stripe_mode: "live",
    };
    const [pickup] = await db
      .insert(pickupDates)
      .values({
        date: day,
        startTime: "14:00",
        endTime: "18:00",
        cutoffAt: now,
        enabled: false,
      })
      .returning();
    try {
      await db.insert(orders).values({
        id: orderId,
        orderNumber: orderId,
        pickupDateId: pickup.id,
        ownerHash: "fixture",
        subtotalCents: 3000,
        totalCents: 2500,
        stripePaymentIntentId: intent,
        stripeCheckoutSessionId: session,
        paymentStatus: "refunded",
        orderStatus: "fulfilled",
      });
      await db.insert(checkoutAttempts).values({
        id: attempt,
        orderId,
        ownerHash: "fixture",
        requestKey: attempt,
        fingerprint: "fixture",
        expiresAt: now,
        status: "paid",
        stripeParams: { allow_promotion_codes: true, metadata: tags },
        stripeCheckoutSessionId: session,
      });
      await db.insert(orderItems).values(
        [1, 2].map((quantity) => ({
          quantity,
          unitPriceCents: 1000,
          orderId,
          productId: "bread",
          variantId: String(quantity),
          productNameSnapshot: "Bread",
          variantNameSnapshot: "Size " + quantity,
          lineTotalCents: 1000 * quantity,
        })),
      );
      const unused = async () => {
        throw Error("unexpected");
      };
      const reader: Reader = {
        account: unused,
        balance: unused,
        list: unused,
        charge: unused,
        intent: unused,
        refund: unused,
        session: async () => ({
          id: session,
          mode: "payment",
          livemode: true,
          currency: "usd",
          status: "complete",
          payment_status: "paid",
          amount_total: 2500,
          amount_subtotal: 3000,
          total_details: {
            amount_discount: 500,
            amount_shipping: 0,
            amount_tax: 0,
          },
          metadata: tags,
          payment_intent: intent,
          client_reference_id: orderId,
        }),
      };
      const charge: Movement = {
        kind: "payment",
        amount: 2500,
        intent,
        id: "txn",
        created: range.gte,
        captured: 2500,
        tags: [tags],
      };
      const refund: Movement = {
        ...charge,
        id: "r",
        kind: "refund",
        amount: -500,
      };
      const match = (...data: Movement[]) =>
        matchSales(db, data, reader, "live", new AbortController().signal);
      const report = summarize(
        range,
        await match(charge, refund, { ...refund, id: "r2", amount: -2000 }),
        now,
      ).report;
      assert.equal(report.net, 0);
      assert.equal(report.paidOrders, 1);
      assert.equal(report.items, 3);
      assert.deepEqual(report.pickups.leaders, [day]);
      assert.equal((await match(refund)).orders.length, 0);
      const unrelated = { ...charge, intent: "pi_unrelated", tags: [{}] };
      assert.deepEqual(await match(unrelated), {
        orders: [],
        refunds: 0,
        returned: 0,
      });
      await assert.rejects(
        match({ ...charge, kind: "unclassified", tags: [{}] }),
      );
      process.env.REPORTING_FIRST_FULL_MONTH = "2097-11";
      const sources = {
        reader: {
          ...reader,
          account: async () => ({ id: "acct_fixture" }),
          balance: async () => ({ livemode: true }),
          list: async ({ created }: { created: { gte: number } }) => {
            if (created.gte !== range.gte) throw Error("baseline unavailable");
            return {
              has_more: false,
              data: [
                {
                  id: "txn",
                  source: "ch_1",
                  type: "charge",
                  reporting_category: "charge",
                  amount: 2500,
                  currency: "usd",
                  created: range.gte,
                },
              ],
            };
          },
          charge: async () => ({
            id: "ch_1",
            object: "charge",
            amount_captured: 2500,
            paid: true,
            captured: true,
            status: "succeeded",
            currency: "usd",
            livemode: true,
            payment_intent: intent,
          }),
          intent: async () => ({
            id: intent,
            object: "payment_intent",
            amount_received: 2500,
            latest_charge: "ch_1",
            status: "succeeded",
            currency: "usd",
            livemode: true,
            metadata: tags,
          }),
        },
        photo: unused,
        metrics: unused,
      };
      const output = await buildReport(
        db,
        range,
        now,
        true,
        new AbortController().signal,
        sources,
      );
      assert.equal(output.aggregate.net, 2500);
      assert.equal(output.aggregate.prior, null);
      assert.match(output.payload.text, /Sample figures only/);
      assert.match(output.payload.text, /3 Items ordered/);
      assert.doesNotMatch(
        output.payload.text,
        /Google Analytics|Search Console/,
      );
      assert.ok(!JSON.stringify(output).includes(orderId));
      assert.equal((await db.select().from(reports).where(where)).length, 0);
      await assert.rejects(
        matchSales(db, [charge], reader, "test", new AbortController().signal),
      );
      await assert.rejects(match(charge, charge));
      await assert.rejects(match({ ...charge, intent: "missing" }));
      await assert.rejects(match({ ...charge, captured: 5000 }));
      await assert.rejects(
        match({ ...charge, tags: [{ pickup_date: "2098-01-01" }] }),
      );
      await db
        .update(checkoutAttempts)
        .set({ status: "failed" })
        .where(eq(checkoutAttempts.id, attempt));
      await assert.rejects(match(charge));
    } finally {
      await db.delete(orderItems).where(eq(orderItems.orderId, orderId));
      await db.delete(checkoutAttempts).where(eq(checkoutAttempts.id, attempt));
      await db.delete(orders).where(eq(orders.id, orderId));
      await db.delete(pickupDates).where(eq(pickupDates.id, pickup.id));
    }
  }));
