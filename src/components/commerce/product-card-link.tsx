"use client";

import Link from "next/link";
import { useProductSelection } from "./product-selection";
import { productAnalyticsItem, trackSelectItem } from "@/lib/analytics";
import { createContext, useContext, type ComponentProps } from "react";

export const StorefrontFilterContext = createContext<string | undefined>(
  undefined,
);

type ProductCardLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  slug: string;
  listId?: string;
};

export function ProductCardLink({
  slug,
  listId,
  onClick,
  ...props
}: ProductCardLinkProps) {
  const { product, variant } = useProductSelection();
  const filter = useContext(StorefrontFilterContext);
  const path = `/products/${slug}`;
  const href = filter ? `${path}?${new URLSearchParams({ filter })}` : path;

  return (
    <Link
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && listId)
          trackSelectItem(listId, productAnalyticsItem(product, variant));
      }}
    />
  );
}
