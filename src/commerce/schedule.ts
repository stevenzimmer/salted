import "server-only";
import { cache } from "react";
import { nextMenuPickup } from "../lib/availability";
import { fetchCatalog, fetchPickupCalendar } from "./catalog";
import { buildPickupSchedule } from "./schedule-model";
import type { MockSchedule } from "../types/content";
export const getPublishedPickupCatalog = cache(fetchCatalog);

export async function liveSchedule(): Promise<MockSchedule> {
  const [catalog, calendar] = await Promise.all([
    getPublishedPickupCatalog(),
    fetchPickupCalendar(),
  ]);
  return buildPickupSchedule(catalog, calendar);
}
export const storefrontSchedule = cache(async (): Promise<MockSchedule> => {
  try {
    return await liveSchedule();
  } catch {
    console.error("Pickup availability unavailable; ordering closed.");
    return { dates: [], availability: [] };
  }
});

export const storefrontNextPickup = cache(async () =>
  nextMenuPickup(await storefrontSchedule()),
);
