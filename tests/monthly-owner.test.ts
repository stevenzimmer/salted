import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { sampleReport } from "../scripts/monthly-fixture";
import {
  closedPeriod,
  eligibleForDelivery,
  period,
  previousMonth,
  scheduledMonth,
} from "../src/reporting/period";
import {
  summarize,
  reportInput,
  type PaidOrder,
} from "../src/reporting/summary";
import { renderMonthlyReport } from "../src/emails/monthly-owner-report";
import { comparable, mailbox, origin } from "../src/reporting/build";
import { handleMonthlyCron } from "../src/reporting/cron";
import { channels } from "../src/reporting/channels";
import {
  readActivity,
  stripeReader,
  type Reader,
} from "../src/reporting/stripe-activity";

const now = new Date("2027-01-01T16:00Z");
const range = period("2026-12");
const options = {
  preview: false,
  wordmark: origin + "/images/brand/email-wordmark.png",
};
test("Pacific rollover, leap days, both clock changes and eligibility", () => {
  assert.equal(previousMonth(now), range.month);
  assert.equal(previousMonth(new Date("2027-01-01T07:59:59Z")), "2026-11");
  assert.equal(range.gte, Date.parse("2026-12-01T08:00Z") / 1000);
  assert.equal(range.lt, Date.parse("2027-01-01T08:00Z") / 1000);
  assert.equal(period("2026-11").gte, Date.parse("2026-11-01T07:00Z") / 1000);
  assert.equal(
    period("2027-03").lt - period("2027-03").gte,
    (31 * 24 - 1) * 3600,
  );
  assert.equal(period("2028-02").end, "2028-02-29");
  assert.equal(period("2027-02").end, "2027-02-28");
  for (const key of ["2026-11", "2027-01", "2026-13", "2026-1", "2026-12\n"])
    assert.throws(() => closedPeriod(key, now));
  for (const stamp of [
    "2026-12-01T16:00Z",
    "2027-01-01T15:59Z",
    "2027-01-02T08:00Z",
    "2027-07-01T14:59Z",
  ])
    assert.equal(scheduledMonth(new Date(stamp)), null);
  assert.equal(scheduledMonth(now), range.month);
  assert.equal(scheduledMonth(new Date("2027-07-02T06:59Z")), "2027-06");
  assert.equal(comparable(range.month, "2026-11"), true);
  assert.equal(comparable(range.month, "2026-12"), false);
  assert.equal(comparable(range.month, undefined), false);
  assert.equal(comparable("2027-01", undefined), true);
  assert.equal(comparable("2027-01", "2027-01"), false);
  assert.equal(comparable("2027-01", ""), false);
});
test("reference fixture in HTML and plain text", async () => {
  const report = sampleReport();
  const { subject, html, text } = await renderMonthlyReport(report, options);
  assert.equal(subject, "Salted Focaccia | December 2026 bakery report");
  for (const output of [html, text]) {
    for (const fact of [
      "$2,184",
      "$32",
      "$2,240",
      "$56",
      "+$234 (+12%)",
      "4 December pickup dates",
      "Tuesday, Dec 15 was the busiest.",
      "26 of 70 paid orders (37%)",
      "40%",
      "30%",
      "17%",
      "13%",
      "34",
      "840",
      "168",
      "Dec 1–29",
      "Dec 1–28",
      "2,400",
      "96 clicks",
    ])
      assert.ok(output.includes(fact), fact);
    assert.doesNotMatch(output, /Sample figures|@salted|receipt|order\/open/);
  }
  assert.ok(Buffer.byteLength(html) < 100000);
  assert.equal(report.items, 140);
  assert.equal(report.products[0].bestSize?.units, 34);
  assert.equal(reportInput.safeParse({ ...report, net: 1 }).success, false);
});
function order(id: string, pickup: string, name = id): PaidOrder {
  return {
    id,
    amount: 1200,
    posted: range.gte,
    pickup,
    lines: [
      { productId: id, name, quantity: 1, size: "Whole", variantId: "one" },
    ],
  };
}
test("calendar dates, tied winners and pickup shares include outside bookings only in denominator", async () => {
  const orders = [
    order("a", "2026-12-15", "<A>"),
    order("b", "2026-12-04"),
    order("c", "2027-01-01"),
  ];
  const { report, winnerId } = summarize(
    range,
    { orders, refunds: 800, returned: 400 },
    now,
  );
  assert.equal(report.net, 3200);
  assert.equal(report.pickups.outside, 1);
  assert.equal(winnerId, null);
  const result = await renderMonthlyReport(report, {
    ...options,
    photo: "unused.jpg",
  });
  for (const output of [result.html, result.text]) {
    assert.match(output, /Friday, Dec 4 and Tuesday, Dec 15 tied/);
    assert.match(output, /each date for 1 of 3 paid orders \(33%\)/);
    assert.match(output, /joint bestsellers/);
    assert.doesNotMatch(output, /unused.jpg|Google Analytics|Search Console/);
  }
  assert.match(result.html, /&lt;A&gt;/);
  for (const bad of ["", "2026-02-29"])
    assert.throws(() =>
      summarize(
        range,
        { orders: [order("z", bad)], refunds: 0, returned: 0 },
        now,
      ),
    );
  assert.throws(() =>
    summarize(
      range,
      { orders: [orders[0], orders[0]], refunds: 0, returned: 0 },
      now,
    ),
  );
});
test("latest snapshot wins across sizes, singular date, grouped remainder and built-in wording", async () => {
  const orders = Array.from({ length: 6 }, (_, i) =>
    order(String(i), "2026-12-15"),
  );
  const latest = order("last", "2026-12-15", "New");
  latest.posted = range.lt - 1;
  latest.lines[0].productId = "0";
  latest.lines[0].variantId = "two";
  const { report } = summarize(
    range,
    { orders: [latest, ...orders], refunds: 0, returned: 0 },
    now,
  );
  assert.equal(report.products[0].name, "New");
  assert.equal(report.products[0].bestSize, null);
  const result = await renderMonthlyReport(report, options);
  assert.match(
    result.text,
    /1 December pickup date\nTuesday, Dec 15 was the busiest\.\nCustomers chose that date for 7 of 7 paid orders \(100%\)\./,
  );
  assert.match(result.text, /Other products · 2 units/);
  assert.match(result.text, /December’s bestseller/);
});
test("no bookings, zero sales and negative net do not invent winners or averages", async () => {
  for (const orders of [[], [order("a", "2027-01-01")]]) {
    const { report } = summarize(
      range,
      { orders, refunds: 2600, returned: 100 },
      now,
      { month: "2026-11", net: 0 },
    );
    const result = await renderMonthlyReport(report, options);
    assert.ok(result.text.includes("0 December pickup dates"));
    assert.doesNotMatch(result.text, /busiest|vs. November.*%/);
    if (orders.length) assert.match(result.text, /another month/);
    else {
      assert.match(result.text, /No paid online orders/);
      assert.match(result.text, /-\$25/);
      assert.doesNotMatch(result.html, /Average order|bestseller|NaN|Infinity/);
    }
  }
  assert.equal(
    summarize(range, { orders: [], refunds: 0, returned: 0 }, now).report.net,
    0,
  );
});
test("the built-in subject uses only the validated report month and year", async () => {
  const january = period("2027-01");
  const { report } = summarize(
    january,
    { orders: [], refunds: 0, returned: 0 },
    new Date("2027-02-01T16:00Z"),
  );
  const output = await renderMonthlyReport(report, options);
  assert.equal(output.subject, "Salted Focaccia | January 2027 bakery report");
  assert.match(
    output.html,
    /Your online sales, refunds and most popular bakes for January/,
  );
  for (const month of ["", "2027-01\nCc: bad", "{amount}"]) {
    await assert.rejects(
      renderMonthlyReport(
        { ...report, period: { ...report.period, month } },
        options,
      ),
    );
  }
});

