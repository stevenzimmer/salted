export type StripeMode = "test" | "live";

export function checkoutSessionMode(id: string | null): StripeMode | null {
  if (!id || !/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) return null;
  return id.startsWith("cs_live_") ? "live" : "test";
}
