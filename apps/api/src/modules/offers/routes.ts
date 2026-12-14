import {
  applications,
  companies,
  drives,
  offerStatusHistory,
  offers,
  recruiterDriveAssignments,
  recruiters,
  studentProfiles,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  ConfirmOffersSchema,
  RespondOfferSchema,
  SubmitRecruiterResultsSchema,
} from "@campusbridge/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { scheduleBackgroundDriveSheetRefresh } from "../integrations/sync-service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildOfferReleasedEmail } from "../notifications/templates.js";

export const offersRouter = new Hono<AppEnv>();

offersRouter.use("/*", requireAuth);

/**
 * Recruiter provisional selection submission.
 * Does NOT finalize official offers or placement statistics until TPO confirms.
 */
offersRouter.post("/drives/:driveId/submit-results", requirePermission("offers:submit_results"), async (c) => {
  const driveId = c.req.param("driveId");
  const raw = await c.req.json().catch(() => null);
  const parsed = SubmitRecruiterResultsSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Select at least one candidate.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [rec] = await tx
      .select()
      .from(recruiters)
      .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
      .limit(1);
    if (!rec) return { error: "forbidden" as const };

    const [assign] = await tx
      .select()
      .from(recruiterDriveAssignments)
      .where(
        and(
          eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
          eq(recruiterDriveAssignments.recruiterId, rec.id),
          eq(recruiterDriveAssignments.driveId, driveId)
        )
      )
      .limit(1);
    if (!assign) return { error: "forbidden" as const };

    await tx
      .update(applications)
      .set({ status: "provisional_selected" })
      .where(
        and(
          eq(applications.tenantId, actor.tenantId!),
          eq(applications.driveId, driveId),
          inArray(applications.id, parsed.data.selected_application_ids)
        )
      );

    await tx
      .update(drives)
      .set({ resultsSubmittedAt: new Date() })
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.results_submitted_by_recruiter",
      resourceType: "drive",
      resourceId: driveId,
      newState: {
        selectedCount: parsed.data.selected_application_ids.length,
        notes: parsed.data.notes ?? null,
      },
      requestId: c.get("requestId"),
    });

    return { error: null };
  });

  if (result.error === "forbidden") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not assigned to this drive.");
  }

  return c.json({ data: { submitted: true, pending_tpo_confirmation: true } });
});

/**
 * TPO exclusive official confirmation & offer issuance.
 */
offersRouter.post("/drives/:driveId/confirm", requirePermission("offers:confirm_official"), async (c) => {
  const driveId = c.req.param("driveId");
  const raw = await c.req.json().catch(() => null);
  const parsed = ConfirmOffersSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid offer confirmation payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [driveRow] = await tx
      .select({ drive: drives, companyName: companies.name })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!driveRow) return { error: "not_found" as const };

    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);

    const selectedApps = await tx
      .select({
        app: applications,
        studentName: users.fullName,
        studentEmail: users.email,
      })
      .from(applications)
      .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(
        and(
          eq(applications.tenantId, actor.tenantId!),
          eq(applications.driveId, driveId),
          inArray(applications.id, input.application_ids)
        )
      );

    if (selectedApps.length === 0) return { error: "apps_not_found" as const };

    const createdOffers = [];
    for (const s of selectedApps) {
      const [offer] = await tx
        .insert(offers)
        .values({
          tenantId: actor.tenantId!,
          driveId,
          applicationId: s.app.id,
          studentId: s.app.studentId,
          companyId: driveRow.drive.companyId,
          offerType: input.offer_type,
          ctcAmount: input.ctc_amount !== undefined ? input.ctc_amount.toFixed(2) : driveRow.drive.ctcMax,
          stipendAmount:
            input.stipend_amount !== undefined ? input.stipend_amount.toFixed(2) : driveRow.drive.stipendMonthly,
          joiningDate: input.joining_date ?? null,
          status: "released_to_student",
          tpoConfirmedBy: actor.userId,
          tpoConfirmedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [offers.tenantId, offers.applicationId],
          set: {
            offerType: input.offer_type,
            status: "released_to_student",
            tpoConfirmedBy: actor.userId,
            tpoConfirmedAt: new Date(),
          },
        })
        .returning();

      await tx.insert(offerStatusHistory).values({
        tenantId: actor.tenantId!,
        offerId: offer!.id,
        previousStatus: null,
        newStatus: "released_to_student",
        actorUserId: actor.userId,
        reason: "Official selection confirmed and released by TPO",
      });

      await tx
        .update(applications)
        .set({ status: "selected" })
        .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, s.app.id)));

      createdOffers.push({ offer: offer!, studentName: s.studentName, studentEmail: s.studentEmail });
    }

    await tx
      .update(drives)
      .set({ resultsConfirmedAt: new Date(), status: "completed" })
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "offer.confirmed",
      resourceType: "drive",
      resourceId: driveId,
      newState: { confirmedCount: createdOffers.length, offerType: input.offer_type },
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      collegeName: tenantRow?.name ?? "CampusSphere",
      companyName: driveRow.companyName,
      driveTitle: driveRow.drive.title,
      createdOffers,
    };
  });

  if (outcome.error === "not_found" || outcome.error === "apps_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive or selected applications not found.");
  }

  const portalUrl = buildPublicAppUrl(c.env, "/student");
  await Promise.allSettled(
    outcome.createdOffers.map((item) => {
      const mail = buildOfferReleasedEmail({
        collegeName: outcome.collegeName,
        studentName: item.studentName,
        companyName: outcome.companyName,
        driveTitle: outcome.driveTitle,
        offerType: input.offer_type,
        portalUrl,
      });
      return sendTrackedEmail(db, c.env, {
        tenantId: actor.tenantId!,
        to: item.studentEmail,
        templateKey: "offer.released",
        ...mail,
      });
    })
  );

  scheduleBackgroundDriveSheetRefresh(c, driveId);
  return c.json({ data: { confirmed_count: outcome.createdOffers.length } }, 201);
});

