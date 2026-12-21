import { resolveCart } from "@/lib/cart";
import { clean } from "@/sanity/lib/content";
import type { CartItem, Product, ProductVariant } from "@/types/content";
import { GA4_MEASUREMENT_ID, GA4_ORIGIN } from "./analytics-policy";
import {
  analyticsIdentity,
  type AnalyticsIdentity,
  type EcommerceItem,
  type EcommercePayload,
} from "./ecommerce";

export type CheckoutStep = "bag" | "pickup" | "payment_preview";
type CartContext = { item_count: number };
type CheckoutEvents = {
  add_to_cart_blocked: {
    item_id: string;
    item_variant: string;
    requested_quantity: number;
    cart_quantity: number;
    available_quantity: number;
    reason_code: "quantity_limit";
  };
  pickup_dates_unavailable: CartContext & {
    step_name: "pickup";
    available_date_count: 0;
  };
  pickup_date_selected: CartContext & {
    pickup_date: string;
    available_date_count: number;
  };
  checkout_step_view: CartContext & {
    step_name: CheckoutStep;
    available_date_count: number;
  };
  checkout_back: CartContext & {
    from_step: CheckoutStep;
    to_step: CheckoutStep;
  };
  checkout_closed: CartContext & { step_name: CheckoutStep };
};

type AnalyticsWindow = Window & {
  "ga-disable-G-FF1JFYJLTV"?: boolean;
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

export function browserAnalyticsAllowed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const browser = window as AnalyticsWindow;
    if (
      window.location.origin !== GA4_ORIGIN ||
      document.documentElement.dataset.ga4 !== "enabled" ||
      navigator.doNotTrack === "1" ||
      (navigator as Navigator & { globalPrivacyControl?: boolean })
        .globalPrivacyControl ||
      browser[`ga-disable-${GA4_MEASUREMENT_ID}`]
    )
      return false;
    // Respect an explicit Google consent-mode decision, including withdrawal
    // when a previously granted analytics cookie still exists.
    let storage: unknown;
    for (const entry of browser.dataLayer ?? []) {
      if (
        !Array.isArray(entry) &&
        Object.prototype.toString.call(entry) !== "[object Arguments]"
      )
        continue;
      const [command, action, value] = Array.from(entry as ArrayLike<unknown>);
      if (
        command === "consent" &&
        (action === "default" || action === "update") &&
        value &&
        typeof value === "object" &&
        "analytics_storage" in value
      )
        storage = value.analytics_storage;
    }
    return storage !== "denied";
  } catch {
    return false;
  }
}

export function productAnalyticsItem(
  product: Product,
  variant?: ProductVariant,
  quantity = 1,
): EcommerceItem {
  const representative =
    variant ??
    (product.active
      ? product.variants
          .filter((v) => v.active !== false)
          .reduce<ProductVariant | undefined>(
            (lowest, v) => (!lowest || v.price < lowest.price ? v : lowest),
            undefined,
          )
      : undefined);
  return {
    item_id: product.id,
    item_name: clean(product.name),
    item_category: product.category,
    ...(representative
      ? { item_variant: representative.id, price: representative.price / 100 }
      : {}),
    quantity,
  };
}

export function cartAnalyticsPayload(
  items: CartItem[],
  products: Product[],
  includeInactive = false,
): EcommercePayload {
  const lines = includeInactive
    ? items.flatMap((item) => {
        const product = products.find((p) => p.id === item.productId);
        const variant = product?.variants.find((v) => v.id === item.variantId);
        return product && variant
          ? [
              {
                ...item,
                product,
                variant,
                lineTotal: variant.price * item.quantity,
              },
            ]
          : [];
      })
    : resolveCart(items, products);
  return {
    currency: "USD",
    value: lines.reduce((sum, line) => sum + line.lineTotal, 0) / 100,
    items: lines.map((line) =>
      productAnalyticsItem(line.product, line.variant, line.quantity),
    ),
  };
}