const signal = new AbortController().signal;
const intent = {
  id: "pi_1",
  object: "payment_intent",
  amount_received: 3200,
  status: "succeeded",
  currency: "usd",
  livemode: true,
  metadata: { order_id: "test" },
  latest_charge: "ch_1",
};
const charge = {
  object: "charge",
  id: "ch_1",
  currency: "usd",
  livemode: true,
  status: "succeeded",
  paid: true,
  captured: true,
  amount_captured: 3200,
  payment_intent: "pi_1",
};
const payment = {
  id: "txn_1",
  amount: 3200,
  net: 3000,
  created: range.gte,
  status: "pending",
  type: "charge",
  reporting_category: "charge",
  currency: "usd",
  source: charge,
};
const reader: Reader = {
  account: async () => ({ id: "acct_1" }),
  balance: async () => ({ livemode: true }),
  charge: async () => charge,
  intent: async () => intent,
  refund: async () => ({
    id: "re_1",
    object: "refund",
    charge: "ch_1",
    payment_intent: "pi_1",
    currency: "usd",
    amount: 100,
  }),
  session: async () => null,
  list: async () => ({ data: [], has_more: false }),
};
const activity = (patch: Partial<Reader>) =>
  readActivity({ ...reader, ...patch }, "acct_1", "live", range, signal);
