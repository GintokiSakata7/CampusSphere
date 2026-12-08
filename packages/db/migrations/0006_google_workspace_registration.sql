CREATE TABLE "google_workspace_workbooks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "spreadsheet_id" varchar(255) NOT NULL,
  "spreadsheet_url" text NOT NULL,
  "title" text NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "uq_google_workspace_workbook_tenant" UNIQUE("tenant_id"),
  CONSTRAINT "uq_google_workspace_workbook_tenant_id" UNIQUE("tenant_id", "id"),
  CONSTRAINT "uq_google_workspace_workbook_spreadsheet" UNIQUE("spreadsheet_id")
);
--> statement-breakpoint
CREATE TABLE "drive_google_sheet_destinations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "drive_id" uuid NOT NULL,
  "workbook_id" uuid NOT NULL,
  "tab_name" varchar(100) NOT NULL,
  "last_exported_at" timestamp with time zone,
  "last_exported_row_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "uq_drive_sheet_destination_tenant_drive" UNIQUE("tenant_id", "drive_id"),
  CONSTRAINT "uq_drive_sheet_destination_tenant_tab" UNIQUE("tenant_id", "workbook_id", "tab_name")
);
--> statement-breakpoint
CREATE TABLE "google_form_response_receipts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "form_link_id" uuid NOT NULL,
  "response_id" varchar(160) NOT NULL,
  "last_submitted_at" timestamp with time zone NOT NULL,
  "application_id" uuid,
  "processing_status" varchar(24) DEFAULT 'processed' NOT NULL,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "uq_google_form_receipt_response" UNIQUE("tenant_id", "form_link_id", "response_id")
);
--> statement-breakpoint
ALTER TABLE "google_workspace_workbooks" ADD CONSTRAINT "google_workspace_workbooks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "google_workspace_workbooks" ADD CONSTRAINT "google_workspace_workbooks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drive_google_sheet_destinations" ADD CONSTRAINT "fk_drive_sheet_destination_tenant_drive" FOREIGN KEY ("tenant_id", "drive_id") REFERENCES "public"."drives"("tenant_id", "id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "drive_google_sheet_destinations" ADD CONSTRAINT "fk_drive_sheet_destination_tenant_workbook" FOREIGN KEY ("tenant_id", "workbook_id") REFERENCES "public"."google_workspace_workbooks"("tenant_id", "id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "google_form_response_receipts" ADD CONSTRAINT "google_form_response_receipts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "google_form_response_receipts" ADD CONSTRAINT "fk_google_form_receipt_tenant_link" FOREIGN KEY ("tenant_id", "form_link_id") REFERENCES "public"."drive_google_form_links"("tenant_id", "id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "google_form_response_receipts" ADD CONSTRAINT "fk_google_form_receipt_tenant_application" FOREIGN KEY ("tenant_id", "application_id") REFERENCES "public"."applications"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_google_form_receipt_status" ON "google_form_response_receipts" USING btree ("tenant_id", "form_link_id", "processing_status");
--> statement-breakpoint
ALTER TABLE "google_workspace_workbooks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "google_workspace_workbooks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_google_workspace_workbooks" ON "google_workspace_workbooks"
  USING ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "drive_google_sheet_destinations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "drive_google_sheet_destinations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_drive_google_sheet_destinations" ON "drive_google_sheet_destinations"
  USING ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "google_form_response_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "google_form_response_receipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_google_form_response_receipts" ON "google_form_response_receipts"
  USING ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
