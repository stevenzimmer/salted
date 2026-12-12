import { calendarDate } from "../lib/format";
import { hasText } from "../sanity/lib/content";
import {
  OrderConfirmationEmail,
  type OrderConfirmationEmailProps,
} from "./order-confirmation";

export type PickupReminderEmailProps = Omit<
  OrderConfirmationEmailProps,
  "audience" | "receiptUrl"
>;

export function pickupReminderSubject(
  subject: string | null | undefined,
  orderNumber: string,
  pickupDate: string,
): string {
  if (!hasText(subject)) return orderNumber;
  const weekday = calendarDate(pickupDate).toLocaleDateString("en-US", {
    weekday: "long",
  });
  return `${subject.trim()} · ${weekday} · ${orderNumber}`;
}

// Share the confirmation's branding, pickup block and saved order summary.
export function PickupReminderEmail(props: PickupReminderEmailProps) {
  return (
    <OrderConfirmationEmail
      {...props}
      audience="customer"
      copy={{
        ...props.copy,
        customerHeading: props.copy?.reminderHeading,
        customerBody: props.copy?.reminderBody,
      }}
    />
  );
}
