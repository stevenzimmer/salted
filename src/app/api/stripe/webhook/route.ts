import { after, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { stripeClient, stripeMode } from "@/commerce/config";
import { verifyWebhook, webhookFailureReason } from "@/commerce/webhook";
import { applySession, recordRefund } from "@/commerce/store";
import { withDatabase } from "@/db/client";
import { processedStripeEvents } from "@/db/schema";
import { deliverPaymentAnalytics } from "@/commerce/analytics-delivery";
import { deliverSessionEmails } from "@/commerce/email";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  let event;
  try {
    event = verifyWebhook(
      await request.text(),
      request.headers.get("stripe-signature"),
    );
  } catch {
    return new NextResponse("Invalid signature", { status: 400 });
  }
  if (event.livemode !== (stripeMode() === "live"))
    return new NextResponse("Stripe mode mismatch", { status: 400 });
  let stage = "event_lookup";
  try {
    const seen = await withDatabase((db) =>
      db
        .select({ id: processedStripeEvents.stripeEventId })
        .from(processedStripeEvents)
        .where(eq(processedStripeEvents.stripeEventId, event.id))
        .limit(1),
    );
    if (
      [
        "checkout.session.completed",
        "checkout.session.expired",
        "checkout.session.async_payment_succeeded",
        "checkout.session.async_payment_failed",
      ].includes(event.type)
    ) {
      const object = event.data.object;
      if (object.object !== "checkout.session")
        return new NextResponse("Invalid event object", { status: 400 });
      // Fetch current state so old events cannot undo more recent payment state.
      stage = "session_retrieval";
      const session = await stripeClient().checkout.sessions.retrieve(
        object.id,
      );
      stage = "payment_persistence";
      await withDatabase((db) =>
        applySession(db, session, {
          id: event.id,
          type: event.type,
          created: event.created,
        }),
      );
      if (session.livemode)
        after(() => deliverPaymentAnalytics({ sessionId: session.id }));
      // Duplicate payment events must still recover a previously failed email.
      stage = "order_email_delivery";
      await deliverSessionEmails(session.id);
    } else if (
      event.type === "charge.refunded" ||
      event.type === "refund.created" ||
      event.type === "refund.updated"
    ) {
      stage = "charge_retrieval";
      const stripe = stripeClient();
      const object = event.data.object;
      // Refund lifecycle events can precede successful settlement. Preserve
      // existing charge-based order handling and only act on succeeded refunds.
      if (object.object === "refund") {
        const refund = await stripe.refunds.retrieve(object.id);
        if (refund.status !== "succeeded")
          return NextResponse.json({ received: true });
      }
      const chargeId =
        object.object === "charge"
          ? object.id
          : object.object === "refund"
            ? typeof object.charge === "string"
              ? object.charge
              : object.charge?.id
            : undefined;
      if (!chargeId)
        return new NextResponse("Invalid refund object", { status: 400 });
      const charge = await stripe.charges.retrieve(chargeId);
      stage = "refund_persistence";
      if (charge.amount_refunded > 0) {
        await withDatabase((db) =>
          recordRefund(db, charge, { id: event.id, type: event.type }),
        );
        const intent =
          typeof charge.payment_intent === "string"
            ? charge.payment_intent
            : charge.payment_intent?.id;
        if (intent && charge.livemode)
          after(() => deliverPaymentAnalytics({ intentId: intent }, true));
      }
    } else {
      if (seen.length) return NextResponse.json({ received: true });
      stage = "ignored_event_persistence";
      await withDatabase((db) =>
        db
          .insert(processedStripeEvents)
          .values({
            stripeEventId: event.id,
            eventType: event.type,
            result: "ignored",
          })
          .onConflictDoNothing(),
      );
    }
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Stripe event processing failed; delivery should retry.", {
      eventId: event.id,
      eventType: event.type,
      stage,
      reason: webhookFailureReason(error),
    });
    return new NextResponse("Retry event", { status: 503 });
  }
}
