import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import * as schema from "./schema/index.js";

export type CampusBridgeDatabase = PostgresJsDatabase<typeof schema>;

export function createDatabase(connectionString: string) {
  const client = postgres(connectionString, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
  });

  return {
    client,
    db: drizzle(client, { schema }),
  };
}

/**
 * Run tenant-owned SQL in one PostgreSQL transaction after setting the local RLS
 * context. The caller must pass a tenant ID already resolved from verified
 * membership by the API authorization layer — never directly from client input.
 */
export async function withTenantTransaction<T>(
  client: Sql,
  verifiedTenantId: string,
  work: (transaction: CampusBridgeDatabase) => Promise<T>
): Promise<T> {
  return client.begin(async (transaction) => {
    await transaction`select set_config('app.current_tenant_id', ${verifiedTenantId}, true)`;
    const tenantDb = drizzle(transaction as unknown as Sql, { schema });
    return work(tenantDb);
  }) as Promise<T>;
}

/**
 * Drizzle-native transaction helper setting transaction-local `app.current_tenant_id`.
 */
export async function withTenantTx<T>(
  db: CampusBridgeDatabase,
  verifiedTenantId: string,
  work: (tx: CampusBridgeDatabase) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${verifiedTenantId}, true)`);
    return work(tx as unknown as CampusBridgeDatabase);
  });
}
