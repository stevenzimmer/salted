import { sign } from "node:crypto";
import { z } from "zod";
import { pickupConfig } from "../data/pickup-config";
import { pacificToday } from "../data/pickup-dates";
import { shiftDay, type Period } from "./period";
import type { Channels } from "./summary";

type Query = (
  url: string,
  body: unknown,
  signal: AbortSignal,
  scope: "analytics" | "webmasters",
) => Promise<unknown>;
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const query: Query = async (url, body, signal, scope) => {
  const variable =
    scope === "analytics"
      ? "ADMIN_GA4_SERVICE_ACCOUNT_JSON"
      : "ADMIN_GSC_SERVICE_ACCOUNT_JSON";
  const { client_email: email, private_key: key } = z
    .object({
      client_email: z
        .email()
        .refine((value) => value.endsWith(".gserviceaccount.com")),
      private_key: z.string().min(1),
    })
    .parse(JSON.parse(process.env[variable] ?? ""));
  const iat = Math.floor(Date.now() / 1000);
  const aud = "https://oauth2.googleapis.com/token";
  const data =
    encode({ alg: "RS256", typ: "JWT" }) +
    "." +
    encode({
      iss: email,
      scope: "https://www.googleapis.com/auth/" + scope + ".readonly",
      aud,
      iat,
      exp: iat + 600,
    });
  const assertion =
    data +
    "." +
    sign("RSA-SHA256", Buffer.from(data), key).toString("base64url");
  const opts = {
    method: "POST",
    signal,
    cache: "no-store",
    redirect: "error",
  } as const;
  const response = await fetch(aud, {
    ...opts,
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!response.ok) throw Error("Token unavailable");
  const token = z
    .object({ access_token: z.string().min(1) })
    .parse(await response.json()).access_token;
  const result = await fetch(url, {
    ...opts,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!result.ok) throw Error("Metrics unavailable");
  return result.json();
};
const gaResponse = z.object({
  metadata: z.object({
    timeZone: z.literal(pickupConfig.timezone),
    dataLossFromOtherRow: z.literal(false).optional(),
    subjectToThresholding: z.literal(false).optional(),
    samplingMetadatas: z.array(z.unknown()).length(0).optional(),
    dataTruncationReasons: z.array(z.unknown()).length(0).optional(),
    schemaRestrictionResponse: z
      .object({
        activeMetricRestrictions: z.array(z.unknown()).length(0).optional(),
      })
      .optional(),
  }),
  rows: z.tuple([
    z.object({
      metricValues: z.tuple([
        z.object({
          value: z
            .string()
            .regex(/^\d+$/)
            .transform(Number)
            .pipe(z.int().nonnegative()),
        }),
      ]),
    }),
  ]),
});
function filter(fieldName: string, value: string) {
  return {
    filter: {
      fieldName,
      stringFilter: { matchType: "EXACT", value, caseSensitive: true },
    },
  };
}
async function analytics(
  range: Period,
  now: Date,
  request: Query,
  signal: AbortSignal,
): Promise<Channels["ga"]> {
  if ((process.env.OWNER_REPORT_GA4_ENABLED ?? "true") !== "true")
    return { reason: "disabled" };
  const property = process.env.ADMIN_GA4_PROPERTY_ID;
  if (!property || !/^\d+$/.test(property)) return { reason: "configuration" };
  const end = [range.end, shiftDay(pacificToday(now), -3)].sort()[0];
  if (end < range.start) return { reason: "coverage" };
  const host = filter("hostName", "saltedfocaccia.com");
  const [sessions, adds] = await Promise.all(
    ["sessions", "eventCount"].map(async (name) => {
      const result = await request(
        "https://analyticsdata.googleapis.com/v1beta/properties/" +
          property +
          ":runReport",
        {
          dateRanges: [{ startDate: range.start, endDate: end }],
          metrics: [{ name }],
          dimensionFilter:
            name === "sessions"
              ? host
              : {
                  andGroup: {
                    expressions: [host, filter("eventName", "add_to_cart")],
                  },
                },
        },
        signal,
        "analytics",
      );
      return gaResponse.parse(result).rows[0].metricValues[0].value;
    }),
  );
  return { start: range.start, end, sessions, adds };
}
const daily = z.object({
  rows: z.array(z.object({ keys: z.tuple([z.iso.date()]) })).min(1),
  metadata: z
    .object({
      first_incomplete_date: z.iso.date().optional(),
      firstIncompleteDate: z.iso.date().optional(),
    })
    .optional(),
});
const totals = z.object({
  rows: z.tuple([
    z.object({
      clicks: z.int().nonnegative(),
      impressions: z.int().nonnegative(),
    }),
  ]),
});
async function search(
  range: Period,
  request: Query,
  signal: AbortSignal,
): Promise<Channels["search"]> {
  if ((process.env.OWNER_REPORT_GSC_ENABLED ?? "true") !== "true")
    return { reason: "disabled" };
  const site = process.env.ADMIN_GSC_PROPERTY;
  if (
    !site ||
    !["sc-domain:saltedfocaccia.com", "https://saltedfocaccia.com/"].includes(
      site,
    )
  )
    return { reason: "configuration" };
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" +
    encodeURIComponent(site) +
    "/searchAnalytics/query";
  const base = { startDate: range.start, type: "web" };
  const { rows, metadata } = daily.parse(
    await request(
      url,
      { ...base, endDate: range.end, dataState: "all", dimensions: ["date"] },
      signal,
      "webmasters",
    ),
  );
  const incomplete =
    metadata?.first_incomplete_date ?? metadata?.firstIncompleteDate;
  const end = rows
    .map((r) => r.keys[0])
    .filter(
      (day) =>
        day >= range.start &&
        day <= range.end &&
        (!incomplete || day < incomplete),
    )
    .sort()
    .at(-1);
  if (!end) return { reason: "coverage" };
  const result = totals.parse(
    await request(
      url,
      { ...base, endDate: end, dataState: "final" },
      signal,
      "webmasters",
    ),
  );
  return { start: range.start, end, ...result.rows[0] };
}
export async function channels(
  range: Period,
  now: Date,
  request = query,
  budget = 12000,
): Promise<Channels> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);
  const deadline = new Promise<never>((_, reject) =>
    controller.signal.addEventListener("abort", () => reject(Error("Timeout"))),
  );
  try {
    const [ga, gsc] = await Promise.allSettled([
      Promise.race([
        analytics(range, now, request, controller.signal),
        deadline,
      ]),
      Promise.race([search(range, request, controller.signal), deadline]),
    ]);
    const omitted = {
      reason: controller.signal.aborted ? "timeout" : "unavailable",
    } as const;
    return {
      ga: ga.status === "fulfilled" ? ga.value : omitted,
      search: gsc.status === "fulfilled" ? gsc.value : omitted,
    };
  } finally {
    clearTimeout(timer);
  }
}
