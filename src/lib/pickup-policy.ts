import { z } from "zod";
import { pickupConfig } from "../data/pickup-config";
import { pacificCutoff, pacificToday } from "../data/pickup-dates";
import type { PickupDate } from "../types/content";

export const pickupDayInput = z.iso.date();
export const pickupDateListInput = z.array(pickupDayInput).max(500);
export const pickupCalendarInput = z.object({
  blackoutDates: pickupDateListInput.nullish().transform((days) => days ?? []),
  extraPickupDates: pickupDateListInput
    .nullish()
    .transform((days) => days ?? []),
});
export type PickupCalendar = z.output<typeof pickupCalendarInput>;

export function isDefaultPickupDay(day: string): boolean {
  return new Date(`${day}T12:00:00Z`).getUTCDay() === pickupConfig.weekday;
}

export function pickupCutoff(day: string): Date {
  const cutoff = new Date(`${pickupDayInput.parse(day)}T12:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - pickupConfig.cutoffDaysBefore);
  return new Date(pacificCutoff(cutoff.toISOString().slice(0, 10)));
}

export function scheduledPickup(
  day: string,
  calendar: PickupCalendar,
): PickupDate | undefined {
  if (
    !pickupDayInput.safeParse(day).success ||
    calendar.blackoutDates.includes(day)
  )
    return undefined;
  if (!isDefaultPickupDay(day) && !calendar.extraPickupDates.includes(day))
    return undefined;
  return {
    id: day,
    date: day,
    pickupStart: pickupConfig.start,
    pickupEnd: pickupConfig.end,
    orderCutoff: pickupCutoff(day).toISOString(),
    enabled: true,
  };
}

export function openPickupMonth(
  calendar: PickupCalendar,
  now = new Date(),
): PickupDate[] {
  const today = pacificToday(now);
  const monthStart = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);

  // Release the earliest month with a cutoff still open, even if it starts
  // after today's Pacific month. The finite blackout list guarantees a Friday.
  for (; ; monthStart.setUTCMonth(monthStart.getUTCMonth() + 1)) {
    const month = monthStart.toISOString().slice(0, 7);
    const days = new Set(
      calendar.extraPickupDates.filter((day) => day.startsWith(month)),
    );
    const friday = new Date(monthStart);
    const firstWeekday = (pickupConfig.weekday - friday.getUTCDay() + 7) % 7;
    friday.setUTCDate(1 + firstWeekday);
    while (friday.getUTCMonth() === monthStart.getUTCMonth()) {
      days.add(friday.toISOString().slice(0, 10));
      friday.setUTCDate(friday.getUTCDate() + 7);
    }

    const open = [...days].sort().flatMap((day) => {
      if (day <= today) return [];
      const pickup = scheduledPickup(day, calendar);
      return pickup && Date.parse(pickup.orderCutoff) > now.getTime()
        ? [pickup]
        : [];
    });
    if (open.length) return open;
  }
}

export function nextPickupMonthRelease(
  calendar: PickupCalendar,
  lastPickup: PickupDate,
): { firstPickupDate: string; opensAt: Date } | undefined {
  const opensAt = new Date(lastPickup.orderCutoff);
  const [firstPickup] = openPickupMonth(calendar, opensAt);
  return firstPickup
    ? { firstPickupDate: firstPickup.date, opensAt }
    : undefined;
}