test("balance pages deduplicate postings, use signed amounts and cache expanded sources", async () => {
  let reads = 0;
  const refund = {
    ...payment,
    id: "txn_2",
    source: "re_1",
    amount: -100,
    type: "refund",
    reporting_category: "refund",
  };
  const result = await activity({
    intent: async () => {
      reads++;
      return intent;
    },
    charge: async () => assert.fail(),
    list: async (p) => {
      assert.deepEqual(p.created, { gte: range.gte, lt: range.lt });
      assert.equal(p.limit, 100);
      return p.starting_after
        ? {
            data: [
              payment,
              refund,
              {
                ...refund,
                id: "txn_3",
                type: "refund_failure",
                reporting_category: "refund_failure",
                amount: 100,
              },
              { ...payment, id: "txn_4", reporting_category: "dispute" },
            ],
            has_more: false,
          }
        : { data: [payment], has_more: true };
    },
  });
  assert.equal(reads, 1);
  assert.deepEqual(
    result.map((m) => m.amount),
    [3200, -100, 100],
  );
  assert.deepEqual(await activity({}), []);
});
test("wrong account or mode, unresolved sources and interrupted pages fail closed", async () => {
  for (const change of [
    { source: null },
    { source: { ...charge, livemode: false } },
    { created: range.lt },
    { currency: "cad" },
    { reporting_category: "unknown" },
    { amount: 2 },
  ])
    await assert.rejects(
      activity({
        list: async () => ({
          data: [{ ...payment, ...change }],
          has_more: false,
        }),
      }),
    );
  await assert.rejects(activity({ account: async () => ({ id: "acct_2" }) }));
  await assert.rejects(
    activity({ balance: async () => ({ livemode: false }) }),
  );
  await assert.rejects(
    activity({
      list: async (p) =>
        p.starting_after
          ? Promise.reject(Error("incomplete"))
          : { data: [payment], has_more: true },
    }),
  );
  await assert.rejects(
    activity({ list: async () => ({ data: [], has_more: true }) }),
  );
});

