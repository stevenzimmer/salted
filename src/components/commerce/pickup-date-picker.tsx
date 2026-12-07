"use client";

import { Calendar } from "@/components/ui/calendar";
import { Text } from "@/components/cms/text";
import { pickupConfig } from "@/data/pickup-config";
import { calendarDate, dateKey, pickupLabel } from "@/lib/format";
import {
  nextPickupMonthRelease,
  type PickupCalendar,
} from "@/lib/pickup-policy";
import { hasText, interpolate } from "@/sanity/lib/content";
import type { PickupDate } from "@/types/content";

const releaseMonth = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
});
const releaseDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: pickupConfig.timezone,
});
const releaseTime = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: pickupConfig.timezone,
});

export function PickupDatePicker({
  dates,
  selected,
  onSelect,
  pickupCalendar,
  nextMonthNotice,
}: {
  dates: PickupDate[];
  selected?: string;
  onSelect: (date: string | undefined) => void;
  pickupCalendar?: PickupCalendar;
  nextMonthNotice?: string;
}) {
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return null;
  const month = calendarDate(first.date);
  const keys = new Set(dates.map((date) => date.date));
  const release =
    pickupCalendar && hasText(nextMonthNotice)
      ? nextPickupMonthRelease(pickupCalendar, last)
      : undefined;

  return (
    <div className="pickup-calendar">
      <Calendar
        mode="single"
        selected={selected ? calendarDate(selected) : undefined}
        onSelect={(date) => onSelect(date ? dateKey(date) : undefined)}
        month={month}
        startMonth={month}
        endMonth={month}
        hideNavigation
        disableNavigation
        disabled={(date) => !keys.has(dateKey(date))}
        showOutsideDays={false}
        className="salted-calendar"
      />
      <Text
        role="status"
        className="mt-3 border-t border-border pt-3 text-sm leading-relaxed text-muted-foreground"
        value={
          release
            ? interpolate(nextMonthNotice, {
                month: releaseMonth.format(
                  calendarDate(release.firstPickupDate),
                ),
                date: releaseDate.format(release.opensAt),
                time: releaseTime.format(release.opensAt).toLowerCase(),
              })
            : undefined
        }
      />
      <p className="sr-only" role="status">
        {selected
          ? `Selected ${pickupLabel(selected)}`
          : "Choose an available pickup date for your complete order."}
      </p>
    </div>
  );
}
