import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { render } from "react-email";
import {
  pickupReminderDate,
  deliverPickupReminders,
} from "../src/commerce/pickup-reminders";
import { handlePickupReminderCron } from "../src/commerce/pickup-reminder-cron";
import {
  PickupReminderEmail,
  pickupReminderSubject,
  type PickupReminderEmailProps,
} from "../src/emails/pickup-reminder";
import { initialOrderEmailCopy } from "../scripts/migrations/order-email";
import {
  initialPickupReminderCopy,
  migratePickupReminderCopy,
} from "../scripts/migrations/pickup-reminder";

test("Vercel configuration defines exactly the monthly report and daily pickup reminder schedules", () => {
  const config: {
    fluid?: unknown;
    crons?: unknown;
    schedules?: unknown;
  } = JSON.parse(
    readFileSync(new URL("../vercel.json", import.meta.url), "utf8"),
  );
  assert.equal(config.fluid, true);
  assert.equal(Object.hasOwn(config, "crons"), false);
  assert.deepEqual(config.schedules, {
    "monthly-owner-report": {
      schedule: "0 8 1 * *",
      timezone: "America/Los_Angeles",
      path: "/api/cron/monthly-owner-report",
      requestMethod: "GET",
    },
    "pickup-reminders": {
      schedule: "0 9 * * *",
      timezone: "America/Los_Angeles",
      path: "/api/cron/pickup-reminders",
      requestMethod: "GET",
    },
  });
});

test("pickup reminders start at 9am Pacific across weekdays and DST, and recovery stops at 2pm", () => {
  for (const [date, offset] of [
    ["2026-03-06", "-08:00"],
    ["2026-03-13", "-07:00"],
    ["2026-10-30", "-07:00"],
    ["2026-11-06", "-08:00"],
    ["2026-03-08", "-07:00"],
    ["2026-11-19", "-08:00"],
    ["2026-11-21", "-08:00"],
  ]) {
    for (const clock of ["09:00:00", "09:59:59"]) {
      assert.equal(
        pickupReminderDate(new Date(`${date}T${clock}${offset}`)),
        date,
      );
    }
    for (const clock of [
      "00:00:00",
      "08:59:59",
      "10:00:00",
      "14:00:00",
      "23:59:59",
    ])
      assert.equal(
        pickupReminderDate(new Date(`${date}T${clock}${offset}`)),
        null,
      );
    assert.equal(
      pickupReminderDate(new Date(`${date}T13:59:59${offset}`), true),
      date,
    );
    assert.equal(
      pickupReminderDate(new Date(`${date}T14:00:00${offset}`), true),
      null,
    );
  }
});