test("Google reads use separate final dates, host and event filters and omit uncertain coverage", async () => {
  Object.assign(process.env, {
    OWNER_REPORT_GA4_ENABLED: "true",
    ADMIN_GA4_PROPERTY_ID: "123",
    OWNER_REPORT_GSC_ENABLED: "true",
    ADMIN_GSC_PROPERTY: "sc-domain:saltedfocaccia.com",
  });
  const result = await channels(range, now, async (url, body) => {
    const json = JSON.stringify(body);
    if (url.includes("runReport")) {
      assert.match(json, /saltedfocaccia.com/);
      assert.match(json, /2026-12-29/);
      if (json.includes("eventCount")) assert.match(json, /add_to_cart/);
      return {
        metadata: { timeZone: "America/Los_Angeles" },
        rows: [
          {
            metricValues: [
              { value: json.includes("eventCount") ? "168" : "840" },
            ],
          },
        ],
      };
    }
    if (json.includes('"all"'))
      return {
        rows: [{ keys: ["2026-12-28"] }, { keys: ["2026-12-29"] }],
        metadata: { first_incomplete_date: "2026-12-29" },
      };
    assert.match(json, /2026-12-28/);
    assert.doesNotMatch(json, /dimensions/);
    return { rows: [{ impressions: 2400, clicks: 96 }] };
  });
  assert.deepEqual(result, sampleReport().channels);
  const failed = await channels(range, now, async () => ({ rows: [] }));
  assert.ok("reason" in failed.ga && "reason" in failed.search);
  const delayed = await channels(
    range,
    now,
    async (url) =>
      url.includes("runReport") ? new Promise(() => {}) : { rows: [] },
    10,
  );
  assert.deepEqual(delayed.ga, { reason: "timeout" });
  delete process.env.ADMIN_GA4_SERVICE_ACCOUNT_JSON;
  delete process.env.ADMIN_GSC_SERVICE_ACCOUNT_JSON;
  const missing = await channels(range, now);
  assert.ok("reason" in missing.ga && "reason" in missing.search);
});
test("shared dashboard credentials use independent Google identities and read-only scopes by default", async (t) => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = privateKey.export({ format: "pem", type: "pkcs8" });
  const gaEmail = "ga-fixture@example.iam.gserviceaccount.com";
  const searchEmail = "search-fixture@example.iam.gserviceaccount.com";
  Object.assign(process.env, {
    ADMIN_GA4_PROPERTY_ID: "123",
    ADMIN_GA4_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: gaEmail,
      private_key: key,
    }),
    ADMIN_GSC_PROPERTY: "sc-domain:saltedfocaccia.com",
    ADMIN_GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({
      client_email: searchEmail,
      private_key: key,
    }),
  });
  delete process.env.OWNER_REPORT_GA4_ENABLED;
  delete process.env.OWNER_REPORT_GSC_ENABLED;
  const scopes: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init?: RequestInit) => {
      if (url === "https://oauth2.googleapis.com/token") {
        assert.ok(init?.body instanceof URLSearchParams);
        const assertion = init.body.get("assertion");
        assert.ok(assertion);
        const claims = JSON.parse(
          Buffer.from(assertion.split(".")[1], "base64url").toString(),
        );
        const expectedEmail =
          claims.scope === "https://www.googleapis.com/auth/analytics.readonly"
            ? gaEmail
            : searchEmail;
        assert.equal(claims.iss, expectedEmail);
        scopes.push(claims.scope);
        return Response.json({ access_token: expectedEmail });
      }
      const authorization = new Headers(init?.headers).get("authorization");
      if (url.includes("runReport")) {
        assert.equal(authorization, "Bearer " + gaEmail);
        return Response.json({
          metadata: { timeZone: "America/Los_Angeles" },
          rows: [{ metricValues: [{ value: "12" }] }],
        });
      }
      assert.match(url, /searchAnalytics\/query$/);
      assert.equal(authorization, "Bearer " + searchEmail);
      if (String(init?.body).includes('"all"'))
        return Response.json({ rows: [{ keys: ["2026-12-28"] }] });
      return Response.json({ rows: [{ clicks: 4, impressions: 20 }] });
    },
  );
  const result = await channels(range, now);
  assert.deepEqual(result, {
    ga: { start: range.start, end: "2026-12-29", sessions: 12, adds: 12 },
    search: {
      start: range.start,
      end: "2026-12-28",
      clicks: 4,
      impressions: 20,
    },
  });
  assert.deepEqual([...new Set(scopes)].sort(), [
    "https://www.googleapis.com/auth/analytics.readonly",
    "https://www.googleapis.com/auth/webmasters.readonly",
  ]);
  process.env.OWNER_REPORT_GA4_ENABLED = "false";
  const searchOnly = await channels(range, now);
  assert.deepEqual(searchOnly.ga, { reason: "disabled" });
  assert.deepEqual(searchOnly.search, result.search);
  delete process.env.OWNER_REPORT_GA4_ENABLED;
  process.env.OWNER_REPORT_GSC_ENABLED = "false";
  const gaOnly = await channels(range, now);
  assert.deepEqual(gaOnly.ga, result.ga);
  assert.deepEqual(gaOnly.search, { reason: "disabled" });
  delete process.env.OWNER_REPORT_GSC_ENABLED;
  process.env.ADMIN_GSC_SERVICE_ACCOUNT_JSON = "invalid";
  const partial = await channels(range, now);
  assert.deepEqual(partial.ga, result.ga);
  assert.ok("reason" in partial.search);
  delete process.env.ADMIN_GA4_SERVICE_ACCOUNT_JSON;
  delete process.env.ADMIN_GSC_SERVICE_ACCOUNT_JSON;
});

test("reporting reader accepts secret and restricted keys for the matching mode", () => {
  for (const prefix of ["sk", "rk"]) {
    for (const mode of ["test", "live"] as const) {
      const key = [prefix, mode, "mock"].join("_");
      assert.doesNotThrow(() => stripeReader(key, mode));
      assert.throws(() => stripeReader(key, mode === "test" ? "live" : "test"));
    }
  }
  assert.throws(() => stripeReader("", "live"));
});

