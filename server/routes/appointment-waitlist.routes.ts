/**
 * Appointment Waitlist, Slot Holds & Conflict Check
 * Extracted from appointment.routes.ts
 */

import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { db, pool } from "../db";
import { z } from "zod";
import { eq, and, desc, or, inArray } from "drizzle-orm";
import {
  insertAppointmentSchema,
  reviews,
  appointments,
  walletTransactions,
} from "@shared/schema";
import {
  authenticateToken,
  type AuthRequest,
  invalidateAuthCache,
} from "../middleware/auth";
import {
  type CountryCode,
  isAdminRole,
  isGlobalAdmin,
  isCountryCode,
  canAccessCountry,
  countryCurrency,
} from "../middleware/country";
import {
  checkConflict,
  getBufferSettings,
  BLOCKING_STATUSES,
} from "../conflictEngine";
import { supportsVisitType } from "../lib/visitType";
import { validateServicePackageForBooking } from "../lib/service-package-pricing";
import { checkHomeVisitCoverage, isValidCoordinates } from "../services/location.service";
import { dispatchNotification, notify } from "../services/notification-dispatcher";
import { trackEvent } from "../services/analyticsTracker";
import { broadcastSlotMutation } from "../lib/slotEvents";
import { localToUTC, getProviderTimezone } from "../lib/tzUtils";
import {
  getStripe,
  isStripeConfigured,
  createCheckoutSession,
} from "../stripe";
import {
  canTransition,
  isTerminalStatus,
  nextStatusesFor,
} from "../lib/appointmentStatus";
import {
  APPOINTMENT_ACTIONS,
  REASON_CODES,
  type AppointmentAction,
  type ActorRole,
  hoursUntilStart,
  checkAction,
} from "../lib/appointmentActions";
import { icsAttachment } from "../utils/ics";
import { rejectIfPlatformFrozen } from "../lib/circuit-breaker";
import { generateInvoicePDF } from "../utils/invoice-gen";
import { createInvoiceForAppointment } from "../utils/invoice-helper";
import { sanitizeUser } from "../utils/sanitize";
import { getRates, fromUSDSync, toUSDSync, formatSync, formatLocal } from "../services/currency";
import { getOrCreateVideoSession } from "../services/video";
import { slog } from "../lib/logger";
import { pushToUser, isUserOnline } from "../chat/ws";
import {
  sendAppointmentEmail,
  resend,
  FROM_EMAIL,
  maybeQualifyReferralForAppointment,
  notifyWaitlistForFreedSlot,
  REFERRAL_REFERRER_REWARD,
  REFERRAL_REFERRED_REWARD,
  REFERRAL_REWARD_CURRENCY,
  WAITLIST_NOTIFY_FANOUT,
  fireAdminNotification,
} from "./shared/helpers";
import { logSystemEvent } from "../middleware/monitoring";