const props: PickupReminderEmailProps = {
  copy: { ...initialOrderEmailCopy, ...initialPickupReminderCopy },
  confirmationUrl: "https://saltedfocaccia.com/order/open#confirmation=example",
  wordmarkUrl: "https://saltedfocaccia.com/images/brand/email-wordmark.png",
  order: {
    number: "SF-EXAMPLE",
    customerName: "Private Customer",
    customerEmail: "private@example.invalid",
    customerPhone: "+15555555555",
    totalCents: 4800,
    pickup: {
      date: "2026-11-20",
      startTime: "14:00:00",
      endTime: "18:00:00",
      timezone: "America/Los_Angeles",
    },
    items: [
      {
        name: "Focaccia <script>",
        variant: "Whole",
        quantity: 2,
        lineTotalCents: 4800,
      },
    ],
  },
};
test("reminder subject and pickup details use the weekday saved on the order", async () => {
  const { reminderSubject } = initialPickupReminderCopy;
  const order = {
    ...props.order,
    pickup: { ...props.order.pickup, date: "2026-12-15" },
  };
  assert.equal(
    pickupReminderSubject(reminderSubject, order.number, order.pickup.date),
    "Your focaccia is calling · Tuesday · SF-EXAMPLE",
  );
  assert.equal(
    pickupReminderSubject(reminderSubject, order.number, "2026-12-18"),
    "Your focaccia is calling · Friday · SF-EXAMPLE",
  );
  assert.equal(
    pickupReminderSubject(" ", order.number, order.pickup.date),
    order.number,
  );

  const template = createElement(PickupReminderEmail, { ...props, order });
  for (const output of [
    await render(template),
    await render(template, { plainText: true }),
  ]) {
    assert.match(output, /Tuesday, December 15, 2026/);
    assert.doesNotMatch(output, /Friday|weekend/);
  }
});
test("reminder uses the confirmation branding, playful CMS copy, pickup details and saved order summary", async () => {
  const template = createElement(PickupReminderEmail, props);
  const html = await render(template);
  const text = await render(template, { plainText: true });
  assert.match(html, /email-wordmark\.png/);
  assert.match(html, /rgb\(250,243,231\)/);
  assert.match(html, /Focaccia &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  for (const output of [html, text]) {
    assert.ok(
      output
        .toLowerCase()
        .includes(initialPickupReminderCopy.reminderHeading.toLowerCase()),
    );
    assert.match(output, /November 20, 2026/);
    assert.match(output, /2–6pm/);
    assert.ok(output.includes(initialOrderEmailCopy.pickupAddress));
    assert.match(output, /Whole/);
    assert.match(output, /\$48/);
    assert.match(output, /SF-EXAMPLE/);
    assert.match(output, /order\/open#confirmation=example/);
    assert.doesNotMatch(
      output,
      /Private Customer|private@example.invalid|15555555555|View Stripe receipt|Your order is confirmed/,
    );
  }
  assert.ok(Buffer.byteLength(html) < 102_000);
});
test("cleared reminder fields remove copy and address without confirmation or migration fallbacks", async () => {
  const html = await render(
    createElement(PickupReminderEmail, { ...props, copy: {} }),
  );
  assert.doesNotMatch(
    html,
    /hot date|Your order is confirmed|Mountaingate|Google Maps/,
  );
  assert.match(html, /SF-EXAMPLE/);
  for (const group of [undefined, null, {}, { _type: "object" }])
    assert.equal(migratePickupReminderCopy({ orderEmail: group }), null);
  assert.deepEqual(
    migratePickupReminderCopy({ orderEmail: initialOrderEmailCopy }),
    Object.fromEntries(
      Object.entries(initialPickupReminderCopy).map(([key, value]) => [
        `orderEmail.${key}`,
        value,
      ]),
    ),
  );
  assert.equal(
    migratePickupReminderCopy({
      orderEmail: {
        customerHeading: "Edited",
        reminderSubject: "",
        reminderHeading: null,
        reminderBody: "Edited reminder",
      },
    }),
    null,
  );
});
test("outside the reminder window no database, CMS or email service is called", async () => {
  const result = await deliverPickupReminders({
    now: () => new Date("2026-11-20T08:59:59-08:00"),
    database: async () => {
      throw new Error("Unexpected database access");
    },
  });
  assert.equal(result.skipped, true);
});
test("cron fails closed, disables previews, returns only counts and reports incomplete deliveries", async () => {
  const keys = [
    "CRON_SECRET",
    "PICKUP_REMINDERS_ENABLED",
    "VERCEL_ENV",
  ] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  let calls = 0;
  const run = async () => {
    calls++;
    return { sent: 1, failed: 0, remaining: 0, needsReview: 0, skipped: false };
  };
  const secret = "synthetic-cron-secret-at-least-32-characters";
  const request = (token = secret) =>
    new Request("https://saltedfocaccia.com/api/cron/pickup-reminders", {
      headers: { authorization: `Bearer ${token}` },
    });
  try {
    delete process.env.CRON_SECRET;
    assert.equal((await handlePickupReminderCron(request(), run)).status, 503);
    process.env.CRON_SECRET = secret;
    assert.equal(
      (await handlePickupReminderCron(request("wrong"), run)).status,
      401,
    );
    process.env.PICKUP_REMINDERS_ENABLED = "false";
    assert.equal((await handlePickupReminderCron(request(), run)).status, 200);
    process.env.PICKUP_REMINDERS_ENABLED = "true";
    process.env.VERCEL_ENV = "preview";
    assert.equal((await handlePickupReminderCron(request(), run)).status, 200);
    assert.equal(calls, 0);
    process.env.VERCEL_ENV = "production";
    const success = await handlePickupReminderCron(request(), run);
    assert.equal(success.status, 200);
    assert.equal(success.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await success.json(), await run());
    assert.equal(
      (
        await handlePickupReminderCron(request(), async () => ({
          ...(await run()),
          remaining: 1,
        }))
      ).status,
      503,
    );
    const failure = await handlePickupReminderCron(request(), async () => {
      throw new Error("private provider response");
    });
    assert.equal(failure.status, 503);
    assert.doesNotMatch(await failure.text(), /private provider response/);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
