import { z } from "zod";
import { pacificToday } from "../data/pickup-dates";
import { pickupConfig } from "../data/pickup-config";

export const monthInput = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
export function shiftDay(day: string, days: number) {
  const date = new Date(z.iso.date().parse(day) + "T12:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export function priorMonth(month: string) {
  return shiftDay(monthInput.parse(month) + "-01", -1).slice(0, 7);
}
export function previousMonth(now: Date) {
  return priorMonth(pacificToday(now).slice(0, 7));
}
// The offset at 07:00 UTC is the Pacific midnight offset, even on switch days.
function midnight(day: string) {
  const offset = new Intl.DateTimeFormat("en-US", {
    timeZone: pickupConfig.timezone,
    timeZoneName: "longOffset",
  })
    .formatToParts(new Date(day + "T07:00Z"))
    .find((p) => p.type === "timeZoneName")?.value;
  if (!offset || !/^GMT-0[78]:00$/.test(offset))
    throw Error("Invalid Pacific boundary");
  return Date.parse(day + "T00:00:00" + offset.slice(3)) / 1000;
}
export function period(month: string) {
  const start = monthInput.parse(month) + "-01";
  const nextMonth = new Date(start + "T12:00:00Z");
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const next = nextMonth.toISOString().slice(0, 10);
  return {
    month,
    start,
    end: shiftDay(next, -1),
    gte: midnight(start),
    lt: midnight(next),
  };
}
export type Period = ReturnType<typeof period>;
export function closedPeriod(month: string, now: Date) {
  const range = period(month);
  if (month < "2026-12" || range.lt * 1000 > now.getTime())
    throw Error("Ineligible month");
  return range;
}
function pacificHour(now: Date) {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: pickupConfig.timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
}
export function eligibleForDelivery(range: Period, now: Date) {
  const day = pacificToday(now);
  const due = shiftDay(range.end, 1);
  return (
    range.month >= "2026-12" &&
    (day > due || (day === due && pacificHour(now) >= 8))
  );
}
export function scheduledMonth(now: Date) {
  const day = pacificToday(now);
  return day >= "2027-01-01" && day.endsWith("-01") && pacificHour(now) >= 8
    ? previousMonth(now)
    : null;
}