offersRouter.get("/me", requirePermission("offers:respond_own"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [student] = await tx
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);
    if (!student) return [];

    return tx
      .select({
        offer: offers,
        companyName: companies.name,
        driveTitle: drives.title,
      })
      .from(offers)
      .innerJoin(companies, eq(offers.companyId, companies.id))
      .innerJoin(drives, eq(offers.driveId, drives.id))
      .where(and(eq(offers.tenantId, actor.tenantId!), eq(offers.studentId, student.id)))
      .orderBy(desc(offers.createdAt));
  });

  return c.json({ data: rows });
});

offersRouter.post("/:id/respond", requirePermission("offers:respond_own"), async (c) => {
  const offerId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = RespondOfferSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid response.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .select({
        offer: offers,
        studentUserId: studentProfiles.userId,
      })
      .from(offers)
      .innerJoin(studentProfiles, eq(offers.studentId, studentProfiles.id))
      .where(and(eq(offers.tenantId, actor.tenantId!), eq(offers.id, offerId)))
      .limit(1);

    if (!row) return { error: "not_found" as const };
    if (row.studentUserId !== actor.userId) return { error: "forbidden" as const };
    if (row.offer.status !== "released_to_student") {
      return { error: "already_responded" as const };
    }

    const [updatedOffer] = await tx
      .update(offers)
      .set({ status: input.decision, respondedAt: new Date() })
      .where(and(eq(offers.tenantId, actor.tenantId!), eq(offers.id, offerId)))
      .returning();

    await tx.insert(offerStatusHistory).values({
      tenantId: actor.tenantId!,
      offerId,
      previousStatus: row.offer.status,
      newStatus: input.decision,
      actorUserId: actor.userId,
      reason: input.reason ?? null,
    });

    if (input.decision === "accepted") {
      const nextPlacementStatus = row.offer.offerType === "internship" ? "placed_internship" : "placed_fte";
      await tx
        .update(studentProfiles)
        .set({ placementStatus: nextPlacementStatus, updatedAt: new Date() })
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.id, row.offer.studentId)));
    }

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: `offer.${input.decision}`,
      resourceType: "offer",
      resourceId: offerId,
      prevState: { status: row.offer.status },
      newState: { status: input.decision },
      reason: input.reason,
      requestId: c.get("requestId"),
    });

    return { error: null, offer: updatedOffer! };
  });

  if (result.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Offer not found.");
  if (result.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not your offer.");
  if (result.error === "already_responded") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "You have already responded to this offer.");
  }

  return c.json({ data: result.offer });
});
