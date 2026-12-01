import {
  boolean,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { tenantMemberships, tenants } from "./platform.js";

export const academicYears = pgTable(
  "academic_years",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 24 }).notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    isCurrent: boolean("is_current").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_acad_year_tenant_label").on(t.tenantId, t.label),
    unique("uq_acad_year_tenant_id").on(t.tenantId, t.id),
  ]
);

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_dept_tenant_code").on(t.tenantId, t.code),
    unique("uq_dept_tenant_id").on(t.tenantId, t.id),
  ]
);

export const branches = pgTable(
  "branches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull(),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    degreeType: varchar("degree_type", { length: 20 }).notNull().default("BTech"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.departmentId],
      foreignColumns: [departments.tenantId, departments.id],
      name: "fk_branches_tenant_dept",
    }).onDelete("restrict"),
    unique("uq_branch_tenant_code").on(t.tenantId, t.code),
    unique("uq_branch_tenant_id").on(t.tenantId, t.id),
  ]
);

export const batches = pgTable(
  "batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    academicYearId: uuid("academic_year_id").notNull(),
    graduationYear: integer("graduation_year").notNull(),
    label: varchar("label", { length: 40 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.academicYearId],
      foreignColumns: [academicYears.tenantId, academicYears.id],
      name: "fk_batches_tenant_acad_year",
    }).onDelete("restrict"),
    unique("uq_batch_tenant_year_label").on(t.tenantId, t.graduationYear, t.label),
    unique("uq_batch_tenant_id").on(t.tenantId, t.id),
  ]
);

export const coordinatorScopes = pgTable(
  "coordinator_scopes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id").notNull(),
    scopeType: varchar("scope_type", { length: 20 }).notNull(),
    departmentId: uuid("department_id"),
    branchId: uuid("branch_id"),
    academicYearId: uuid("academic_year_id"),
    batchId: uuid("batch_id"),
    classSection: varchar("class_section", { length: 20 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
      name: "fk_coord_scope_tenant_membership",
    }).onDelete("cascade"),
    index("idx_coord_scope_tenant_member").on(t.tenantId, t.membershipId),
  ]
);
