import { period } from "../src/reporting/period";
import { summarize } from "../src/reporting/summary";
export function sampleReport() {
  const range = period("2026-12");
  const units = [
    "Rosemary, Olive & Black Pepper",
    "Classic Focaccia",
    "Jalapeño Cheddar",
    "Pesto Mozzarella",
  ].flatMap((name, i) =>
    Array.from({ length: [56, 42, 24, 18][i] }, (_, j) => {
      const size = i === 0 && j < 34 ? "8×8 square" : "Whole";
      return { name, productId: String(i), variantId: size, size, quantity: 1 };
    }),
  );
  const orders = Array.from({ length: 70 }, (_, i) => ({
    id: String(i),
    posted: range.gte + i,
    amount: 3200,
    pickup: "2026-12-" + (i < 10 ? "04" : i < 28 ? "11" : i < 54 ? "15" : "24"),
    lines: [units[i], units[i + 70]],
  }));
  return summarize(
    range,
    { orders, refunds: 5600, returned: 0 },
    new Date("2027-01-01T16:00Z"),
    { month: "2026-11", net: 195000 },
    {
      ga: { start: range.start, end: "2026-12-29", sessions: 840, adds: 168 },
      search: {
        start: range.start,
        end: "2026-12-28",
        impressions: 2400,
        clicks: 96,
      },
    },
  ).report;
}