export function trackCartEvent(
  name:
    | "add_to_cart"
    | "remove_from_cart"
    | "view_cart"
    | "begin_checkout"
    | "stripe_checkout_redirect",
  items: CartItem[],
  products: Product[],
): void {
  const payload = cartAnalyticsPayload(
    items.filter(
      (item) => Number.isSafeInteger(item.quantity) && item.quantity > 0,
    ),
    products,
    name === "remove_from_cart",
  );
  if (payload.items.length) sendEvent(name, payload);
}
export function trackAddToCart(item: CartItem, products: Product[]): void {
  trackCartEvent("add_to_cart", [item], products);
}
export function trackProductList(listId: string, items: EcommerceItem[]): void {
  if (items.length)
    sendEvent("view_item_list", { item_list_id: listId, items });
}
export function trackSelectItem(listId: string, item: EcommerceItem): void {
  sendEvent("select_item", { item_list_id: listId, items: [item] });
}
export function trackViewItem(item: EcommerceItem): void {
  sendEvent("view_item", {
    currency: "USD",
    ...(item.price !== undefined ? { value: item.price } : {}),
    items: [item],
  });
}
export function trackCheckoutEvent<Name extends keyof CheckoutEvents>(
  name: Name,
  parameters: CheckoutEvents[Name],
): void {
  sendEvent(name, parameters);
}
export function trackSpecialOrderEvent(
  name: "special_order_form_start" | "special_order_form_submit",
): void {
  sendEvent(name, { form_id: "special_order" });
}
export function trackProductFilterSelect(parameters: {
  filter_id: string;
  filter_label: string;
  category_id: string;
  show_all: boolean;
  result_count: number;
}): void {
  sendEvent("product_filter_select", {
    ...parameters,
    filter_label: clean(parameters.filter_label),
  });
}
// Initialize before any queued ecommerce events, including initial view effects.
export function initializeAnalytics(): AnalyticsWindow["gtag"] {
  if (!browserAnalyticsAllowed()) return;
  const browser = window as AnalyticsWindow;
  try {
    if (browser.gtag) return browser.gtag;
    const queue = (browser.dataLayer ??= []);
    // Google tag commands use the native Arguments object.
    function gtag() {
      // eslint-disable-next-line prefer-rest-params
      queue.push(arguments);
    }
    browser.gtag = gtag;
    browser.gtag("js", new Date());
    browser.gtag("config", GA4_MEASUREMENT_ID);
    return browser.gtag;
  } catch {
    return undefined;
  }
}
function sendEvent(name: string, parameters: object): void {
  try {
    initializeAnalytics()?.("event", name, parameters);
  } catch {
    /* Analytics cannot interrupt checkout. */
  }
}

export async function captureAnalyticsIdentity(): Promise<
  AnalyticsIdentity | undefined
> {
  if (!browserAnalyticsAllowed()) return;
  try {
    const tag = (window as AnalyticsWindow).gtag;
    if (!tag) return;
    // A durable GA cookie is required. In particular, do not use transient
    // identifiers returned by a cookieless/denied-consent Google tag.
    const cookie = document.cookie
      .split("; ")
      .find((c) => c.startsWith("_ga="));
    const cookieId = cookie?.match(/^_ga=GA\d+\.\d+\.(\d+\.\d+)$/)?.[1];
    if (!cookieId) return;
    const get = (field: string) =>
      new Promise<unknown>((resolve) => {
        const timer = setTimeout(() => resolve(undefined), 300);
        try {
          tag("get", GA4_MEASUREMENT_ID, field, (value: unknown) => {
            clearTimeout(timer);
            resolve(value);
          });
        } catch {
          clearTimeout(timer);
          resolve(undefined);
        }
      });
    const [clientId, sessionId] = await Promise.all([
      get("client_id"),
      get("session_id"),
    ]);
    if (!browserAnalyticsAllowed() || clientId !== cookieId) return;
    const parsed = analyticsIdentity.safeParse({
      clientId,
      ...(typeof sessionId === "number" ||
      (typeof sessionId === "string" && /^\d+$/.test(sessionId))
        ? { sessionId: Number(sessionId) }
        : {}),
    });
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
