CREATE TABLE "email_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"recipient_email" varchar(255) NOT NULL,
	"template_key" varchar(60) NOT NULL,
	"subject" text NOT NULL,
	"provider" varchar(30) DEFAULT 'resend' NOT NULL,
	"provider_message_id" text,
	"status" varchar(20) NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_logs" ADD CONSTRAINT "email_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_email_logs_recipient_created" ON "email_logs" USING btree ("recipient_email","created_at");