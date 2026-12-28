import { createDatabase } from "@campusbridge/db";
import { API_ERROR_CODES } from "@campusbridge/shared";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { getPostgresErrorCode, jsonError } from "./lib/http.js";
import { applicationsRouter } from "./modules/applications/routes.js";
import { authRouter } from "./modules/auth/routes.js";
import { companiesRouter } from "./modules/companies/routes.js";
import { dashboardsRouter } from "./modules/dashboards/routes.js";
import { drivesRouter } from "./modules/drives/routes.js";
import { announcementsRouter, mockTestsRouter } from "./modules/engagement/routes.js";
import { filesRouter } from "./modules/files/routes.js";
import { integrationsRouter } from "./modules/integrations/routes.js";
import { offersRouter } from "./modules/offers/routes.js";
import { orgRouter } from "./modules/org/routes.js";
import { platformRouter } from "./modules/platform/routes.js";
import { schedulesRouter } from "./modules/schedules/routes.js";
import { staffRouter } from "./modules/staff/routes.js";
import { studentsRouter } from "./modules/students/routes.js";
import type { AppEnv } from "./types.js";

function isOriginAllowed(origin: string, patterns: readonly string[]): boolean {
  for (const pattern of patterns) {
    if (pattern === origin) return true;
    if (pattern.startsWith("https://*.")) {
      const suffix = pattern.slice("https://*".length);
      if (origin.startsWith("https://") && origin.endsWith(suffix)) {
        const subdomain = origin.slice("https://".length, origin.length - suffix.length);
        if (/^[a-z0-9-]+$/i.test(subdomain)) return true;
      }
    }
  }
  return false;
}

export const app = new Hono<AppEnv>();

app.use("*", requestId());
app.use("*", secureHeaders());
app.use(
  "/api/*",
  cors({
    origin: (origin, context) => {
      if (!origin) return "";
      const rawOrigin: string = context.env.WEB_ORIGIN ?? "http://localhost:5173";
      const allowed = rawOrigin
        .split(",")
        .map((s: string) => s.trim())
        .filter(Boolean);
      return isOriginAllowed(origin, allowed) ? origin : "";
    },
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "X-CSRF-Token", "X-Tenant-ID", "X-Portal"],
    credentials: true,
    maxAge: 600,
  })
);

app.use("/api/*", async (c, next) => {
  const connStr = c.env.HYPERDRIVE?.connectionString ?? c.env.DATABASE_URL;
  if (!connStr) {
    await next();
    return;
  }
  const { client, db } = createDatabase(connStr);
  c.set("db", db);
  try {
    await next();
  } finally {
    const closeTask = client.end({ timeout: 2 }).catch(() => undefined);
    try {
      c.executionCtx.waitUntil(closeTask);
    } catch {
      await closeTask;
    }
  }
});

app.get("/health", (context) =>
  context.json({
    data: {
      status: "ok",
      service: "campussphere-api",
      environment: context.env.APP_ENV ?? "development",
    },
  })
);

app.get("/api/v1/health", (context) =>
  context.json({
    data: {
      status: "ok",
      service: "campussphere-api",
      version: "v1",
      environment: context.env.APP_ENV ?? "development",
    },
  })
);

const v1 = new Hono<AppEnv>();
v1.route("/auth", authRouter);
v1.route("/platform", platformRouter);
v1.route("/org", orgRouter);
v1.route("/staff", staffRouter);
v1.route("/students", studentsRouter);
v1.route("/companies", companiesRouter);
v1.route("/drives", drivesRouter);
v1.route("/applications", applicationsRouter);
v1.route("/offers", offersRouter);
v1.route("/schedules", schedulesRouter);
v1.route("/announcements", announcementsRouter);
v1.route("/mock-tests", mockTestsRouter);
v1.route("/files", filesRouter);
v1.route("/integrations", integrationsRouter);
v1.route("/dashboards", dashboardsRouter);

app.route("/api/v1", v1);

app.notFound((context) =>
  context.json(
    {
      error: {
        code: API_ERROR_CODES.NOT_FOUND,
        message: "The requested resource was not found.",
        request_id: context.get("requestId"),
      },
    },
    404
  )
);

app.onError((error, context) => {
  const pgCode = getPostgresErrorCode(error);
  if (pgCode === "23505") {
    return jsonError(context, 409, API_ERROR_CODES.CONFLICT, "A record with these unique details already exists.");
  }
  if (pgCode === "23503") {
    return jsonError(
      context,
      400,
      API_ERROR_CODES.VALIDATION_ERROR,
      "Referenced resource does not exist or belongs to another institution."
    );
  }
  if (pgCode === "22P02") {
    return jsonError(context, 400, API_ERROR_CODES.VALIDATION_ERROR, "Invalid identifier format.");
  }

  const isTransientDbError =
    /CONNECT_TIMEOUT|ECONNRESET|ETIMEDOUT|CONNECTION_ENDED|CONNECTION_DESTROYED/i.test(error.message);

  console.error("Unhandled API error", {
    request_id: context.get("requestId"),
    message: error.message,
  });

  if (isTransientDbError) {
    return jsonError(
      context,
      503,
      API_ERROR_CODES.INTERNAL_ERROR,
      "Temporary database connection interruption. Please retry."
    );
  }

  return jsonError(context, 500, API_ERROR_CODES.INTERNAL_ERROR, "An unexpected error occurred.");
});
