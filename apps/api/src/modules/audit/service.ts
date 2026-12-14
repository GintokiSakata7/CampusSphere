import { auditLogs, platformAuditLogs, type CampusBridgeDatabase } from "@campusbridge/db";
import type { ActorContext } from "@campusbridge/shared";

type DbOrTx = Pick<CampusBridgeDatabase, "insert">;

export async function recordTenantAudit(
  db: DbOrTx,
  params: {
    tenantId: string;
    actor: ActorContext | null;
    action: string;
    resourceType: string;
    resourceId?: string;
    prevState?: unknown;
    newState?: unknown;
    reason?: string;
    requestId?: string;
  }
) {
  await db.insert(auditLogs).values({
    tenantId: params.tenantId,
    actorUserId: params.actor?.userId ?? null,
    actorRole: params.actor?.role ?? "system",
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    prevState: params.prevState ?? null,
    newState: params.newState ?? null,
    reason: params.reason ?? null,
    requestId: params.requestId ?? null,
  });
}

export async function recordPlatformAudit(
  db: DbOrTx,
  params: {
    actorUserId: string;
    action: string;
    targetTenantId?: string;
    resourceType: string;
    resourceId?: string;
    prevState?: unknown;
    newState?: unknown;
    reason?: string;
  }
) {
  await db.insert(platformAuditLogs).values({
    actorUserId: params.actorUserId,
    action: params.action,
    targetTenantId: params.targetTenantId ?? null,
    resourceType: params.resourceType,
    resourceId: params.resourceId ?? null,
    prevState: params.prevState ?? null,
    newState: params.newState ?? null,
    reason: params.reason ?? null,
  });
}
