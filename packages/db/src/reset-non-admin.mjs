import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const KEEP_TABLES = new Set([
  "users",
  "platform_users",
  "__drizzle_migrations",
  "drizzle_migrations",
]);

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../apps/api/.dev.vars"),
    path.resolve(currentDir, "../.env"),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const line = fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("DATABASE_URL="));
    if (line) {
      return line.replace(/^DATABASE_URL=/, "").trim().replace(/^"|"$/g, "");
    }
  }
  return null;
}

if (!process.argv.includes("--confirm-wipe")) {
  console.error(
    "Refusing to wipe database without --confirm-wipe flag. This deletes all tenants, students, companies, drives, invitations, and non-admin users while keeping platform admins."
  );
  process.exit(1);
}

const dbUrl = loadDatabaseUrl();
if (!dbUrl) {
  console.error("DATABASE_URL is not set and could not be read from apps/api/.dev.vars.");
  process.exit(1);
}

const sql = postgres(dbUrl, { max: 1 });

try {
  const result = await sql.begin(async (tx) => {
    await tx`
      DELETE FROM platform_users
      WHERE user_id IN (
        SELECT id FROM users WHERE email LIKE 'it\_%' ESCAPE '\'
      )
    `;

    const admins = await tx`
      SELECT u.id, u.email, u.full_name, p.platform_role
      FROM platform_users p
      JOIN users u ON u.id = p.user_id
      WHERE p.is_active = true
    `;

    if (admins.length === 0) {
      throw new Error("Aborting wipe: no active platform_users found.");
    }

    const tables = await tx`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `;

    const toTruncate = tables
      .map((r) => String(r.tablename))
      .filter((name) => !KEEP_TABLES.has(name));

    if (toTruncate.length > 0) {
      const quoted = toTruncate.map((t) => `"public"."${t.replace(/"/g, '""')}"`).join(", ");
      await tx.unsafe(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
    }

    const deletedUsers = await tx`
      DELETE FROM users
      WHERE id NOT IN (SELECT user_id FROM platform_users)
      RETURNING id, email
    `;

    const remainingUsers = await tx`
      SELECT id, email, full_name, status
      FROM users
      ORDER BY email
    `;

    return {
      truncatedTables: toTruncate,
      deletedNonAdminUsers: deletedUsers.length,
      preservedAdmins: remainingUsers,
    };
  });

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} finally {
  await sql.end({ timeout: 3 });
}
