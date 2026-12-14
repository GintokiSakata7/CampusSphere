import {
  bigint,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { tenants, users } from "./platform.js";

export const fileMetadata = pgTable(
  "file_metadata",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: varchar("category", { length: 30 }).notNull(),
    r2ObjectKey: text("r2_object_key").notNull().unique(),
    originalFilename: varchar("original_filename", { length: 200 }).notNull(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    uploadStatus: varchar("upload_status", { length: 20 }).notNull().default("pending"),
    scanStatus: varchar("scan_status", { length: 20 }).notNull().default("pending"),
    scanProvider: varchar("scan_provider", { length: 40 }),
    scanSummary: text("scan_summary"),
    scannedAt: timestamp("scanned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_file_tenant_id").on(t.tenantId, t.id),
    index("idx_file_tenant_owner_cat").on(t.tenantId, t.ownerUserId, t.category),
  ]
);

export const fileAccessLogs = pgTable(
  "file_access_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    action: varchar("action", { length: 20 }).notNull(),
    ipAddress: varchar("ip_address", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.fileId],
      foreignColumns: [fileMetadata.tenantId, fileMetadata.id],
      name: "fk_file_access_tenant_file",
    }).onDelete("cascade"),
    index("idx_file_access_tenant_created").on(t.tenantId, t.createdAt),
  ]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    actorRole: varchar("actor_role", { length: 20 }).notNull(),
    action: varchar("action", { length: 80 }).notNull(),
    resourceType: varchar("resource_type", { length: 40 }).notNull(),
    resourceId: uuid("resource_id"),
    prevState: jsonb("prev_state"),
    newState: jsonb("new_state"),
    reason: text("reason"),
    ipAddress: varchar("ip_address", { length: 64 }),
    requestId: varchar("request_id", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_audit_tenant_created").on(t.tenantId, t.createdAt)]
);

export const platformAuditLogs = pgTable(
  "platform_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: varchar("action", { length: 80 }).notNull(),
    targetTenantId: uuid("target_tenant_id"),
    resourceType: varchar("resource_type", { length: 40 }).notNull(),
    resourceId: uuid("resource_id"),
    prevState: jsonb("prev_state"),
    newState: jsonb("new_state"),
    reason: text("reason"),
    ipAddress: varchar("ip_address", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_platform_audit_created").on(t.createdAt)]
);

export const emailLogs = pgTable(
  "email_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "set null" }),
    recipientEmail: varchar("recipient_email", { length: 255 }).notNull(),
    templateKey: varchar("template_key", { length: 60 }).notNull(),
    subject: text("subject").notNull(),
    provider: varchar("provider", { length: 30 }).notNull().default("resend"),
    providerMessageId: text("provider_message_id"),
    status: varchar("status", { length: 20 }).notNull(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_email_logs_recipient_created").on(t.recipientEmail, t.createdAt)]
);

export const backgroundJobs = pgTable(
  "background_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    jobType: varchar("job_type", { length: 60 }).notNull(),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull().default({}),
    idempotencyKey: varchar("idempotency_key", { length: 180 }).unique(),
    status: varchar("status", { length: 24 }).notNull().default("pending"),
    attempts: bigint("attempts", { mode: "number" }).notNull().default(0),
    maxAttempts: bigint("max_attempts", { mode: "number" }).notNull().default(3),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_bg_jobs_status_run_after").on(t.status, t.runAfter),
    index("idx_bg_jobs_tenant_created").on(t.tenantId, t.createdAt),
  ]
);
