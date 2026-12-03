import { pickupConfig } from "@/data/pickup-config";
import { pickupLabel } from "@/lib/format";
import type { PickupDate } from "@/types/content";

const deadlineFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: pickupConfig.timezone,
});

export function PickupDeadline({ pickup }: { pickup: PickupDate }) {
  const cutoff = new Date(pickup.orderCutoff);
  const parts = deadlineFormat.formatToParts(cutoff);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value;

  return (
    <span>
      Orders for <time dateTime={pickup.date}>{pickupLabel(pickup.date)}</time>{" "}
      close{" "}
      <time dateTime={pickup.orderCutoff}>
        {part("weekday")}, {part("month")} {part("day")} at {part("hour")}:
        {part("minute")} {part("dayPeriod")?.toLowerCase()} Pacific
      </time>
      .
    </span>
  );
}
