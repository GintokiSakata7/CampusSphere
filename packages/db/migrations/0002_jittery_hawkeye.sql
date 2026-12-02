CREATE TABLE "application_stage_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"drive_stage_id" uuid NOT NULL,
	"outcome" varchar(20) DEFAULT 'pending' NOT NULL,
	"remarks" text,
	"updated_by_user_id" uuid NOT NULL,
	"updated_by_role" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drive_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"sequence_order" smallint NOT NULL,
	"stage_name" text NOT NULL,
	"stage_category" varchar(40) NOT NULL,
	"is_mandatory" boolean DEFAULT true NOT NULL,
	CONSTRAINT "uq_stage_tenant_drive_order" UNIQUE("tenant_id","drive_id","sequence_order"),
	CONSTRAINT "uq_stage_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "drive_student_eligibility" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"is_eligible" boolean NOT NULL,
	"unmet_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"override_id" uuid,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_dse_tenant_drive_student" UNIQUE("tenant_id","drive_id","student_id")
);
--> statement-breakpoint
CREATE TABLE "eligibility_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"override_type" varchar(24) NOT NULL,
	"reason" text NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_override_tenant_drive_student" UNIQUE("tenant_id","drive_id","student_id")
);
--> statement-breakpoint
CREATE TABLE "offer_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"offer_id" uuid NOT NULL,
	"previous_status" varchar(30),
	"new_status" varchar(30) NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"offer_type" varchar(30) DEFAULT 'fte' NOT NULL,
	"ctc_amount" numeric(12, 2),
	"stipend_amount" numeric(10, 2),
	"joining_date" date,
	"offer_letter_file_id" uuid,
	"status" varchar(30) DEFAULT 'released_to_student' NOT NULL,
	"tpo_confirmed_by" uuid NOT NULL,
	"tpo_confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_offer_tenant_app" UNIQUE("tenant_id","application_id"),
	CONSTRAINT "uq_offer_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "current_stage_id" uuid;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "uq_app_tenant_id" UNIQUE("tenant_id","id");--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "results_submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "results_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "application_stage_history" ADD CONSTRAINT "application_stage_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_stage_history" ADD CONSTRAINT "application_stage_history_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_stage_history" ADD CONSTRAINT "fk_ash_tenant_app" FOREIGN KEY ("tenant_id","application_id") REFERENCES "public"."applications"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_stage_history" ADD CONSTRAINT "fk_ash_tenant_stage" FOREIGN KEY ("tenant_id","drive_stage_id") REFERENCES "public"."drive_stages"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_stages" ADD CONSTRAINT "drive_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_stages" ADD CONSTRAINT "fk_stage_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_student_eligibility" ADD CONSTRAINT "drive_student_eligibility_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_student_eligibility" ADD CONSTRAINT "fk_dse_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_student_eligibility" ADD CONSTRAINT "fk_dse_tenant_student" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."student_profiles"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_overrides" ADD CONSTRAINT "eligibility_overrides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_overrides" ADD CONSTRAINT "eligibility_overrides_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_overrides" ADD CONSTRAINT "fk_override_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_overrides" ADD CONSTRAINT "fk_override_tenant_student" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."student_profiles"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_status_history" ADD CONSTRAINT "offer_status_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_status_history" ADD CONSTRAINT "offer_status_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_status_history" ADD CONSTRAINT "fk_osh_tenant_offer" FOREIGN KEY ("tenant_id","offer_id") REFERENCES "public"."offers"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_tpo_confirmed_by_users_id_fk" FOREIGN KEY ("tpo_confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_tenant_app" FOREIGN KEY ("tenant_id","application_id") REFERENCES "public"."applications"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_tenant_student" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."student_profiles"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "fk_offer_tenant_company" FOREIGN KEY ("tenant_id","company_id") REFERENCES "public"."companies"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ash_tenant_app_created" ON "application_stage_history" USING btree ("tenant_id","application_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_dse_tenant_student_elig" ON "drive_student_eligibility" USING btree ("tenant_id","student_id","is_eligible");--> statement-breakpoint
CREATE INDEX "idx_osh_tenant_offer_created" ON "offer_status_history" USING btree ("tenant_id","offer_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_offer_tenant_student_status" ON "offers" USING btree ("tenant_id","student_id","status");