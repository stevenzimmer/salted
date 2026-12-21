import { z } from "zod";

// Only accept the numeric identifiers returned by the web Google tag.
export const analyticsIdentity = z
  .object({
    clientId: z.string().regex(/^\d{1,20}\.\d{1,20}$/),
    sessionId: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
  })
  .strict();
export type AnalyticsIdentity = z.infer<typeof analyticsIdentity>;

export type EcommerceItem = {
  item_id: string;
  item_name: string;
  item_variant?: string;
  item_category?: string;
  price?: number;
  quantity: number;
  discount?: number;
};
export type EcommercePayload = {
  currency: "USD";
  value: number;
  items: EcommerceItem[];
};
