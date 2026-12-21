import { z } from "zod";
import { monthInput, period, priorMonth, type Period } from "./period";

const count = z.int().nonnegative();
const positive = z.int().positive();
const date = z.iso.date();
const coverage = { start: date, end: date };
const omitted = z.strictObject({
  reason: z.enum([
    "disabled",
    "unavailable",
    "timeout",
    "coverage",
    "configuration",
  ]),
});
const channelsInput = z.strictObject({
  ga: z.union([
    omitted,
    z.strictObject({ ...coverage, sessions: count, adds: count }),
  ]),
  search: z.union([
    omitted,
    z.strictObject({ ...coverage, impressions: count, clicks: count }),
  ]),
});
export type Channels = z.infer<typeof channelsInput>;
export const version = 1;
const product = z.strictObject({
  name: z.string().trim().min(1),
  units: positive,
  bestSize: z
    .strictObject({ name: z.string().min(1), units: positive })
    .nullable(),
});
export const reportInput = z
  .strictObject({
    version: z.literal(version),
    generatedAt: z.iso.datetime(),
    period: z.strictObject({
      month: monthInput,
      ...coverage,
      gte: z.int(),
      lt: z.int(),
    }),
    payments: count,
    refunds: count,
    returned: count,
    net: z.int(),
    paidOrders: count,
    items: count,
    average: count.nullable(),
    pickups: z.strictObject({
      dates: count,
      leaders: z.array(date),
      maximum: count,
      outside: count,
      inside: count,
    }),
    products: z.array(product),
    prior: z.strictObject({ month: monthInput, net: z.int() }).nullable(),
    channels: channelsInput,
  })
  .refine((r) => {
    const p = period(r.period.month),
      b = r.pickups;
    return (
      p.start === r.period.start &&
      p.end === r.period.end &&
      p.gte === r.period.gte &&
      p.lt === r.period.lt &&
      r.net === r.payments - r.refunds + r.returned &&
      Boolean(r.paidOrders) === Boolean(r.payments) &&
      r.average ===
        (r.paidOrders ? Math.round(r.payments / r.paidOrders) : null) &&
      r.items === r.products.reduce((sum, x) => sum + x.units, 0) &&
      r.items >= r.paidOrders &&
      Boolean(r.items) === Boolean(r.paidOrders) &&
      r.products.every(
        (product, i) =>
          (!i || product.units <= r.products[i - 1].units) &&
          (!product.bestSize || product.bestSize.units < product.units),
      ) &&
      b.inside + b.outside === r.paidOrders &&
      b.dates <= b.inside &&
      b.maximum * b.leaders.length + b.dates - b.leaders.length <= b.inside &&
      b.inside <= b.maximum * b.dates - (b.dates - b.leaders.length) &&
      Boolean(b.maximum) === Boolean(b.inside) &&
      b.leaders.length <= b.dates &&
      Boolean(b.inside) === Boolean(b.maximum && b.leaders.length) &&
      b.leaders.every(
        (d, i) => d >= p.start && d <= p.end && (!i || d > b.leaders[i - 1]),
      ) &&
      (!r.prior || r.prior.month === priorMonth(p.month)) &&
      Object.values(r.channels).every(
        (c) =>
          "reason" in c ||
          (c.start === p.start && c.end >= p.start && c.end <= p.end),
      )
    );
  });
export type MonthlyOwnerReport = z.infer<typeof reportInput>;
export type PaidOrder = {
  id: string;
  posted: number;
  amount: number;
  pickup: string;
  lines: {
    productId: string;
    name: string;
    variantId: string;
    size: string;
    quantity: number;
  }[];
};
export type Sales = { orders: PaidOrder[]; refunds: number; returned: number };

export function summarize(
  range: Period,
  sales: Sales,
  now: Date,
  prior: MonthlyOwnerReport["prior"] = null,
  channels: Channels = {
    ga: { reason: "disabled" },
    search: { reason: "disabled" },
  },
) {
  type Units = { name: string; units: number };
  const products = new Map<string, Units & { sizes: Map<string, Units> }>();
  const bookings = new Map<string, number>();
  let payments = 0,
    items = 0,
    outside = 0;
  const ids = new Set<string>();
  // Ascending purchase order lets the latest snapshot win, including retired products.
  for (const order of [...sales.orders].sort(
    (a, b) => a.posted - b.posted || a.id.localeCompare(b.id),
  )) {
    if (
      ids.has(order.id) ||
      order.posted < range.gte ||
      order.posted >= range.lt ||
      !order.lines.length
    )
      throw Error("Invalid paid order");
    ids.add(order.id);
    payments += positive.parse(order.amount);
    const pickup = date.parse(order.pickup);
    if (pickup >= range.start && pickup <= range.end)
      bookings.set(pickup, (bookings.get(pickup) ?? 0) + 1);
    else outside++;
    for (const line of order.lines) {
      const entry = products.get(line.productId) ?? {
        name: line.name,
        units: 0,
        sizes: new Map<string, Units>(),
      };
      entry.name = line.name;
      entry.units += positive.parse(line.quantity);
      items += line.quantity;
      entry.sizes.set(line.variantId, {
        name: line.size,
        units: line.quantity + (entry.sizes.get(line.variantId)?.units ?? 0),
      });
      products.set(line.productId, entry);
    }
  }
  const ranking = [...products].sort(
    ([a, x], [b, y]) => y.units - x.units || a.localeCompare(b),
  );
  const maximum = Math.max(0, ...bookings.values());
  const paidOrders = ids.size;
  const report = reportInput.parse({
    version,
    generatedAt: now.toISOString(),
    period: range,
    prior,
    channels,
    payments,
    refunds: sales.refunds,
    returned: sales.returned,
    net: payments - sales.refunds + sales.returned,
    items,
    paidOrders,
    average: paidOrders ? Math.round(payments / paidOrders) : null,
    pickups: {
      dates: bookings.size,
      leaders: [...bookings.keys()]
        .filter((d) => bookings.get(d) === maximum)
        .sort(),
      maximum,
      outside,
      inside: [...bookings.values()].reduce((a, b) => a + b, 0),
    },
    products: ranking.map(([, p]) => {
      const sizes = [...p.sizes.values()].sort((a, b) => b.units - a.units);
      return {
        name: p.name,
        units: p.units,
        bestSize:
          sizes.length > 1 && sizes[0].units > sizes[1].units ? sizes[0] : null,
      };
    }),
  });
  return {
    report,
    winnerId:
      ranking.length && ranking[0][1].units !== ranking[1]?.[1].units
        ? ranking[0][0]
        : null,
  };
}
