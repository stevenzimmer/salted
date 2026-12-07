import test from "node:test";
import assert from "node:assert/strict";
import { buildPickupSchedule as buildSchedule } from "../src/commerce/schedule-model";
import {
  nextMenuPickup,
  pickupDateForCart,
  validPickupDates,
} from "../src/lib/availability";
import {
  nextPickupMonthRelease,
  pickupCalendarInput,
  pickupCutoff,
} from "../src/lib/pickup-policy";
import { scheduleInput } from "../src/lib/schedule-validation";
import type { Catalog } from "../src/commerce/catalog";

const catalog: Catalog = [
  {
    _id: "bread",
    id: "bread",
    active: true,
    displayName: "Bread",
    variants: [
      { id: "loaf", active: true, label: "Loaf", price: 1200 },
      { id: "off", active: false, label: "Off", price: 2400 },
    ],
  },
];
const cart = [{ productId: "bread", variantId: "loaf", quantity: 20 }];
const now = new Date("2026-11-07T19:00:00Z");
const buildPickupSchedule = (
  catalog: Catalog,
  blackoutDates: unknown,
  extraPickupDates?: unknown,
) =>
  buildSchedule(
    catalog,
    pickupCalendarInput.parse({ blackoutDates, extraPickupDates }),
  );

test("the menu shows the first orderable Friday and hides dates without offerings", () => {
  const schedule = buildPickupSchedule(catalog, ["2026-11-20", "2026-11-27"]);
  const cutoff = pickupCutoff("2026-11-13");
  assert.equal(
    nextMenuPickup(schedule, new Date(cutoff.getTime() - 1))?.date,
    "2026-11-13",
  );
  assert.equal(nextMenuPickup(schedule, cutoff)?.date, "2026-12-04");
  assert.equal(
    nextMenuPickup(buildPickupSchedule(catalog, []), cutoff)?.date,
    "2026-11-20",
  );
  assert.equal(nextMenuPickup(buildPickupSchedule([], []), now), undefined);
  assert.equal(nextMenuPickup({ dates: [], availability: [] }, now), undefined);
});

test("Fridays in the open month need no database rows, weekly menus, or stock", () => {
  const schedule = scheduleInput.parse(
    JSON.parse(JSON.stringify(buildPickupSchedule(catalog, null))),
  );
  assert.deepEqual(schedule.dates, []);
  assert.deepEqual(schedule.availability, []);
  assert.deepEqual(
    validPickupDates(cart, schedule, now).map(({ date }) => date),
    ["2026-11-13", "2026-11-20", "2026-11-27"],
  );
  assert.ok(pickupDateForCart(cart, schedule, "2026-11-13", now));
  for (const day of [
    "2026-11-12",
    "2026-11-14",
    "2026-11-06",
    "2026-02-30",
    "2026-12-04",
    "2098-01-03",
  ])
    assert.equal(pickupDateForCart(cart, schedule, day, now), undefined);
});

test("published blackouts close only their dates; clearing the list reopens them", () => {
  const schedule = buildPickupSchedule(catalog, ["2026-11-13", "2026-12-25"]);
  assert.equal(pickupDateForCart(cart, schedule, "2026-11-13", now), undefined);
  assert.equal(pickupDateForCart(cart, schedule, "2026-12-25", now), undefined);
  assert.ok(pickupDateForCart(cart, schedule, "2026-11-20", now));
  assert.ok(
    pickupDateForCart(
      cart,
      buildPickupSchedule(catalog, []),
      "2026-11-13",
      now,
    ),
  );
  assert.ok(
    pickupDateForCart(
      cart,
      buildPickupSchedule(catalog, undefined),
      "2026-11-13",
      now,
    ),
  );
});

test("extra weekdays are ordered with Fridays, deduplicated, and subject to blackouts and cutoff", () => {
  const schedule = scheduleInput.parse(
    buildPickupSchedule(
      catalog,
      ["2026-11-12"],
      ["2098-01-04", "2026-11-10", "2026-11-12", "2026-11-13", "2026-11-10"],
    ),
  );
  assert.deepEqual(
    validPickupDates(cart, schedule, now)
      .slice(0, 3)
      .map(({ date }) => date),
    ["2026-11-10", "2026-11-13", "2026-11-20"],
  );
  assert.equal(nextMenuPickup(schedule, now)?.date, "2026-11-10");
  assert.equal(
    nextMenuPickup(schedule, pickupCutoff("2026-11-10"))?.date,
    "2026-11-13",
  );
  assert.equal(pickupDateForCart(cart, schedule, "2026-11-12", now), undefined);
  assert.equal(pickupDateForCart(cart, schedule, "2098-01-04", now), undefined);
  assert.equal(
    pickupDateForCart(
      cart,
      buildPickupSchedule(catalog, [], null),
      "2026-11-10",
      now,
    ),
    undefined,
  );
});

