import Stripe from "stripe";
import { z } from "zod";
import type { Period } from "./period";
import type { StripeMode } from "../commerce/stripe-mode";

export function verify(value: unknown): asserts value {
  if (!value) throw Error("Report verification failed");
}
type Page = {
  created: { gte: number; lt: number };
  limit: number;
  starting_after?: string;
};
export type Reader = {
  account: () => Promise<{ id: string }>;
  balance: () => Promise<{ livemode: boolean }>;
  list: (params: Page) => Promise<unknown>;
  charge: (id: string) => Promise<unknown>;
  refund: (id: string) => Promise<unknown>;
  intent: (id: string) => Promise<unknown>;
  session: (id: string) => Promise<unknown>;
};
export function stripeReader(key: string, mode: StripeMode): Reader {
  verify(new RegExp("^(sk|rk)_" + mode + "_[A-Za-z0-9]+$").test(key));
  const stripe = new Stripe(key, { timeout: 8000, maxNetworkRetries: 0 });
  return {
    account: () => stripe.accounts.retrieve(null),
    balance: () => stripe.balance.retrieve(),
    list: (params) =>
      stripe.balanceTransactions.list({ ...params, expand: ["data.source"] }),
    charge: (id) => stripe.charges.retrieve(id),
    refund: (id) => stripe.refunds.retrieve(id),
    intent: (id) => stripe.paymentIntents.retrieve(id),
    session: (id) => stripe.checkout.sessions.retrieve(id),
  };
}
const id = z.string().min(1);
const reference = z.union([id, z.looseObject({ id })]).nullish();
type Reference = z.infer<typeof reference>;
const refId = (ref: Reference) => (typeof ref === "string" ? ref : ref?.id);
const posting = z.object({
  id,
  amount: z.int(),
  currency: id,
  created: z.int(),
  reporting_category: id,
  type: id,
  source: reference,
});
const pageInput = z.object({
  data: z.array(posting).max(100),
  has_more: z.boolean(),
});
const metadata = z.record(z.string(), z.string()).nullish();
const chargeInput = z.object({
  id,
  object: z.literal("charge"),
  livemode: z.boolean(),
  currency: id,
  amount_captured: z.int(),
  status: id,
  captured: z.boolean(),
  paid: z.boolean(),
  payment_intent: reference,
  metadata,
  balance_transaction: reference,
});
const refundInput = z.object({
  id,
  object: z.literal("refund"),
  amount: z.int().positive(),
  currency: id,
  charge: reference,
  payment_intent: reference,
  balance_transaction: reference,
  failure_balance_transaction: reference,
});
const intentInput = z.object({
  id,
  object: z.literal("payment_intent"),
  livemode: z.boolean(),
  currency: id,
  amount_received: z.int(),
  status: id,
  latest_charge: reference,
  metadata: z.record(z.string(), z.string()),
});
export type Movement = {
  id: string;
  created: number;
  amount: number;
  intent: string;
  captured: number;
  kind: "payment" | "returned" | "refund" | "unclassified";
  tags: Record<string, string>[];
};
export function storefrontTagged(tags: Movement["tags"]) {
  return tags.some(
    (t) => "order_id" in t || "pickup_date" in t || "checkout_attempt_id" in t,
  );
}

