import { activeOfferings, type Catalog } from "./catalog";
import type { PickupCalendar } from "../lib/pickup-policy";
import type { MockSchedule } from "../types/content";

export function buildPickupSchedule(
  catalog: Catalog,
  calendar: PickupCalendar,
): MockSchedule {
  return {
    dates: [],
    availability: [],
    recurring: {
      ...calendar,
      offerings: activeOfferings(catalog),
    },
  };
}
