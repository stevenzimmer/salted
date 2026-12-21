import test from "node:test";
import assert from "node:assert/strict";
import { stegaEncodeSourceMap } from "@sanity/client/stega";
import {
  browserAnalyticsAllowed,
  captureAnalyticsIdentity,
  trackAddToCart,
  trackCartEvent,
  trackCheckoutEvent,
  trackSpecialOrderEvent,
  trackProductFilterSelect,
  trackProductList,
  trackViewItem,
  trackSelectItem,
  productAnalyticsItem,
} from "../src/lib/analytics";
import { productionAnalytics } from "../src/lib/analytics-policy";
import { products } from "./fixtures/catalog";

function browser(
  options: {
    origin?: string;
    enabled?: boolean;
    dnt?: string;
    gpc?: boolean;
    cookie?: string;
  } = {},
) {
  const queue: unknown[][] = [];
  const fakeWindow = {
    location: { origin: options.origin ?? "https://saltedfocaccia.com" },
    dataLayer: queue,
    gtag: undefined as ((...args: unknown[]) => void) | undefined,
    "ga-disable-G-FF1JFYJLTV": false,
  };
  const globals = {
    window: fakeWindow,
    document: {
      documentElement: {
        dataset: { ga4: options.enabled === false ? undefined : "enabled" },
      },
      cookie: options.cookie ?? "",
    },
    navigator: { doNotTrack: options.dnt, globalPrivacyControl: options.gpc },
  };
  const before = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  return {
    fakeWindow,
    queue,
    events: () =>
      queue.map((e) => Array.from(e)).filter((e) => e[0] === "event"),
    restore() {
      for (const [key, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}
const item = {
  productId: "pesto-mozzarella",
  variantId: "square",
  quantity: 2,
};

test("analytics is safe on the server", () => {
  assert.doesNotThrow(() =>
    trackCheckoutEvent("checkout_closed", { step_name: "bag", item_count: 0 }),
  );
  assert.doesNotThrow(() => trackSpecialOrderEvent("special_order_form_start"));
});
test("initialization precedes early views and custom events have no preview metadata", () => {
  const b = browser();
  try {
    trackCheckoutEvent("checkout_closed", { step_name: "bag", item_count: 0 });
    trackSpecialOrderEvent("special_order_form_start");
    trackSpecialOrderEvent("special_order_form_submit");
    assert.equal(Array.from(b.queue[0])[0], "js");
    assert.deepEqual(Array.from(b.queue[1]), ["config", "G-FF1JFYJLTV"]);
    assert.deepEqual(b.events(), [
      ["event", "checkout_closed", { step_name: "bag", item_count: 0 }],
      ["event", "special_order_form_start", { form_id: "special_order" }],
      ["event", "special_order_form_submit", { form_id: "special_order" }],
    ]);
  } finally {
    b.restore();
  }
});
test("standard cart events use catalog pricing, exact quantities and USD", () => {
  const b = browser();
  try {
    trackAddToCart({ ...item, ...{ price: 1, value: 999 } }, products);
    const other = {
      productId: "pesto-mozzarella",
      variantId: "round",
      quantity: 1,
    };
    for (const name of [
      "view_cart",
      "begin_checkout",
      "stripe_checkout_redirect",
      "remove_from_cart",
    ] as const)
      trackCartEvent(name, [item, other], products);
    assert.deepEqual(b.events()[0], [
      "event",
      "add_to_cart",
      {
        currency: "USD",
        value: 30,
        items: [
          {
            item_id: "pesto-mozzarella",
            item_name: "Pesto Mozzarella",
            item_variant: "square",
            item_category: "focaccia",
            price: 15,
            quantity: 2,
          },
        ],
      },
    ]);
    assert.deepEqual(
      b.events().map((e) => e[1]),
      [
        "add_to_cart",
        "view_cart",
        "begin_checkout",
        "stripe_checkout_redirect",
        "remove_from_cart",
      ],
    );
    for (const e of b.events().slice(1)) {
      const p = e[2] as {
        value: number;
        items: { price: number; quantity: number }[];
      };
      assert.equal(p.items.length, 2);
      assert.equal(
        p.value,
        p.items.reduce((sum, line) => sum + line.price * line.quantity, 0),
      );
    }
    assert.equal(JSON.stringify(b.events()).includes("preview_mode"), false);
    trackAddToCart({ ...item, productId: "unknown" }, products);
    trackAddToCart({ ...item, variantId: "unknown" }, products);
    for (const quantity of [0, -1, 1.5, NaN, Infinity])
      trackAddToCart({ ...item, quantity }, products);
    assert.equal(b.events().length, 5);
  } finally {
    b.restore();
  }
});
test("list, selection and detail events share product identity", () => {
  const b = browser();
  try {
    const p = productAnalyticsItem(products[0]);
    trackProductList("menu", [p]);
    trackSelectItem("menu", p);
    trackViewItem(p);
    assert.deepEqual(
      b.events().map((e) => e[1]),
      ["view_item_list", "select_item", "view_item"],
    );
    for (const e of b.events())
      assert.deepEqual((e[2] as { items: unknown[] }).items, [p]);
  } finally {
    b.restore();
  }
});
test("production restrictions, opt-outs and blocked queues prevent collection", () => {
  const prod = {
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    NEXT_PUBLIC_SITE_URL: "https://saltedfocaccia.com",
  };
  assert.equal(productionAnalytics(prod as NodeJS.ProcessEnv), true);
  for (const change of [
    { NODE_ENV: "test" },
    { VERCEL_ENV: "preview" },
    { VERCEL_ENV: "development" },
    { NEXT_PUBLIC_SITE_URL: "http://localhost:3000" },
  ])
    assert.equal(
      productionAnalytics({ ...prod, ...change } as NodeJS.ProcessEnv),
      false,
    );
  for (const options of [
    { origin: "http://localhost:3000" },
    { enabled: false },
    { dnt: "1" },
    { gpc: true },
  ]) {
    const b = browser(options);
    try {
      assert.equal(browserAnalyticsAllowed(), false);
      trackAddToCart(item, products);
      assert.deepEqual(b.events(), []);
    } finally {
      b.restore();
    }
  }
  const b = browser();
  try {
    Object.defineProperty(b.fakeWindow, "dataLayer", {
      get() {
        throw new Error("blocked");
      },
    });
    assert.doesNotThrow(() => trackAddToCart(item, products));
    b.fakeWindow["ga-disable-G-FF1JFYJLTV"] = true;
    assert.equal(browserAnalyticsAllowed(), false);
  } finally {
    b.restore();
  }
});
test("capture uses only existing Google identifiers and respects missing cookies and opt-out", async () => {
  const b = browser({ cookie: "_ga=GA1.1.123456.1700000000" });
  try {
    b.fakeWindow.gtag = (...args) => {
      const callback = args[3] as (value: unknown) => void;
      callback(args[2] === "client_id" ? "123456.1700000000" : 1700000001);
    };
    assert.deepEqual(await captureAnalyticsIdentity(), {
      clientId: "123456.1700000000",
      sessionId: 1700000001,
    });
    b.queue.push(["consent", "update", { analytics_storage: "denied" }]);
    assert.equal(await captureAnalyticsIdentity(), undefined);
    b.queue.push(["consent", "update", { analytics_storage: "granted" }]);
    b.fakeWindow["ga-disable-G-FF1JFYJLTV"] = true;
    assert.equal(await captureAnalyticsIdentity(), undefined);
  } finally {
    b.restore();
  }
  const missing = browser();
  try {
    assert.equal(await captureAnalyticsIdentity(), undefined);
  } finally {
    missing.restore();
  }
});
test("filter analytics strips CMS metadata and preserves zero results", () => {
  const b = browser();
  try {
    const { label } = stegaEncodeSourceMap(
      { label: "Seasonal" },
      {
        documents: [{ _id: "commerceCopy", _type: "commerceCopy" }],
        paths: ["$['label']"],
        mappings: {
          "$['label']": {
            type: "value",
            source: { type: "documentValue", document: 0, path: 0 },
          },
        },
      },
      { enabled: true, studioUrl: "/studio", filter: () => true },
    );
    trackProductFilterSelect({
      filter_id: "seasonal-filter",
      filter_label: label,
      category_id: "category-seasonal",
      show_all: false,
      result_count: 0,
    });
    assert.deepEqual(b.events()[0], [
      "event",
      "product_filter_select",
      {
        filter_id: "seasonal-filter",
        filter_label: "Seasonal",
        category_id: "category-seasonal",
        show_all: false,
        result_count: 0,
      },
    ]);
  } finally {
    b.restore();
  }
});
