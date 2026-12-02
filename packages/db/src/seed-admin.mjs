import crypto from "node:crypto";
import postgres from "postgres";

const dbUrl = process.env.DATABASE_URL;
const email = (process.env.PLATFORM_ADMIN_EMAIL || "").trim().toLowerCase();
const password = process.env.PLATFORM_ADMIN_PASSWORD || "";
const fullName = process.env.PLATFORM_ADMIN_NAME || "Majin Platform Operator";

if (!dbUrl || !email || password.length < 8) {
  throw new Error(
    "Set DATABASE_URL, PLATFORM_ADMIN_EMAIL, and PLATFORM_ADMIN_PASSWORD (>=8 chars) before running seed-admin."
  );
}

const salt = crypto.randomBytes(16);
const derived = crypto.pbkdf2Sync(password, salt, 100_000, 32, "sha256");
const passwordHash = `pbkdf2_sha256$100000$${salt.toString("hex")}$${derived.toString("hex")}`;

const sql = postgres(dbUrl, { max: 1 });
try {
  await sql.begin(async (tx) => {
    const existing = await tx`SELECT id FROM users WHERE email = ${email} LIMIT 1`;
    let userId;
    if (existing.length > 0) {
      userId = existing[0].id;
      await tx`
        UPDATE users SET password_hash = ${passwordHash}, full_name = ${fullName}, status = 'active', email_verified_at = NOW()
        WHERE id = ${userId}
      `;
    } else {
      const inserted = await tx`
        INSERT INTO users (email, password_hash, full_name, email_verified_at, status)
        VALUES (${email}, ${passwordHash}, ${fullName}, NOW(), 'active')
        RETURNING id
      `;
      userId = inserted[0].id;
    }

    await tx`
      INSERT INTO platform_users (user_id, platform_role, is_active)
      VALUES (${userId}, 'super_admin', true)
      ON CONFLICT (user_id) DO UPDATE SET is_active = true
    `;
  });
  console.warn(`Seeded Platform Super Admin (${email}).`);
} finally {
  await sql.end();
}
