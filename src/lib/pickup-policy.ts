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

// Calendar navigation and checkout can also validate dates outside this initial list.
export function upcomingPickups(
  calendar: PickupCalendar,
  now = new Date(),
): PickupDate[] {
  const today = pacificToday(now);
  const first = new Date(`${today}T12:00:00Z`);
  first.setUTCDate(first.getUTCDate() + 1);
  while (first.getUTCDay() !== pickupConfig.weekday)
    first.setUTCDate(first.getUTCDate() + 1);
  const days = new Set(calendar.extraPickupDates.filter((day) => day > today));
  for (let index = 0; index < 12 + calendar.blackoutDates.length; index++) {
    days.add(first.toISOString().slice(0, 10));
    first.setUTCDate(first.getUTCDate() + 7);
  }
  return [...days].sort().flatMap((day) => {
    const pickup = scheduledPickup(day, calendar);
    return pickup ? [pickup] : [];
  });
}
