import type { CampusBridgeDatabase } from "@campusbridge/db";
import type { ActorContext, Role } from "@campusbridge/shared";
import type { Bindings } from "./env.js";

export interface CoordinatorScopeRow {
  scopeType: string;
  departmentId: string | null;
  branchId: string | null;
  academicYearId: string | null;
  batchId: string | null;
  classSection: string | null;
}

export interface AppVariables {
  requestId: string;
  db: CampusBridgeDatabase;
  actor?: ActorContext;
  coordinatorScopes?: CoordinatorScopeRow[];
  resolvedRole?: Role;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: AppVariables;
};
