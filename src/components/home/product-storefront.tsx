"use client";

import type { CommerceCopy } from "../../../sanity.types";
import { useSearchParams } from "next/navigation";
import { hasText } from "@/sanity/lib/content";
import { Text } from "@/components/cms/text";
import { StorefrontFilterContext } from "@/components/commerce/product-card-link";
import type { ReactNode } from "react";
import { trackProductFilterSelect } from "@/lib/analytics";
import { ProductListAnalytics } from "@/components/commerce/product-analytics";
import type { EcommerceItem } from "@/lib/ecommerce";
import { productFilters } from "@/lib/product-filters";

export function ProductStorefront({
  items,
  copy,
}: {
  copy?: CommerceCopy["product"];
  items: {
    id: string;
    category: string;
    content: ReactNode;
    analyticsItem: EcommerceItem;
  }[];
}) {
  const selectedKey = useSearchParams()?.get("filter");
  const filters = productFilters(copy);
  const selectedFilter = filters.find((filter) => filter.key === selectedKey);
  const currentFilter = selectedFilter ?? filters[0];

  function selectFilter(filter: (typeof filters)[number]) {
    const url = new URL(window.location.href);
    url.searchParams.set("filter", filter.key);
    url.hash = "products";
    if (url.href !== window.location.href) {
      window.history.replaceState(null, "", url);
    }

    if (currentFilter?.key === filter.key) return;
    trackProductFilterSelect({
      filter_id: filter.key,
      filter_label: filter.label,
      category_id: filter.showAll ? "all" : filter.category,
      show_all: filter.showAll,
      result_count: items.filter(
        (item) => filter.showAll || item.category === filter.category,
      ).length,
    });
  }

  const visible = items.filter(
    (item) =>
      !currentFilter ||
      currentFilter.showAll ||
      item.category === currentFilter.category,
  );
  if (!items.length) return null;
  return (
    <>
      <ProductListAnalytics
        listId="menu"
        items={visible.map((item) => item.analyticsItem)}
      />
      {filters.length || hasText(copy?.menuNote) ? (
        <div className="storefront-toolbar">
          {filters.length ? (
            <div
              className="product-filters"
              role="group"
              aria-label="Filter the menu"
            >
              {filters.map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  aria-pressed={currentFilter?.key === filter.key}
                  onClick={() => selectFilter(filter)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          ) : null}
          <Text value={copy?.menuNote} />
        </div>
      ) : null}
      <StorefrontFilterContext value={selectedFilter?.key}>
        <div className="product-grid" aria-live="polite">
          {visible.map((item) => (
            <div key={item.id}>{item.content}</div>
          ))}
        </div>
      </StorefrontFilterContext>
    </>
  );
}
