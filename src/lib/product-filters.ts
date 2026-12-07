import type { CommerceCopy } from "../../sanity.types";
import { clean, hasText } from "@/sanity/lib/content";

export function productFilters(copy: CommerceCopy["product"]) {
  return (copy?.filters ?? []).flatMap((filter) => {
    const category = clean(filter.category?._ref);
    const showAll = filter.showAll === true;
    return hasText(filter.label) && (showAll || hasText(category))
      ? [{ key: filter._key, label: filter.label, category, showAll }]
      : [];
  });
}
