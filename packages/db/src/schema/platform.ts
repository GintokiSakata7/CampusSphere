import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash"),
  fullName: varchar("full_name", { length: 160 }).notNull(),
  phone: varchar("phone", { length: 24 }),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const platformUsers = pgTable("platform_users", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  platformRole: varchar("platform_role", { length: 30 }).notNull().default("super_admin"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_sessions_user_expires").on(t.userId, t.expiresAt)]
);

export const collegeRegistrationRequests = pgTable(
  "college_registration_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    collegeName: text("college_name").notNull(),
    aisheCode: varchar("aishe_code", { length: 50 }).notNull(),
    officialDomain: varchar("official_domain", { length: 160 }).notNull(),
    city: varchar("city", { length: 100 }).notNull(),
    state: varchar("state", { length: 100 }).notNull(),
    tpoName: varchar("tpo_name", { length: 120 }).notNull(),
    tpoEmail: varchar("tpo_email", { length: 255 }).notNull(),
    tpoPhone: varchar("tpo_phone", { length: 24 }).notNull(),
    authDocFileKey: text("auth_doc_file_key"),
    status: varchar("status", { length: 30 }).notNull().default("submitted"),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    rejectionReason: text("rejection_reason"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_college_req_status_created").on(t.status, t.createdAt),
    unique("uq_college_req_aishe").on(t.aisheCode),
  ]
);

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id").references(() => collegeRegistrationRequests.id),
    name: text("name").notNull(),
    slug: varchar("slug", { length: 80 }).notNull().unique(),
    aisheCode: varchar("aishe_code", { length: 50 }).notNull().unique(),
    officialDomain: varchar("official_domain", { length: 160 }).notNull().unique(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    onboardingStage: varchar("onboarding_stage", { length: 30 }).notNull().default("provisioning"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_tenants_status").on(t.status)]
);

export const tenantSettings = pgTable("tenant_settings", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  placementPolicy: jsonb("placement_policy").notNull().default({
    single_offer_lock: false,
    dream_tier_multiplier: 1.5,
    require_primary_resume: true,
  }),
  reminderPolicy: jsonb("reminder_policy").notNull().default({
    hours_before_deadline: [48, 12, 2],
  }),
  showIneligibleDrives: boolean("show_ineligible_drives").notNull().default(true),
  aiEnabled: boolean("ai_enabled").notNull().default(false),
  retentionPolicy: jsonb("retention_policy")
    .$type<{
      graduate_retention_years: 3 | 5;
      auto_anonymize: boolean;
      last_executed_at: string | null;
    }>()
    .notNull()
    .default({
      graduate_retention_years: 5,
      auto_anonymize: false,
      last_executed_at: null,
    }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userMfaSecrets = pgTable("user_mfa_secrets", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  encryptedSecret: text("encrypted_secret").notNull(),
  backupCodeHashes: jsonb("backup_code_hashes").$type<string[]>().notNull().default([]),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mfaChallenges = pgTable(
  "mfa_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    portal: varchar("portal", { length: 20 }).notNull(),
    tenantSlug: varchar("tenant_slug", { length: 80 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_mfa_challenges_user_expires").on(t.userId, t.expiresAt)]
);

export const tenantMemberships = pgTable(
  "tenant_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 20 }).notNull(),
    isPrimaryOwner: boolean("is_primary_owner").notNull().default(false),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_membership_tenant_user_role").on(t.tenantId, t.userId, t.role),
    unique("uq_membership_tenant_id").on(t.tenantId, t.id),
    uniqueIndex("uq_one_primary_tpo_per_tenant")
      .on(t.tenantId)
      .where(sql`${t.isPrimaryOwner} = true`),
    index("idx_membership_user").on(t.userId),
  ]
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 255 }).notNull(),
    role: varchar("role", { length: 20 }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    metadata: jsonb("metadata").notNull().default({}),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    invitedBy: uuid("invited_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_invitations_tenant_email").on(t.tenantId, t.email)]
);
