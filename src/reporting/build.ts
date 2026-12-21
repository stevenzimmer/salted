import { siteOrigin as origin } from "../lib/seo/policy";
import { eq } from "drizzle-orm";
import { fetchOwnerImage } from "../commerce/catalog";
import type { Database } from "../db/client";
import { monthlyOwnerReports as reports } from "../db/schema";
import { renderMonthlyReport } from "../emails/monthly-owner-report";
import { channels } from "./channels";
import { monthInput, period, priorMonth, type Period } from "./period";
import { salesFor } from "./sales";
import { stripeReader, verify, type Reader } from "./stripe-activity";
import {
  reportInput,
  summarize,
  version,
  type MonthlyOwnerReport,
} from "./summary";

export { origin };
export const mailbox = "feedme@saltedfocaccia.com";
export function production() {
  return (
    process.env.VERCEL_ENV === "production" &&
    process.env.NEXT_PUBLIC_SITE_URL === origin
  );
}
export function checkDelivery() {
  verify(
    production() &&
      (process.env.MONTHLY_OWNER_REPORT_ENABLED ?? "true") === "true" &&
      process.env.ORDER_NOTIFICATION_EMAIL === mailbox &&
      process.env.EMAIL_FROM === mailbox &&
      process.env.RESEND_API_KEY?.trim() &&
      /^rk_live_[a-zA-Z0-9]+$/.test(process.env.ADMIN_STRIPE_READ_KEY ?? "") &&
      /^acct_[a-zA-Z0-9]+$/.test(process.env.STRIPE_REPORTING_ACCOUNT_ID ?? ""),
  );
}
async function optional<T>(
  read: (signal: AbortSignal) => Promise<T>,
  ms: number,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await Promise.race([
      read(controller.signal),
      new Promise<null>((resolve) =>
        controller.signal.addEventListener("abort", () => resolve(null)),
      ),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function image(productId: string, fetchImage = fetchOwnerImage) {
  const rows = await fetchImage(productId);
  if (rows.length !== 1 || !rows[0].url) return null;
  const url = new URL(rows[0].url);
  if (
    url.origin !== "https://cdn.sanity.io" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith("/images/")
  )
    return null;
  return url.href + "?w=336&h=404&fit=crop&fm=jpg";
}
export function comparable(month: string, firstFull = "2026-12") {
  return (
    monthInput.safeParse(firstFull).success &&
    !!firstFull &&
    firstFull <= priorMonth(month)
  );
}
export async function buildReport(
  db: Database,
  range: Period,
  now: Date,
  preview: boolean,
  signal: AbortSignal,
  sources: {
    reader?: Reader;
    photo?: typeof fetchOwnerImage;
    metrics?: typeof channels;
  } = {},
) {
  const key = process.env.ADMIN_STRIPE_READ_KEY ?? "";
  const mode = preview && key.startsWith("rk_test_") ? "test" : "live";
  verify(mode === "test" || production());
  const reader = sources.reader ?? stripeReader(key, mode);
  const sales = (p: Period, s: AbortSignal) =>
    salesFor(
      db,
      reader,
      process.env.STRIPE_REPORTING_ACCOUNT_ID ?? "",
      mode,
      p,
      s,
    );
  const [current, metrics] = await Promise.all([
    sales(range, signal),
    (sources.metrics ?? channels)(range, now).catch(() => ({
      ga: { reason: "unavailable" as const },
      search: { reason: "unavailable" as const },
    })),
  ]);
  signal.throwIfAborted();
  const { report, winnerId } = summarize(range, current, now, null, metrics);
  const baseline = async (
    s: AbortSignal,
  ): Promise<MonthlyOwnerReport["prior"]> => {
    if (!comparable(range.month, process.env.REPORTING_FIRST_FULL_MONTH))
      return null;
    const month = priorMonth(range.month);
    const previous = period(month);
    if (mode === "live") {
      const [saved] = await db
        .select({
          version: reports.schemaVersion,
          aggregate: reports.aggregate,
        })
        .from(reports)
        .where(eq(reports.month, previous.start));
      if (saved?.aggregate) {
        const prior = reportInput.parse(saved.aggregate);
        verify(saved.version === version && prior.period.month === month);
        return { month, net: prior.net };
      }
    }
    return {
      month,
      net: summarize(
        previous,
        await sales(previous, AbortSignal.any([s, signal])),
        now,
      ).report.net,
    };
  };
  const [prior, photo] = await Promise.all([
    optional(
      baseline,
      Math.min(30000, Math.max(1, now.getTime() + 210000 - Date.now())),
    ),
    winnerId ? optional(() => image(winnerId, sources.photo), 3000) : null,
  ]);
  signal.throwIfAborted();
  const aggregate = reportInput.parse({ ...report, prior });
  const body = await renderMonthlyReport(aggregate, {
    preview,
    wordmark: origin + "/images/brand/email-wordmark.png",
    photo: photo ?? undefined,
  });
  return {
    aggregate,
    payload: { ...body, to: mailbox, from: mailbox, replyTo: mailbox },
  };
}
