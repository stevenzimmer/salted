import { timingSafeEqual } from "node:crypto";
import { checkDelivery } from "./build";
import { runMonthly } from "./delivery";
import { scheduledMonth } from "./period";
const headers = { "Cache-Control": "private, no-store" };
export async function handleMonthlyCron(
  request: Request,
  run = runMonthly,
  now = new Date(),
) {
  if (request.method !== "GET")
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: "GET" },
    });
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (
    !secret ||
    secret.length < 32 ||
    expected.length !== supplied.length ||
    !timingSafeEqual(expected, supplied)
  )
    return new Response(null, { status: 401, headers });
  if (
    (process.env.MONTHLY_OWNER_REPORT_ENABLED ?? "true") !== "true" ||
    process.env.VERCEL_ENV !== "production"
  )
    return Response.json({ status: "skipped" }, { headers });
  const month = scheduledMonth(now);
  if (!month) return Response.json({ status: "skipped" }, { headers });
  try {
    checkDelivery();
    const status = await run(month, now);
    return Response.json(
      { status },
      {
        headers,
        status: status === "accepted" || status === "skipped" ? 200 : 503,
      },
    );
  } catch {
    return Response.json({ status: "failed" }, { headers, status: 503 });
  }
}