export function registerAppointmentWaitlistRoutes(app: Express): void {
  app.post("/api/waitlist", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        providerId: z.string().min(1),
        serviceId: z.string().optional(),
        preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        preferredStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        preferredEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        notes: z.string().max(500).optional(),
      });
      const data = schema.parse(req.body);
      // Soft-dedupe: if the same patient already has an active entry for this
      // provider+date, return the existing one instead of stacking duplicates.
      const existing = await storage.getWaitlistEntriesByPatient(req.user!.id);
      const dup = existing.find(e =>
        e.providerId === data.providerId &&
        e.status === "active" &&
        (e.preferredDate || null) === (data.preferredDate || null),
      );
      if (dup) return res.status(200).json(dup);
      const entry = await storage.createWaitlistEntry({
        patientId: req.user!.id,
        ...data,
      } as any);
      // Module 7: track event
      trackEvent({
        eventType: "waitlist_joined",
        userId: req.user!.id,
        countryCode: req.user!.countryCode ?? null,
        providerId: data.providerId,
        metadata: { preferredDate: data.preferredDate ?? null },
      });
      // Confirm to the patient that they've been added to the waitlist
      try {
        const providerWithUser = await storage.getProviderWithUser(data.providerId);
        const providerName = providerWithUser
          ? `${providerWithUser.user.firstName} ${providerWithUser.user.lastName}`.trim()
          : "your selected provider";
        notify.waitlistJoined(req.user!.id, {
          providerName,
          preferredDate: data.preferredDate,
        }).catch(e => console.error("[waitlist] join notification failed:", e));
      } catch (notifyErr) {
        console.error("[waitlist] join notification lookup failed:", notifyErr);
      }
      res.status(201).json(entry);
    } catch (error: any) {
      if (error?.issues) return res.status(400).json({ message: "Invalid waitlist entry", issues: error.issues });
      console.error("[waitlist] create failed:", error);
      res.status(500).json({ message: "Failed to join waitlist" });
    }
  });

  // Patient lists their own waitlist entries (active + history). Hydrated with
  // provider name and service name so the frontend doesn't need extra roundtrips.
  app.get("/api/waitlist/me", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const entries = await storage.getWaitlistEntriesByPatient(req.user!.id);
      const providerIds = Array.from(new Set(entries.map(e => e.providerId)));
      const serviceIds = Array.from(new Set(entries.map(e => e.serviceId).filter(Boolean))) as string[];
      const [providers, serviceRows] = await Promise.all([
        providerIds.length ? Promise.all(providerIds.map(id => storage.getProvider(id))) : Promise.resolve([]),
        serviceIds.length ? Promise.all(serviceIds.map(id => storage.getService(id))) : Promise.resolve([]),
      ]);
      const provMap = new Map(providers.filter(Boolean).map(p => [p!.id, p!]));
      const svcMap = new Map(serviceRows.filter(Boolean).map(s => [s!.id, s!]));
      res.json(entries.map(e => ({
        ...e,
        provider: provMap.get(e.providerId)
          ? { id: provMap.get(e.providerId)!.id, businessName: (provMap.get(e.providerId) as any)?.businessName ?? null }
          : null,
        service: e.serviceId && svcMap.get(e.serviceId)
          ? { id: svcMap.get(e.serviceId)!.id, name: svcMap.get(e.serviceId)!.name }
          : null,
      })));
    } catch (error) {
      console.error("[waitlist/me] failed:", error);
      res.status(500).json({ message: "Failed to load waitlist" });
    }
  });

  // Patient (or admin) removes themselves from the waitlist.
  app.delete("/api/waitlist/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const entry = await storage.getWaitlistEntry(req.params.id);
      if (!entry) return res.status(404).json({ message: "Entry not found" });
      if (entry.patientId !== req.user!.id && !isAdminRole(req.user!.role)) {
        return res.status(403).json({ message: "Forbidden" });
      }
      await storage.updateWaitlistEntry(req.params.id, { status: "cancelled" } as any);
      res.json({ ok: true });
    } catch (error) {
      console.error("[waitlist/delete] failed:", error);
      res.status(500).json({ message: "Failed to leave waitlist" });
    }
  });

  // Lightweight endpoint used by the registration page to validate a referral
  // code (entered manually or via ?ref=) before submitting the signup form,
  // so the user gets immediate feedback like "Referred by Jane D. ✓".
  app.post("/api/slot-holds", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (await rejectIfPlatformFrozen(res)) return;
      const userId = req.user!.id;
      const schema = z.object({
        providerId: z.string(),
        practitionerId: z.string().optional().nullable(),
        serviceId: z.string().optional().nullable(),
        servicePackageId: z.string().optional().nullable(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
        visitType: z.enum(["clinic", "home", "online"]).default("clinic"),
        patientLatitude: z.number().finite().optional().nullable(),
        patientLongitude: z.number().finite().optional().nullable(),
        additionalSlots: z
          .array(
            z.object({
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              startTime: z.string().regex(/^\d{2}:\d{2}$/),
              endTime: z.string().regex(/^\d{2}:\d{2}$/),
            }),
          )
          .max(5)
          .optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0]?.message });
      const extraSlots = parsed.data.additionalSlots ?? [];
      const allSlots = [
        { date: parsed.data.date, startTime: parsed.data.startTime, endTime: parsed.data.endTime },
        ...extraSlots,
      ];

      // Load service-level or bundled-package buffer settings so the hold respects padding.
      let holdSvcBufBefore = 0;
      let holdSvcBufAfter = 0;
      let effectiveHoldServiceId: string | null = parsed.data.serviceId ?? null;
      const providerRecord = await storage.getProvider(parsed.data.providerId).catch(() => null);
      if (parsed.data.servicePackageId) {
        const pkgRecord = await storage.getServicePackage(parsed.data.servicePackageId);
        const pkgCheck = validateServicePackageForBooking(pkgRecord, {
          providerId: parsed.data.providerId,
          visitType: parsed.data.visitType,
        });
        if (!pkgCheck.ok) {
          return res.status(pkgCheck.status).json({ message: pkgCheck.message });
        }
        holdSvcBufBefore = pkgCheck.resolved.bufferBefore;
        holdSvcBufAfter = pkgCheck.resolved.bufferAfter;
        effectiveHoldServiceId = effectiveHoldServiceId ?? pkgCheck.resolved.anchorService.id;
        if (parsed.data.visitType === "home") {
          const radiusKm =
            parseInt(String((providerRecord as any)?.maxTravelDistanceKm ?? "0")) ||
            parseInt(String((providerRecord as any)?.serviceRadiusKm ?? "0")) ||
            0;
          const providerLat = Number((providerRecord as any)?.latitude);
          const providerLng = Number((providerRecord as any)?.longitude);
          if (
            radiusKm > 0 &&
            isValidCoordinates(providerLat, providerLng) &&
            isValidCoordinates(parsed.data.patientLatitude ?? NaN, parsed.data.patientLongitude ?? NaN)
          ) {
            const coverage = checkHomeVisitCoverage(
              { latitude: parsed.data.patientLatitude!, longitude: parsed.data.patientLongitude! },
              { latitude: providerLat, longitude: providerLng },
              radiusKm,
            );
            if (!coverage.isEligible) {
              return res.status(400).json({ message: "This address is outside the provider's home visit service area." });
            }
          }
        }
      } else if (parsed.data.serviceId) {
        try {
          const svc = await storage.getService(parsed.data.serviceId);
          if (!svc || svc.providerId !== parsed.data.providerId) {
            return res.status(400).json({ message: "Selected service does not belong to this provider." });
          }
          if (!supportsVisitType((svc as any).locationMode, parsed.data.visitType)) {
            return res.status(400).json({ message: "This service is not available for the selected visit type." });
          }
          if (parsed.data.visitType === "home") {
            const radiusKm =
              parseInt(String((providerRecord as any)?.maxTravelDistanceKm ?? "0")) ||
              parseInt(String((providerRecord as any)?.serviceRadiusKm ?? "0")) ||
              0;
            const providerLat = Number((providerRecord as any)?.latitude);
            const providerLng = Number((providerRecord as any)?.longitude);
            if (
              radiusKm > 0 &&
              isValidCoordinates(providerLat, providerLng) &&
              isValidCoordinates(parsed.data.patientLatitude ?? NaN, parsed.data.patientLongitude ?? NaN)
            ) {
              const coverage = checkHomeVisitCoverage(
                { latitude: parsed.data.patientLatitude!, longitude: parsed.data.patientLongitude! },
                { latitude: providerLat, longitude: providerLng },
                radiusKm,
              );
              if (!coverage.isEligible) {
                return res.status(400).json({ message: "This address is outside the provider's home visit service area." });
              }
            }
          }
          holdSvcBufBefore = svc?.bufferBefore ?? 0;
          holdSvcBufAfter  = svc?.bufferAfter  ?? 0;
        } catch { /* non-fatal; fall back to 0 */ }
      }

      const provTz = providerRecord
        ? await getProviderTimezone(parsed.data.providerId, (providerRecord as any).userId).catch(() => "UTC")
        : "UTC";

      // Validate every requested slot (primary + any additional multi-session slots)
      // against conflict engine and admin schedule overrides BEFORE creating holds.
      for (let i = 0; i < allSlots.length; i++) {
        const s = allSlots[i];
        const preConflict = await checkConflict({
          providerId: parsed.data.providerId,
          practitionerId: parsed.data.practitionerId,
          date: s.date,
          startTime: s.startTime,
          endTime: s.endTime,
          visitType: parsed.data.visitType,
          patientLatitude: parsed.data.patientLatitude ?? null,
          patientLongitude: parsed.data.patientLongitude ?? null,
          serviceBufferBefore: holdSvcBufBefore,
          serviceBufferAfter:  holdSvcBufAfter,
          excludePatientId: userId,
        });
        if (preConflict.result.hasConflict) {
          return res.status(409).json({
            message:
              allSlots.length > 1
                ? `Session #${i + 1} (${s.date} ${s.startTime}): ${preConflict.result.message}`
                : preConflict.result.message,
            conflictType: preConflict.result.conflictType,
            conflictId: preConflict.result.conflictId,
            sessionIndex: i,
          });
        }

        // C21.0 — Admin schedule block-out override check in provider's timezone.
        try {
          const slotStart = localToUTC(s.date, s.startTime, provTz);
          const slotEnd   = localToUTC(s.date, s.endTime, provTz);
          if (!isNaN(slotStart.getTime()) && !isNaN(slotEnd.getTime())) {
            const overrideRes = await pool.query(
              `SELECT id, override_reason FROM provider_schedule_overrides
               WHERE provider_id = $1
                 AND start_time < $3
                 AND end_time   > $2
               LIMIT 1`,
              [parsed.data.providerId, slotStart.toISOString(), slotEnd.toISOString()],
            );
            if (overrideRes.rows.length > 0) {
              const reason = overrideRes.rows[0].override_reason ?? "administrative block-out";
              return res.status(409).json({
                message: `This time slot is blocked by an administrative schedule override: ${reason}`,
                conflictType: "schedule_override",
                conflictId: overrideRes.rows[0].id,
                sessionIndex: i,
              });
            }
          }
        } catch (ovErr: any) {
          console.warn("[slot-holds] override check failed (non-fatal):", ovErr?.message);
        }
      }

      // L-07: Per-user active hold limit — allow up to max(MAX_ACTIVE_HOLDS, allSlots.length)
      // when creating a single bundled multi-session reservation.
      const MAX_ACTIVE_HOLDS = parseInt(process.env.MAX_ACTIVE_HOLDS_PER_USER ?? "3", 10);
      const effectiveLimit = Math.max(MAX_ACTIVE_HOLDS, allSlots.length);
      const activeHoldsRes = await pool.query(
        `SELECT COUNT(*) FROM appointment_slot_holds WHERE patient_id = $1 AND expires_at > NOW()`,
        [userId],
      );
      const activeHoldCount = parseInt(activeHoldsRes.rows[0]?.count ?? "0", 10);
      if (activeHoldCount >= effectiveLimit && extraSlots.length === 0) {
        return res.status(429).json({
          message: `You can hold at most ${MAX_ACTIVE_HOLDS} appointment slot${MAX_ACTIVE_HOLDS === 1 ? "" : "s"} at a time. Please complete or cancel an existing hold before creating a new one.`,
          activeHolds: activeHoldCount,
          maxAllowed: MAX_ACTIVE_HOLDS,
        });
      }

      // Clean up expired holds for each target slot & release previous holds for this patient on target dates
      const uniqueDates = Array.from(new Set(allSlots.map((s) => s.date)));
      for (const s of allSlots) {
        await pool.query(
          `DELETE FROM appointment_slot_holds
           WHERE provider_id = $1
             AND COALESCE(practitioner_id, '') = $2
             AND date = $3
             AND start_time = $4
             AND end_time = $5
             AND expires_at < NOW()`,
          [
            parsed.data.providerId,
            parsed.data.practitionerId ?? "",
            s.date,
            s.startTime,
            s.endTime,
          ],
        );
      }
      for (const d of uniqueDates) {
        await storage.deletePatientSlotHolds(userId, parsed.data.providerId, d);
      }

      const expiresAt = new Date(Date.now() + 3 * 60 * 1000);
      const createdHolds: any[] = [];
      try {
        for (let i = 0; i < allSlots.length; i++) {
          const s = allSlots[i];
          let holdRow: any;
          try {
            const inserted = await pool.query(
              `INSERT INTO appointment_slot_holds
                (provider_id, practitioner_id, patient_id, service_id, date, start_time, end_time, visit_type, expires_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
               RETURNING id, provider_id, practitioner_id, patient_id, service_id,
                         date, start_time, end_time, visit_type, expires_at, created_at`,
              [
                parsed.data.providerId,
                parsed.data.practitionerId ?? null,
                userId,
                effectiveHoldServiceId,
                s.date,
                s.startTime,
                s.endTime,
                parsed.data.visitType,
                expiresAt,
              ],
            );
            const row = inserted.rows[0];
            holdRow = {
              id: row.id,
              providerId: row.provider_id,
              practitionerId: row.practitioner_id,
              patientId: row.patient_id,
              serviceId: row.service_id,
              date: row.date,
              startTime: row.start_time,
              endTime: row.end_time,
              visitType: row.visit_type,
              expiresAt: row.expires_at,
              createdAt: row.created_at,
            };
          } catch (legacyInsertErr: any) {
            const legacyCode = legacyInsertErr?.code ?? legacyInsertErr?.cause?.code;
            if (legacyCode !== "42703" && legacyCode !== "42P01") throw legacyInsertErr;
            holdRow = await storage.createSlotHold({
              providerId: parsed.data.providerId,
              practitionerId: parsed.data.practitionerId ?? null,
              patientId: userId,
              date: s.date,
              startTime: s.startTime,
              endTime: s.endTime,
              visitType: parsed.data.visitType as "clinic" | "home" | "online",
              expiresAt,
            });
          }
          createdHolds.push(holdRow);
        }
      } catch (insertErr: any) {
        // Roll back any holds created earlier in this multi-session batch
        for (const h of createdHolds) {
          try {
            await storage.deleteSlotHold(h.id);
            broadcastSlotMutation(h.providerId, h.date, h.startTime, true);
          } catch {}
        }
        const pgCode = insertErr?.code ?? insertErr?.cause?.code;
        if (pgCode === "23505") {
          return res.status(409).json({
            message: "One of the selected slots was just reserved by another member. Please choose a different time.",
            conflictType: "slot_hold",
          });
        }
        throw insertErr;
      }

      for (const h of createdHolds) {
        broadcastSlotMutation(parsed.data.providerId, h.date, h.startTime, false);
      }
      return res.status(201).json({
        ...createdHolds[0],
        holdIds: createdHolds.map((h) => h.id),
      });
    } catch (e: any) {
      return res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/slot-holds/:holdId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const { holdId } = req.params;
      const hold = await storage.getSlotHold(holdId);
      if (!hold) return res.status(404).json({ message: "Hold not found" });
      if (hold.patientId !== req.user!.id) {
        return res.status(403).json({ message: "Forbidden" });
      }
      await storage.deleteSlotHold(holdId);
      // Broadcast to all /ws/slots clients: this slot is now available again
      broadcastSlotMutation(hold.providerId, hold.date, hold.startTime, true);
      return res.status(204).send();
    } catch (e: any) {
      return res.status(500).json({ message: e.message });
    }
  });

  // ── Explicit Hold Lease Release (Part 2) ─────────────────────────────────────
  // Immediately deletes an active appointment_slot_holds row so the slot
  // returns to the public marketplace.  Accepts both DELETE (explicit call from
  // the Back / Cancel buttons) and POST (navigator.sendBeacon on page unload —
  // browsers cannot send arbitrary DELETE requests via sendBeacon).
  //
  // DELETE /api/appointments/release-hold?holdId=<id>
  // POST   /api/appointments/release-hold  { holdId }

  async function handleReleaseHold(holdId: string, userId: string, res: Response) {
    try {
      const hold = await storage.getSlotHold(holdId);
      if (!hold) return res.status(404).json({ message: "Hold not found" });
      if (hold.patientId !== userId) return res.status(403).json({ message: "Forbidden" });
      await storage.deleteSlotHold(holdId);
      broadcastSlotMutation(hold.providerId, hold.date, hold.startTime, true);
      return res.status(204).send();
    } catch (e: any) {
      return res.status(500).json({ message: e.message });
    }
  }

  app.delete("/api/appointments/release-hold", authenticateToken, async (req: AuthRequest, res: Response) => {
    const holdId = (req.query.holdId ?? req.body?.holdId) as string | undefined;
    if (!holdId) return res.status(400).json({ message: "holdId required" });
    return handleReleaseHold(holdId, req.user!.id, res);
  });

  app.post("/api/appointments/release-hold", authenticateToken, async (req: AuthRequest, res: Response) => {
    const rawIds = Array.isArray(req.body?.holdIds)
      ? (req.body.holdIds as unknown[]).filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
    if (rawIds.length > 0) {
      try {
        for (const id of rawIds) {
          const hold = await storage.getSlotHold(id);
          if (hold && hold.patientId === req.user!.id) {
            await storage.deleteSlotHold(id);
            broadcastSlotMutation(hold.providerId, hold.date, hold.startTime, true);
          }
        }
        return res.status(204).send();
      } catch (e: any) {
        return res.status(500).json({ message: e.message });
      }
    }
    const holdId = (req.body?.holdId ?? req.query.holdId) as string | undefined;
    if (!holdId) return res.status(400).json({ message: "holdId required" });
    return handleReleaseHold(holdId, req.user!.id, res);
  });

  // ── Conflict Check endpoint ───────────────────────────────────────────────────
  // Allows the booking UI to pre-validate a slot before showing the payment page.

  app.post("/api/appointments/check-conflict", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        providerId: z.string(),
        practitionerId: z.string().optional().nullable(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
        visitType: z.enum(["clinic", "home", "online"]),
        serviceBufferBefore: z.number().int().min(0).max(240).optional(),
        serviceBufferAfter: z.number().int().min(0).max(240).optional(),
        patientLatitude: z.number().optional().nullable(),
        patientLongitude: z.number().optional().nullable(),
        excludeAppointmentId: z.string().optional(),
        excludeHoldId: z.string().optional(),
        serviceId: z.string().optional().nullable(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: parsed.error.errors[0]?.message });

      let serviceBufferBefore = parsed.data.serviceBufferBefore ?? 0;
      let serviceBufferAfter = parsed.data.serviceBufferAfter ?? 0;
      if (parsed.data.serviceId) {
        try {
          const service = await storage.getService(parsed.data.serviceId);
          serviceBufferBefore = Number(service?.bufferBefore ?? serviceBufferBefore);
          serviceBufferAfter = Number(service?.bufferAfter ?? serviceBufferAfter);
        } catch { /* use values supplied by the caller */ }
      }
      const report = await checkConflict({
        ...parsed.data,
        serviceBufferBefore,
        serviceBufferAfter,
        // The authenticated patient's own hold is not a conflict.
        excludePatientId: req.user!.id,
      } as any);
      return res.json(report);
    } catch (e: any) {
      return res.status(500).json({ message: e.message });
    }
  });


}