export async function boundedMap<T, R>(
  values: T[],
  fn: (value: T) => Promise<R>,
) {
  const result: R[] = [];
  for (let i = 0; i < values.length; i += 6)
    result.push(...(await Promise.all(values.slice(i, i + 6).map(fn))));
  return result;
}
export async function readActivity(
  reader: Reader,
  account: string,
  mode: StripeMode,
  { gte, lt }: Period,
  signal: AbortSignal,
) {
  const [identity, balance] = await Promise.all([
    reader.account(),
    reader.balance(),
  ]);
  const live = mode === "live";
  verify(
    /^acct_[a-zA-Z0-9]+$/.test(account) &&
      identity.id === account &&
      balance.livemode === live,
  );
  const cache = new Map<string, Promise<unknown>>();
  async function load(ref: Reference, fetch: (id: string) => Promise<unknown>) {
    signal.throwIfAborted();
    const key = refId(ref);
    verify(key);
    if (!cache.has(key))
      cache.set(
        key,
        typeof ref === "object" ? Promise.resolve(ref) : fetch(key),
      );
    const result = await cache.get(key);
    verify(z.object({ id }).parse(result).id === key);
    return result;
  }
  async function resolve(
    row: z.infer<typeof posting>,
  ): Promise<Movement | null> {
    const category = row.reporting_category;
    const source = refId(row.source) ?? "";
    if (
      /^(dispute|fee|transfer|reserve|risk_reserved|connect_reserved|payment_network_reserve|payout|network_cost|platform_earning)/.test(
        category,
      )
    )
      return null;
    const payment = category === "charge";
    const refund = category === "refund";
    const reversal =
      ["refund_failure", "failed_refund", "refund_reversal"].includes(
        category,
      ) || row.type === "refund_failure";
    if (
      !payment &&
      !refund &&
      !reversal &&
      !/^(ch|py|re|pyr)_/.test(source) &&
      ![
        "charge",
        "payment",
        "refund",
        "payment_refund",
        "refund_failure",
      ].includes(row.type)
    )
      return null;
    const isRefund = /^(re|pyr)_/.test(source);
    const debit = isRefund
      ? refundInput.parse(await load(row.source, reader.refund))
      : null;
    verify(debit || /^(ch|py)_/.test(source));
    let chargeRef = debit ? debit.charge : row.source;
    if (!chargeRef && debit?.payment_intent)
      chargeRef = intentInput.parse(
        await load(debit.payment_intent, reader.intent),
      ).latest_charge;
    const charge = chargeInput.parse(await load(chargeRef, reader.charge));
    verify(charge.livemode === live);
    if (!charge.payment_intent) {
      verify(
        !storefrontTagged([charge.metadata ?? {}]) && !debit?.payment_intent,
      );
      return null;
    }
    const intent = intentInput.parse(
      await load(charge.payment_intent, reader.intent),
    );
    verify(intent.livemode === live);
    const tags = [intent.metadata, charge.metadata ?? {}];
    const captured =
      charge.paid &&
      charge.captured &&
      charge.status === "succeeded" &&
      intent.status === "succeeded" &&
      charge.amount_captured > 0 &&
      charge.amount_captured === intent.amount_received &&
      refId(intent.latest_charge) === charge.id &&
      [row.currency, charge.currency, intent.currency].every(
        (c) => c === "usd",
      );
    let kind: Movement["kind"] = "unclassified";
    if (debit) {
      verify(
        !debit.payment_intent || refId(debit.payment_intent) === intent.id,
      );
      const transaction = refId(
        reversal
          ? debit.failure_balance_transaction
          : debit.balance_transaction,
      );
      if (
        captured &&
        !payment &&
        debit.currency === "usd" &&
        debit.amount <= charge.amount_captured &&
        (!transaction || transaction === row.id)
      ) {
        if (reversal && row.amount === debit.amount) kind = "returned";
        else if (refund && !reversal && row.amount === -debit.amount)
          kind = "refund";
      }
    } else if (
      captured &&
      payment &&
      !reversal &&
      row.amount === charge.amount_captured &&
      (!charge.balance_transaction ||
        refId(charge.balance_transaction) === row.id)
    ) {
      kind = "payment";
    }
    // An untagged posting can still match an order by intent. Pass it to
    // the batch lookup, which rejects any unclassified storefront match.
    verify(kind !== "unclassified" || !storefrontTagged(tags));
    return {
      id: row.id,
      created: row.created,
      amount: row.amount,
      intent: intent.id,
      captured: charge.amount_captured,
      tags,
      kind,
    };
  }
  const seen = new Map<string, string>();
  const cursors = new Set<string>();
  const movements: Movement[] = [];
  let cursor: string | undefined;
  while (true) {
    signal.throwIfAborted();
    const page = pageInput.parse(
      await reader.list({
        created: { gte, lt },
        limit: 100,
        starting_after: cursor,
      }),
    );
    verify(page.data.length || (!page.has_more && !cursor));
    const unique = page.data.filter((row) => {
      verify(row.created >= gte && row.created < lt);
      const signature = JSON.stringify([
        row.created,
        row.amount,
        row.currency,
        row.reporting_category,
        row.type,
        refId(row.source),
      ]);
      if (seen.has(row.id)) {
        verify(seen.get(row.id) === signature);
        return false;
      }
      seen.set(row.id, signature);
      return true;
    });
    for (const movement of await boundedMap(unique, resolve))
      if (movement) movements.push(movement);
    if (!page.has_more) break;
    cursor = page.data.at(-1)?.id;
    verify(cursor && !cursors.has(cursor));
    cursors.add(cursor);
  }
  return movements;
}
