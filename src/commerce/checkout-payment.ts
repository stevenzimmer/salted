import type Stripe from "stripe";

export function checkoutTotal(
  session: Pick<
    Stripe.Checkout.Session,
    "amount_subtotal" | "amount_total" | "total_details"
  >,
  subtotal: number,
  allowPromotionCodes: boolean,
): number | null {
  const total = session.amount_total;
  const discount = session.total_details?.amount_discount ?? 0;
  if (
    session.amount_subtotal !== subtotal ||
    total === null ||
    !Number.isSafeInteger(total) ||
    total < 0 ||
    discount < 0 ||
    (discount > 0 && !allowPromotionCodes) ||
    (session.total_details?.amount_shipping ?? 0) !== 0 ||
    (session.total_details?.amount_tax ?? 0) !== 0 ||
    total !== subtotal - discount
  )
    return null;
  return total;
}

export function checkoutPaymentComplete(
  session: Pick<
    Stripe.Checkout.Session,
    "status" | "payment_status" | "amount_total" | "payment_intent"
  >,
): boolean {
  if (session.status !== "complete") return false;
  if (session.amount_total === 0)
    return (
      session.payment_intent === null &&
      ["paid", "no_payment_required"].includes(session.payment_status)
    );
  return session.payment_status === "paid";
}
