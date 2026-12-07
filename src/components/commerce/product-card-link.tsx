"use client";

import Link from "next/link";
import { createContext, useContext, type ComponentProps } from "react";

export const StorefrontFilterContext = createContext<string | undefined>(
  undefined,
);

type ProductCardLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  slug: string;
};

export function ProductCardLink({ slug, ...props }: ProductCardLinkProps) {
  const filter = useContext(StorefrontFilterContext);
  const path = `/products/${slug}`;
  const href = filter ? `${path}?${new URLSearchParams({ filter })}` : path;

  return <Link {...props} href={href} />;
}
