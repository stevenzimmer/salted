import Stripe from "stripe";
import { CommerceError } from "./validation";
import type { StripeMode } from "./stripe-mode";

function stripeSecretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !/^(sk|rk)_(test|live)_\S+$/.test(key))
    throw new CommerceError(
      "stripe_not_configured",
      "Checkout is temporarily unavailable.",
      503,
    );
  return key;
}

export function stripeMode(): StripeMode {
  return /^(sk|rk)_live_/.test(stripeSecretKey()) ? "live" : "test";
}

export function stripeClient(): Stripe {
  return new Stripe(stripeSecretKey(), {
    maxNetworkRetries: 1,
    timeout: 10_000,
  });
}
export function siteOrigin() {
  const url = new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  );
  if (
    url.protocol !== "https:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  )
    throw new Error("Checkout requires a secure configured site origin.");
  return url.origin;
}
