CREATE TABLE "drive_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"drive_stage_id" uuid,
	"application_id" uuid NOT NULL,
	"slot_type" varchar(30) DEFAULT 'interview' NOT NULL,
	"title" text NOT NULL,
	"scheduled_start" timestamp with time zone NOT NULL,
	"scheduled_end" timestamp with time zone NOT NULL,
	"mode" varchar(20) DEFAULT 'in_person' NOT NULL,
	"location_or_link" text,
	"interviewer_name" text,
	"status" varchar(20) DEFAULT 'scheduled' NOT NULL,
	"feedback" text,
	"rating" smallint,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_ds_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "drive_schedules" ADD CONSTRAINT "drive_schedules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_schedules" ADD CONSTRAINT "drive_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_schedules" ADD CONSTRAINT "fk_ds_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_schedules" ADD CONSTRAINT "fk_ds_tenant_stage" FOREIGN KEY ("tenant_id","drive_stage_id") REFERENCES "public"."drive_stages"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_schedules" ADD CONSTRAINT "fk_ds_tenant_app" FOREIGN KEY ("tenant_id","application_id") REFERENCES "public"."applications"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ds_tenant_drive_start" ON "drive_schedules" USING btree ("tenant_id","drive_id","scheduled_start");--> statement-breakpoint
CREATE INDEX "idx_ds_tenant_app" ON "drive_schedules" USING btree ("tenant_id","application_id");