import { randomUUID } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { emailPayloadInput, sendTransactionalEmail } from "../commerce/email";
import { withDatabase, type Database } from "../db/client";
import { monthlyOwnerReports as reports } from "../db/schema";
import { buildReport, checkDelivery, mailbox } from "./build";
import { closedPeriod, eligibleForDelivery } from "./period";
import { reportInput, version } from "./summary";
import { verify } from "./stripe-activity";

type Dependencies = {
  build?: typeof buildReport;
  send?: typeof sendTransactionalEmail;
};
const released = { leaseId: null, leaseUntil: null, updatedAt: sql`now()` };
const safePayload = emailPayloadInput.strict().extend({
  from: z.literal(mailbox),
  replyTo: z.literal(mailbox),
  to: z.literal(mailbox),
});
export type Outcome = "accepted" | "skipped" | "review" | "failed";

async function claim(db: Database, month: string) {
  return db.transaction(async (tx) => {
    await tx
      .insert(reports)
      .values({ month, schemaVersion: version })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(reports)
      .where(eq(reports.month, month))
      .for("update");
    if (row.state === "accepted") return "skipped";
    if (row.state === "review") return "review";
    const leaseId = randomUUID();
    const claimed = await tx
      .update(reports)
      .set({
        leaseId,
        leaseUntil: sql`now()+interval '6 minutes'`,
        state: "working",
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(reports.id, row.id),
          sql`(${reports.leaseUntil} is null or ${reports.leaseUntil} <= now())`,
        ),
      )
      .returning({ id: reports.id });
    return claimed.length ? { row, leaseId } : "skipped";
  });
}
export async function deliver(
  db: Database,
  month: string,
  now: Date,
  { build = buildReport, send = sendTransactionalEmail }: Dependencies = {},
): Promise<Outcome> {
  checkDelivery();
  const range = closedPeriod(month, now);
  verify(eligibleForDelivery(range, now));
  // Reserve the final 15 seconds of the 240-second budget for Resend and acceptance.
  const signal = AbortSignal.timeout(225000);
  const ownership = await claim(db, range.start);
  if (typeof ownership === "string") return ownership;
  const { leaseId, row } = ownership;
  const owns = and(
    eq(reports.id, row.id),
    eq(reports.leaseId, leaseId),
    gt(reports.leaseUntil, sql`clock_timestamp()`),
  );
  async function finish(
    state: "pending" | "review",
    failureCode: "build" | "unknown" | "expired" | "invalid",
  ): Promise<Outcome> {
    const result = await db
      .update(reports)
      .set({ ...released, state, failureCode })
      .where(owns)
      .returning({ id: reports.id });
    return result.length && state === "review" ? "review" : "failed";
  }
  let attempted = !!row.firstAttemptAt;
  try {
    if (row.schemaVersion !== version) return finish("review", "invalid");
    const frozen = row.firstAttemptAt
      ? row
      : await build(db, range, now, false, signal);
    const report = reportInput.safeParse(frozen.aggregate);
    const email = safePayload.safeParse(frozen.payload);
    if (!report.success || report.data.period.month !== month || !email.success)
      return attempted
        ? finish("review", "invalid")
        : finish("pending", "build");
    signal.throwIfAborted();
    checkDelivery();
    // Freeze once. A fresh lease and a still-safe first attempt are both
    // required at the last write before every provider call.
    const marked = await db
      .update(reports)
      .set({
        ...(attempted
          ? {}
          : {
              aggregate: report.data,
              payload: email.data,
              firstAttemptAt: sql`clock_timestamp()`,
            }),
        attempts: sql`${reports.attempts}+1`,
        failureCode: null,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          owns,
          sql`(${reports.firstAttemptAt} is null or ${reports.firstAttemptAt} > clock_timestamp() - interval '23 hours')`,
        ),
      )
      .returning({ id: reports.id });
    if (!marked.length) return finish("review", "expired");
    attempted = true;
    signal.throwIfAborted();
    const providerId = z
      .uuid()
      .parse(await send(email.data, "salted-owner-month/" + month));
    const accepted = await db
      .update(reports)
      .set({
        ...released,
        state: "accepted",
        providerId,
        acceptedAt: sql`now()`,
        failureCode: null,
      })
      .where(owns)
      .returning({ id: reports.id });
    return accepted.length ? "accepted" : "failed";
  } catch {
    return finish("pending", attempted ? "unknown" : "build");
  }
}
export async function runMonthly(month: string, now: Date) {
  checkDelivery();
  return withDatabase((db) => deliver(db, month, now));
}
