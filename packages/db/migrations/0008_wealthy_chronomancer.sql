CREATE TABLE "announcement_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"announcement_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_at" timestamp with time zone,
	CONSTRAINT "uq_ann_receipt_tenant_ann_user" UNIQUE("tenant_id","announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "drive_nudges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"sent_by_user_id" uuid,
	"channel" varchar(20) DEFAULT 'email' NOT NULL,
	"nudge_kind" varchar(30) DEFAULT 'manual_nudge' NOT NULL,
	"email_status" varchar(20) DEFAULT 'sent' NOT NULL,
	"custom_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "uq_ann_tenant_id" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "announcement_receipts" ADD CONSTRAINT "announcement_receipts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_receipts" ADD CONSTRAINT "announcement_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement_receipts" ADD CONSTRAINT "fk_ann_receipt_tenant_ann" FOREIGN KEY ("tenant_id","announcement_id") REFERENCES "public"."announcements"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_nudges" ADD CONSTRAINT "drive_nudges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_nudges" ADD CONSTRAINT "drive_nudges_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_nudges" ADD CONSTRAINT "drive_nudges_sent_by_user_id_users_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_nudges" ADD CONSTRAINT "fk_drive_nudge_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_nudges" ADD CONSTRAINT "fk_drive_nudge_tenant_student" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."student_profiles"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ann_receipt_tenant_ann" ON "announcement_receipts" USING btree ("tenant_id","announcement_id");--> statement-breakpoint
CREATE INDEX "idx_drive_nudge_rate_limit" ON "drive_nudges" USING btree ("tenant_id","recipient_user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_drive_nudge_drive_created" ON "drive_nudges" USING btree ("tenant_id","drive_id","created_at");--> statement-breakpoint
ALTER TABLE "announcement_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcement_receipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_announcement_receipts" ON "announcement_receipts"
  USING ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "drive_nudges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "drive_nudges" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_drive_nudges" ON "drive_nudges"
  USING ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);