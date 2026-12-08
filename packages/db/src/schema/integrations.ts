import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { applications, drives } from "./placement.js";
import { tenants, users } from "./platform.js";

export interface GoogleQuestionMapping {
  questionId: string;
  targetKey: string;
  label: string;
}

export const googleOauthConnections = pgTable(
  "google_oauth_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    connectedByUserId: uuid("connected_by_user_id")
      .notNull()
      .references(() => users.id),
    googleEmail: varchar("google_email", { length: 255 }).notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    encryptedAccessToken: text("encrypted_access_token").notNull(),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }).notNull(),
    status: varchar("status", { length: 30 }).notNull().default("active"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_google_conn_tenant").on(t.tenantId),
    unique("uq_google_conn_tenant_id").on(t.tenantId, t.id),
  ]
);

export const driveGoogleFormLinks = pgTable(
  "drive_google_form_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    formId: varchar("form_id", { length: 128 }).notNull(),
    formTitle: text("form_title").notNull(),
    responderUri: text("responder_uri"),
    matchKey: varchar("match_key", { length: 20 }).notNull().default("email"),
    identityQuestionId: varchar("identity_question_id", { length: 128 }),
    questionMappings: jsonb("question_mappings").$type<GoogleQuestionMapping[]>().notNull().default([]),
    autoConfirmExternal: boolean("auto_confirm_external").notNull().default(false),
    syncStatus: varchar("sync_status", { length: 24 }).notNull().default("active"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncError: text("last_sync_error"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_dfl_tenant_drive",
    }).onDelete("cascade"),
    unique("uq_dfl_tenant_drive_form").on(t.tenantId, t.driveId, t.formId),
    unique("uq_dfl_tenant_id").on(t.tenantId, t.id),
  ]
);

export const googleSyncLogs = pgTable(
  "google_sync_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id"),
    operationType: varchar("operation_type", { length: 40 }).notNull(),
    sourceRef: text("source_ref"),
    targetRef: text("target_ref"),
    matchedCount: integer("matched_count").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    summary: jsonb("summary").notNull().default({}),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_gsync_tenant_created").on(t.tenantId, t.createdAt)]
);


/** One app-managed placement workbook per college tenant. */
export const googleWorkspaceWorkbooks = pgTable(
  "google_workspace_workbooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spreadsheetId: varchar("spreadsheet_id", { length: 255 }).notNull(),
    spreadsheetUrl: text("spreadsheet_url").notNull(),
    title: text("title").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_google_workspace_workbook_tenant").on(t.tenantId),
    unique("uq_google_workspace_workbook_tenant_id").on(t.tenantId, t.id),
    unique("uq_google_workspace_workbook_spreadsheet").on(t.spreadsheetId),
  ]
);

/** A stable tab mapping for each placement drive inside the college workbook. */
export const driveGoogleSheetDestinations = pgTable(
  "drive_google_sheet_destinations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    driveId: uuid("drive_id").notNull(),
    workbookId: uuid("workbook_id").notNull(),
    tabName: varchar("tab_name", { length: 100 }).notNull(),
    lastExportedAt: timestamp("last_exported_at", { withTimezone: true }),
    lastExportedRowCount: integer("last_exported_row_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.driveId],
      foreignColumns: [drives.tenantId, drives.id],
      name: "fk_drive_sheet_destination_tenant_drive",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.workbookId],
      foreignColumns: [googleWorkspaceWorkbooks.tenantId, googleWorkspaceWorkbooks.id],
      name: "fk_drive_sheet_destination_tenant_workbook",
    }).onDelete("cascade"),
    unique("uq_drive_sheet_destination_tenant_drive").on(t.tenantId, t.driveId),
    unique("uq_drive_sheet_destination_tenant_tab").on(t.tenantId, t.workbookId, t.tabName),
  ]
);

/** Durable receipt ledger; Google Forms response IDs make polling idempotent. */
export const googleFormResponseReceipts = pgTable(
  "google_form_response_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    formLinkId: uuid("form_link_id").notNull(),
    responseId: varchar("response_id", { length: 160 }).notNull(),
    lastSubmittedAt: timestamp("last_submitted_at", { withTimezone: true }).notNull(),
    applicationId: uuid("application_id"),
    processingStatus: varchar("processing_status", { length: 24 }).notNull().default("processed"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.formLinkId],
      foreignColumns: [driveGoogleFormLinks.tenantId, driveGoogleFormLinks.id],
      name: "fk_google_form_receipt_tenant_link",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tenantId, t.applicationId],
      foreignColumns: [applications.tenantId, applications.id],
      name: "fk_google_form_receipt_tenant_application",
    }),
    unique("uq_google_form_receipt_response").on(t.tenantId, t.formLinkId, t.responseId),
    index("idx_google_form_receipt_status").on(t.tenantId, t.formLinkId, t.processingStatus),
  ]
);
