import type { SiteSettings } from "../../../sanity.types";
import { Spark } from "@/components/brand/spark";
import { PickupDeadline } from "@/components/commerce/pickup-deadline";
import type { PickupDate } from "@/types/content";

export function AnnouncementBar({
  settings,
  pickup,
}: {
  settings: SiteSettings | null;
  pickup?: PickupDate;
}) {
  if (!settings?.announcementEnabled || !pickup) return null;
  return (
    <section className="announcement" aria-label="Announcement">
      <Spark className="mr-3" />
      <PickupDeadline pickup={pickup} />
      <Spark className="ml-3 hidden sm:inline-block" />
    </section>
  );
}
