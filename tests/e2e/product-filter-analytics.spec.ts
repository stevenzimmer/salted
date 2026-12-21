import { test, expect, type Page } from "@playwright/test";

async function filterEvents(page: Page) {
  return page.evaluate(() => {
    const browser = window as Window & { dataLayer?: unknown[] };
    return (browser.dataLayer ?? [])
      .map((entry) => Array.from(entry as IArguments))
      .filter(
        (entry) => entry[0] === "event" && entry[1] === "product_filter_select",
      );
  });
}

test.beforeEach(async ({ page }) => {
  await page.route(
    /https:\/\/[^/]*(googletagmanager|google-analytics)\.com\//,
    (route) => route.abort(),
  );
});

test("local filter changes suppress analytics while preserving keyboard activation", async ({
  page,
}) => {
  await page.goto("/");
  const filters = page.locator(".product-filters button");
  await expect(filters.first()).toBeVisible();
  expect(await filters.count()).toBeGreaterThan(1);
  expect(await filterEvents(page)).toEqual([]);
  await filters.first().click();
  expect(await filterEvents(page)).toEqual([]);
  await filters.nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(filters.nth(1)).toHaveAttribute("aria-pressed", "true");
  expect(await filterEvents(page)).toEqual([]);
  await filters.nth(1).click();
  expect(await filterEvents(page)).toEqual([]);
  await filters.first().click();
  await expect(filters.first()).toHaveAttribute("aria-pressed", "true");
  expect(await filterEvents(page)).toEqual([]);
  await expect(page.locator('script[src*="googletagmanager"]')).toHaveCount(0);
});

test("filter deep links survive reloads and both ways back from a product", async ({
  page,
}) => {
  await page.goto("/?utm_source=filter-qa");
  const filters = page.locator(".product-filters button");
  const selected = page
    .getByRole("group", { name: "Filter the menu" })
    .getByRole("button", { name: "All the good stuff", exact: true });
  await selected.click();
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\?utm_source=filter-qa&filter=[^#]+#products$/);

  const storefrontUrl = new URL(page.url());
  const filter = storefrontUrl.searchParams.get("filter") ?? "";
  const card = page.locator("#products .product-card").first();
  const title = card.locator(".product-heading a");
  const image = card.locator(".product-image-link");

  await page.reload();
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(title).toHaveAttribute("href", /\?filter=.+/);
  const productUrl = new URL(
    (await title.getAttribute("href")) ?? "",
    storefrontUrl,
  );
  expect(productUrl.searchParams.get("filter")).toBe(filter);
  await expect(image).toHaveAttribute(
    "href",
    productUrl.pathname + productUrl.search,
  );

  await title.click();
  await expect(page).toHaveURL(productUrl.href);
  await page.goBack();
  await expect(page).toHaveURL(storefrontUrl.href);
  await expect(selected).toHaveAttribute("aria-pressed", "true");

  await image.click();
  const backHref = `/?${new URLSearchParams({ filter })}#products`;
  const backLink = page.locator(".back-link");
  await expect(backLink).toHaveAttribute("href", backHref);
  await backLink.click();
  await expect(page).toHaveURL(new URL(backHref, storefrontUrl).href);
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(selected).toBeInViewport();

  await page.goto("/?filter=unknown-filter#products");
  await expect(filters.first()).toHaveAttribute("aria-pressed", "true");
  await page.goto(productUrl.pathname);
  await expect(backLink).toHaveAttribute("href", "/#products");
});