test("cron refuses HEAD, requires exact bearer and production gates, redacts failures", async () => {
  const secret = "a".repeat(40);
  Object.assign(process.env, {
    CRON_SECRET: secret,
    VERCEL_ENV: "production",
    NEXT_PUBLIC_SITE_URL: origin,
    MONTHLY_OWNER_REPORT_ENABLED: "false",
    ORDER_NOTIFICATION_EMAIL: mailbox,
    EMAIL_FROM: mailbox,
    RESEND_API_KEY: "fake",
    STRIPE_REPORTING_ACCOUNT_ID: "acct_mock",
    STRIPE_SECRET_KEY: ["sk", "live", "mock"].join("_"),
  });
  let calls = 0;
  const run = async (month: string) => {
    calls++;
    assert.equal(month, "2026-12");
    throw Error("secret customer data");
  };
  const call = (method = "GET", authorization = "Bearer " + secret) =>
    handleMonthlyCron(
      new Request(origin + "/api/cron/monthly-owner-report?month=2001-01", {
        method,
        headers: { authorization },
      }),
      run,
      now,
    );
  assert.equal((await call("HEAD")).status, 405);
  assert.equal((await call("GET", "bearer " + secret)).status, 401);
  assert.equal((await call()).status, 200);
  process.env.MONTHLY_OWNER_REPORT_ENABLED = "invalid";
  assert.equal((await call()).status, 200);
  delete process.env.MONTHLY_OWNER_REPORT_ENABLED;
  process.env.VERCEL_ENV = "preview";
  assert.equal((await call()).status, 200);
  process.env.VERCEL_ENV = "production";
  process.env.NEXT_PUBLIC_SITE_URL = "https://staging.example.org";
  assert.equal((await call()).status, 503);
  process.env.NEXT_PUBLIC_SITE_URL = origin;
  for (const address of [
    "",
    "other@example.org",
    mailbox + ",other@example.org",
    mailbox + "\r\nBcc: other@example.org",
  ]) {
    process.env.ORDER_NOTIFICATION_EMAIL = address;
    assert.equal((await call()).status, 503);
  }
  delete process.env.ORDER_NOTIFICATION_EMAIL;
  assert.equal((await call()).status, 503);
  assert.equal(calls, 0);
  process.env.ORDER_NOTIFICATION_EMAIL = mailbox;
  process.env.STRIPE_SECRET_KEY = ["sk", "test", "mock"].join("_");
  assert.equal((await call()).status, 503);
  assert.equal(calls, 0);
  process.env.STRIPE_SECRET_KEY = ["sk", "live", "mock"].join("_");
  const response = await call();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { status: "failed" });
  assert.equal(calls, 1);
  process.env.MONTHLY_OWNER_REPORT_ENABLED = "true";
  process.env.STRIPE_SECRET_KEY = ["rk", "live", "mock"].join("_");
  assert.equal((await call()).status, 503);
  assert.equal(calls, 2);
});

test("recovery respects a clock change on the first and admits older missed reports", () => {
  const october = period("2026-10");
  assert.equal(
    eligibleForDelivery(october, new Date("2026-11-01T16:00Z")),
    false,
  );
  assert.equal(
    eligibleForDelivery(period("2037-10"), new Date("2037-11-01T15:59Z")),
    false,
  );
  assert.equal(
    eligibleForDelivery(period("2037-10"), new Date("2037-11-01T16:00Z")),
    true,
  );
  assert.equal(eligibleForDelivery(range, new Date("2027-03-05T00:00Z")), true);
});
test("a slow Search Console read still produces an Analytics-only email", async () => {
  Object.assign(process.env, {
    OWNER_REPORT_GA4_ENABLED: "true",
    ADMIN_GA4_PROPERTY_ID: "123",
    OWNER_REPORT_GSC_ENABLED: "true",
    ADMIN_GSC_PROPERTY: "sc-domain:saltedfocaccia.com",
  });
  const report = sampleReport();
  report.channels = await channels(
    range,
    now,
    async (url) =>
      url.includes("runReport")
        ? {
            metadata: { timeZone: "America/Los_Angeles" },
            rows: [{ metricValues: [{ value: "0" }] }],
          }
        : new Promise(() => {}),
    10,
  );
  const output = await renderMonthlyReport(report, options);
  assert.match(output.text, /0 visits/);
  assert.doesNotMatch(output.html, /Search Console/);
});
