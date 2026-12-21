CREATE TABLE "analytics_events" (
	"key" text PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"name" text NOT NULL,
	"value_cents" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_event_name" CHECK ("analytics_events"."name" in ('purchase','refund')),
	CONSTRAINT "analytics_event_status" CHECK ("analytics_events"."status" in ('pending','sending','sent','review')),
	CONSTRAINT "analytics_value" CHECK ("analytics_events"."value_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "checkout_attempts" ADD COLUMN "analytics_identity" jsonb;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "category_snapshot" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "analytics_coupon" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "analytics_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "analytics_events" ADD CONSTRAINT "analytics_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_delivery_status" ON "analytics_events" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "analytics_order_events" ON "analytics_events" USING btree ("order_id","name");