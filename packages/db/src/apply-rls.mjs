import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  throw new Error("DATABASE_URL environment variable is required.");
}

const rlsPath = path.resolve(import.meta.dirname, "rls.sql");
const rlsSql = fs.readFileSync(rlsPath, "utf8");

const sql = postgres(dbUrl, { max: 1 });
try {
  await sql.unsafe(rlsSql);
  console.warn("Applied PostgreSQL Row-Level Security (FORCE RLS) policies cleanly.");
} finally {
  await sql.end();
}
