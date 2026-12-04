CREATE TABLE "announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"category" varchar(30) DEFAULT 'general' NOT NULL,
	"audience" varchar(30) DEFAULT 'all_students' NOT NULL,
	"target_department_id" uuid,
	"target_batch_id" uuid,
	"target_drive_id" uuid,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mock_test_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mock_test_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"score" smallint NOT NULL,
	"max_score" smallint NOT NULL,
	"percentage" numeric(5, 2) NOT NULL,
	"passed" boolean DEFAULT false NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mock_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"topic" varchar(40) DEFAULT 'aptitude' NOT NULL,
	"duration_minutes" smallint DEFAULT 30 NOT NULL,
	"passing_score_pct" smallint DEFAULT 60 NOT NULL,
	"target_department_id" uuid,
	"target_batch_id" uuid,
	"scheduled_for" timestamp with time zone,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'published' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_mock_test_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "required_skills" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "compensation_details" text;--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "drive_date" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "fk_ann_tenant_dept" FOREIGN KEY ("tenant_id","target_department_id") REFERENCES "public"."departments"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "fk_ann_tenant_batch" FOREIGN KEY ("tenant_id","target_batch_id") REFERENCES "public"."batches"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "fk_ann_tenant_drive" FOREIGN KEY ("tenant_id","target_drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_test_attempts" ADD CONSTRAINT "mock_test_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_test_attempts" ADD CONSTRAINT "fk_mock_attempt_tenant_test" FOREIGN KEY ("tenant_id","mock_test_id") REFERENCES "public"."mock_tests"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_test_attempts" ADD CONSTRAINT "fk_mock_attempt_tenant_student" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."student_profiles"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_tests" ADD CONSTRAINT "mock_tests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_tests" ADD CONSTRAINT "mock_tests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_tests" ADD CONSTRAINT "fk_mock_test_tenant_dept" FOREIGN KEY ("tenant_id","target_department_id") REFERENCES "public"."departments"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_tests" ADD CONSTRAINT "fk_mock_test_tenant_batch" FOREIGN KEY ("tenant_id","target_batch_id") REFERENCES "public"."batches"("tenant_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ann_tenant_created" ON "announcements" USING btree ("tenant_id","is_pinned","created_at");--> statement-breakpoint
CREATE INDEX "idx_mock_attempt_tenant_test_stu" ON "mock_test_attempts" USING btree ("tenant_id","mock_test_id","student_id");--> statement-breakpoint
CREATE INDEX "idx_mock_test_tenant_status" ON "mock_tests" USING btree ("tenant_id","status","created_at");