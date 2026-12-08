CREATE TABLE "drive_google_form_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid NOT NULL,
	"form_id" varchar(128) NOT NULL,
	"form_title" text NOT NULL,
	"responder_uri" text,
	"match_key" varchar(20) DEFAULT 'email' NOT NULL,
	"identity_question_id" varchar(128),
	"question_mappings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"auto_confirm_external" boolean DEFAULT false NOT NULL,
	"sync_status" varchar(24) DEFAULT 'active' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_sync_error" text,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_dfl_tenant_drive_form" UNIQUE("tenant_id","drive_id","form_id"),
	CONSTRAINT "uq_dfl_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "google_oauth_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connected_by_user_id" uuid NOT NULL,
	"google_email" varchar(255) NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"encrypted_access_token" text NOT NULL,
	"encrypted_refresh_token" text,
	"token_expires_at" timestamp with time zone NOT NULL,
	"status" varchar(30) DEFAULT 'active' NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_google_conn_tenant" UNIQUE("tenant_id"),
	CONSTRAINT "uq_google_conn_tenant_id" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "google_sync_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"drive_id" uuid,
	"operation_type" varchar(40) NOT NULL,
	"source_ref" text,
	"target_ref" text,
	"matched_count" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "custom_answers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "external_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "external_confirmation_ref" varchar(160);--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "form_schema" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "external_form_url" text;--> statement-breakpoint
ALTER TABLE "drives" ADD COLUMN "requires_external_confirmation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drive_google_form_links" ADD CONSTRAINT "drive_google_form_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_google_form_links" ADD CONSTRAINT "drive_google_form_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_google_form_links" ADD CONSTRAINT "fk_dfl_tenant_drive" FOREIGN KEY ("tenant_id","drive_id") REFERENCES "public"."drives"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_oauth_connections" ADD CONSTRAINT "google_oauth_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_oauth_connections" ADD CONSTRAINT "google_oauth_connections_connected_by_user_id_users_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_sync_logs" ADD CONSTRAINT "google_sync_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_sync_logs" ADD CONSTRAINT "google_sync_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_gsync_tenant_created" ON "google_sync_logs" USING btree ("tenant_id","created_at");