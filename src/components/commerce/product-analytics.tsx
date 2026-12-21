"use client";
import { useEffect, useRef } from "react";
import { trackProductList, trackViewItem } from "@/lib/analytics";
import type { EcommerceItem } from "@/lib/ecommerce";

export function ProductListAnalytics({
  listId,
  items,
}: {
  listId: string;
  items: EcommerceItem[];
}) {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = JSON.stringify([listId, items.map((i) => i.item_id)]);
    if (key === last.current) return;
    last.current = key;
    trackProductList(listId, items);
  }, [listId, items]);
  return null;
}
export function ProductViewAnalytics({ item }: { item: EcommerceItem }) {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (last.current === item.item_id) return;
    last.current = item.item_id;
    trackViewItem(item);
  }, [item]);
  return null;
}
