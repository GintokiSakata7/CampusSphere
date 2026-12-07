import { academicYears, batches, type CampusBridgeDatabase } from "@campusbridge/db";
import { and, desc, eq } from "drizzle-orm";

type DbClient = Pick<CampusBridgeDatabase, "select" | "insert">;

function getActivePlacementEndYear(hintYear?: number): number {
  const now = new Date();
  const calEnd = now.getMonth() + 1 >= 6 ? now.getFullYear() + 1 : now.getFullYear();
  if (!hintYear) return calEnd;
  return hintYear >= calEnd && hintYear <= calEnd + 1 ? hintYear : calEnd;
}

/**
 * Resolves a tenant-owned academic year ID for batch or drive creation.
 * If no explicit ID is given, picks the tenant's current year or auto-creates
 * an active placement cycle record so institutions only need to manage batches.
 */
export async function resolveTenantAcademicYearId(
  db: DbClient,
  tenantId: string,
  options?: {
    explicitYearId?: string;
    preferredBatchIds?: readonly string[];
    graduationYearHint?: number;
  }
): Promise<string | null> {
  if (options?.explicitYearId) {
    const [explicit] = await db
      .select({ id: academicYears.id })
      .from(academicYears)
      .where(and(eq(academicYears.tenantId, tenantId), eq(academicYears.id, options.explicitYearId)))
      .limit(1);
    return explicit?.id ?? null;
  }

  const firstBatchId = options?.preferredBatchIds?.[0];
  if (firstBatchId) {
    const [batchRow] = await db
      .select({ academicYearId: batches.academicYearId })
      .from(batches)
      .where(and(eq(batches.tenantId, tenantId), eq(batches.id, firstBatchId)))
      .limit(1);
    if (batchRow) return batchRow.academicYearId;
  }

  const [existing] = await db
    .select({ id: academicYears.id })
    .from(academicYears)
    .where(eq(academicYears.tenantId, tenantId))
    .orderBy(desc(academicYears.isCurrent))
    .limit(1);

  if (existing) return existing.id;

  const endYear = getActivePlacementEndYear(options?.graduationYearHint);
  const startYear = endYear - 1;
  const label = `${startYear}-${String(endYear).slice(-2)}`;

  await db
    .insert(academicYears)
    .values({
      tenantId,
      label,
      startsOn: `${startYear}-06-01`,
      endsOn: `${endYear}-05-31`,
      isCurrent: true,
    })
    .onConflictDoNothing();

  const [created] = await db
    .select({ id: academicYears.id })
    .from(academicYears)
    .where(and(eq(academicYears.tenantId, tenantId), eq(academicYears.label, label)))
    .limit(1);

  return created?.id ?? null;
}