test("December's last published pickup cutoff releases January and only January", () => {
  const schedule = buildPickupSchedule(
    catalog,
    ["2026-12-18", "2026-12-25", "2027-01-01"],
    ["2026-12-15", "2026-12-24"],
  );
  const cutoff = new Date("2026-12-23T07:59:59Z");
  const before = new Date(cutoff.getTime() - 1);
  const december = nextMenuPickup(schedule, before);
  assert.ok(december && schedule.recurring);
  assert.deepEqual(nextPickupMonthRelease(schedule.recurring, december), {
    firstPickupDate: "2027-01-08",
    opensAt: cutoff,
  });
  assert.deepEqual(
    validPickupDates(cart, schedule, before).map(({ date }) => date),
    ["2026-12-24"],
  );
  assert.equal(nextMenuPickup(schedule, before)?.date, "2026-12-24");
  assert.equal(
    pickupDateForCart(cart, schedule, "2027-01-08", before),
    undefined,
  );
  assert.deepEqual(
    validPickupDates(cart, schedule, cutoff).map(({ date }) => date),
    ["2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29"],
  );
  assert.equal(nextMenuPickup(schedule, cutoff)?.date, "2027-01-08");
  assert.equal(
    pickupDateForCart(cart, schedule, "2026-12-24", cutoff),
    undefined,
  );
  assert.equal(
    pickupDateForCart(cart, schedule, "2027-02-05", cutoff),
    undefined,
  );
});

test("an unreleased month with no pickup dates is skipped after the open month closes", () => {
  const schedule = buildPickupSchedule(catalog, [
    "2027-02-05",
    "2027-02-12",
    "2027-02-19",
    "2027-02-26",
  ]);
  const cutoff = pickupCutoff("2027-01-29");
  const before = new Date(cutoff.getTime() - 1);
  const january = nextMenuPickup(schedule, before);
  assert.ok(january && schedule.recurring);
  assert.deepEqual(nextPickupMonthRelease(schedule.recurring, january), {
    firstPickupDate: "2027-03-05",
    opensAt: cutoff,
  });
  assert.equal(nextMenuPickup(schedule, before)?.date, "2027-01-29");
  assert.equal(
    pickupDateForCart(cart, schedule, "2027-03-05", before),
    undefined,
  );
  assert.deepEqual(
    validPickupDates(cart, schedule, cutoff).map(({ date }) => date),
    ["2027-03-05", "2027-03-12", "2027-03-19", "2027-03-26"],
  );
});

test("recurring dates enforce the complete active cart and per-line limit, with no inventory caps", () => {
  const schedule = buildPickupSchedule(catalog, []);
  for (const items of [
    [],
    [...cart, { ...cart[0], variantId: "off", quantity: 1 }],
    [{ ...cart[0], productId: "missing" }],
    [{ ...cart[0], quantity: 21 }],
    [{ ...cart[0], quantity: 1.5 }],
    [{ ...cart[0], quantity: 0 }],
    [...cart, { ...cart[0], quantity: 1 }],
  ])
    assert.equal(
      pickupDateForCart(items, schedule, "2026-11-13", now),
      undefined,
    );
  assert.equal(
    pickupDateForCart(
      cart,
      buildPickupSchedule([{ ...catalog[0], active: false }], []),
      "2026-11-13",
      now,
    ),
    undefined,
  );
});

test("Wednesday Pacific cutoff is enforced at the exact instant across DST", () => {
  const schedule = buildPickupSchedule(catalog, []);
  for (const day of ["2027-03-12", "2027-03-19", "2027-11-05", "2027-11-12"]) {
    const cutoff = pickupCutoff(day);
    assert.ok(
      pickupDateForCart(cart, schedule, day, new Date(cutoff.getTime() - 1)),
    );
    assert.equal(pickupDateForCart(cart, schedule, day, cutoff), undefined);
  }
});

test("malformed stored CMS dates and recurring wire data fail closed", () => {
  for (const dates of [["2026-02-30"], [null], "2026-11-13", {}]) {
    assert.throws(() => buildPickupSchedule(catalog, dates));
    assert.throws(() => buildPickupSchedule(catalog, [], dates));
    assert.equal(
      scheduleInput.safeParse({
        dates: [],
        availability: [],
        recurring: { blackoutDates: dates, offerings: [] },
      }).success,
      false,
    );
  }
});

test("extra Tuesday pickups use the Sunday evening offset on DST transition days", () => {
  const days = [
    ["2027-03-16", "2027-03-15T06:59:59.000Z"],
    ["2027-11-09", "2027-11-08T07:59:59.000Z"],
  ];
  const schedule = buildPickupSchedule(
    catalog,
    [],
    days.map(([day]) => day),
  );
  for (const [day, expectedCutoff] of days) {
    const cutoff = pickupCutoff(day);
    assert.equal(cutoff.toISOString(), expectedCutoff);
    assert.ok(
      pickupDateForCart(cart, schedule, day, new Date(cutoff.getTime() - 1)),
    );
    assert.equal(pickupDateForCart(cart, schedule, day, cutoff), undefined);
  }
});
