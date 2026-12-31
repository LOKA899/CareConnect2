/**
 * Provider Availability — /api/providers/:id/available-slots
 * Extracted from provider.routes.ts
 */

import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { db, pool } from "../db";
import { z } from "zod";
import { eq, and, desc, or, inArray, gte, lte, asc } from "drizzle-orm";
import {
  insertServiceSchema,
  updateServiceSchema,
  insertPractitionerSchema,
  insertServicePractitionerSchema,
  insertGroupSessionSchema,
  insertProviderTimeOffSchema,
  insertServicePackageSchema,
  services,
  practitioners,
  servicePractitioners,
  reviews,
  providers,
  users,
  providerDocuments,
} from "@shared/schema";
import {
  authenticateToken,
  optionalAuth,
  requireAdmin,
  requireGlobalAdmin,
  type AuthRequest,
  invalidateAuthCache,
} from "../middleware/auth";
import {
  type CountryCode,
  SUPPORTED_COUNTRIES,
  isCountryCode,
  isAdminRole,
  isGlobalAdmin,
  adminScopeFor,
  canAccessCountry,
  listingCountryFilter,
  countryCurrency,
} from "../middleware/country";
import { dispatchNotification } from "../services/notification-dispatcher";
import { trackEvent } from "../services/analyticsTracker";
import { getRates, fromUSDSync, toUSDSync, formatSync } from "../services/currency";
import { localToUTC, getProviderTimezone } from "../lib/tzUtils";
import { intersectPackageAvailabilityWindow } from "@shared/service-package-utils";
import { validateServicePackageForBooking } from "../lib/service-package-pricing";
import {
  uploadAvatarImage,
  uploadGalleryImage,
  deleteCloudinaryImage,
  deleteCloudinaryFile,
  isCloudinaryConfigured,
  uploadDocumentFile,
  uploadCredentialFile,
  generateSignedDocumentUrl,
} from "../services/cloudinary";
import {
  scoreProvider,
  rankProviders,
  type PatientContext,
  type ProviderCandidate,
} from "../services/providerMatcher";
import { providerListCache, providerSearchCache } from "../lib/cache";
import {
  sanitizeUser,
  sanitizeProviderWithUser,
  sanitizeProviderListItem,
} from "../utils/sanitize";
import { slog } from "../lib/logger";
import { requirePermission, PERMISSIONS } from "../middleware/rbac";
import {
  fireAdminNotification,
  sendAppointmentEmail,
} from "./shared/helpers";
import {
  effectiveWindow,
  findTravelDistanceConflict,
  getBufferSettings,
  getProviderBookedAppointments,
  violatesMinGap,
} from "../conflictEngine";
import { normalizeVisitType, supportsVisitType } from "../lib/visitType";
import multer from "multer";
import { notify } from "../services/notification-dispatcher";

async function getActiveSlotHolds(providerId: string, date: string) {
  try {
    return await pool.query(
      `SELECT h.start_time, h.end_time, h.patient_id, h.visit_type,
              COALESCE(s.buffer_before, 0) AS svc_buf_before,
              COALESCE(s.buffer_after, 0) AS svc_buf_after
         FROM appointment_slot_holds h
         LEFT JOIN services s ON s.id = h.service_id
        WHERE h.provider_id = $1 AND h.date = $2 AND h.expires_at > NOW()`,
      [providerId, date],
    );
  } catch (holdSchemaErr: any) {
    const holdSchemaCode = holdSchemaErr?.code ?? holdSchemaErr?.cause?.code;
    if (holdSchemaCode !== "42703" && holdSchemaCode !== "42P01") throw holdSchemaErr;
    return pool.query(
      `SELECT start_time, end_time, patient_id, visit_type,
              0 AS svc_buf_before, 0 AS svc_buf_after
         FROM appointment_slot_holds
        WHERE provider_id = $1 AND date = $2 AND expires_at > NOW()`,
      [providerId, date],
    );
  }
}

export function registerProviderAvailabilityRoutes(app: Express): void {
  // Get available time slots for a provider on a given date.
  // Combines the provider's published slots with their existing appointments
  // so the booking UI can disable already-booked times.
  // When practitionerId is given, the practitioner's own schedule is intersected
  // with the provider's schedule so only mutually-available slots are shown.
  app.get("/api/providers/:id/available-slots", async (req: Request, res: Response) => {
    try {
      const { date, serviceId, servicePackageId, visitType: qVisitType, practitionerId: qPractitionerId,
        patientLatitude: qPatientLatitude, patientLongitude: qPatientLongitude } = req.query as {
        date?: string; serviceId?: string; servicePackageId?: string; visitType?: string; practitionerId?: string;
        patientLatitude?: string; patientLongitude?: string;
      };
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ message: "date query param required (YYYY-MM-DD)" });
      }

      // Vacation mode: if the provider has an active time-off range covering
      // this date, return zero slots so patients can't pick the day.
      try {
        const off = await storage.isProviderOnTimeOff(req.params.id, date);
        if (off) return res.json([]);
      } catch (offErr) {
        console.error("Time-off lookup failed (continuing):", offErr);
      }

      // Fetch provider, time slots, booked appointments, provider blocks,
      // availability exceptions, and active slot holds in parallel.
      // Booked appointments include visit type and service buffers so the
      // picker uses exactly the same effective-window rules as checkout.
      const [provider, slots, bookedAppointments, provBlocksRes, availExRes, holdsRes] = await Promise.all([
        storage.getProvider(req.params.id),
        storage.getTimeSlotsByProvider(req.params.id, date),
        getProviderBookedAppointments(req.params.id, date, qPractitionerId ?? null),
        pool.query(
          `SELECT start_datetime::text, end_datetime::text FROM provider_blocks
           WHERE provider_id = $1
             AND start_datetime < ($2::date + INTERVAL '1 day')
             AND end_datetime > $2::date`,
          [req.params.id, date],
        ),
        pool.query(
          `SELECT date FROM availability_exceptions WHERE provider_id = $1 AND date = $2`,
          [req.params.id, date],
        ),
        getActiveSlotHolds(req.params.id, date),
      ]);
      if (!provider) return res.json([]);

      // Specific date exception: provider has marked this day as unavailable.
      if (availExRes.rows.length > 0) return res.json([]);

      // Part 4 — Build hold map for HELD status resolution.
      // Key: "HH:MM|HH:MM" → patient_id of the holding patient.
      const holdMap = new Map<string, string>();
      for (const row of (holdsRes as any).rows) {
        holdMap.set(`${row.start_time}|${row.end_time}`, row.patient_id);
      }

      // Part 5 — Burnout ceiling: if provider's max daily booking limit is reached, hide all slots.
      const maxDaily = (provider as any).maxPatientsPerDay;
      if (maxDaily) {
        try {
          const { rows: countRows } = await pool.query(
            `SELECT COUNT(*) FROM appointments
              WHERE provider_id = $1
                AND date = $2
                AND status IN ('pending','approved','confirmed','in_progress')`,
            [req.params.id, date],
          );
          const booked = parseInt(countRows[0]?.count ?? "0", 10);
          if (booked >= maxDaily) return res.json([]);
        } catch (ceilErr: any) {
          console.warn("[available-slots] burnout ceiling check failed (continuing):", ceilErr.message);
        }
      }

      // Build a set of blocked start times (used for explicit-slot isBooked flag).
      // Resolve optional service or bundled service package for slot-length, buffers, and hours override.
      const visitTypeKey = normalizeVisitType(qVisitType);
      let service: any | null = null;
      let resolvedPackage: ReturnType<typeof validateServicePackageForBooking> | null = null;
      if (servicePackageId) {
        try {
          const pkgRecord = await storage.getServicePackage(servicePackageId);
          resolvedPackage = validateServicePackageForBooking(pkgRecord, {
            providerId: req.params.id,
            visitType: visitTypeKey as "clinic" | "home" | "online",
          });
          if (!resolvedPackage.ok) {
            return res.json([]);
          }
          service = resolvedPackage.resolved.anchorService;
        } catch {
          return res.json([]);
        }
      } else if (serviceId) {
        try {
          service = await storage.getService(serviceId);
        } catch { /* ignore — fall back to defaults */ }
      }

      // Minimum notice: reject dates too close to now.
      const minNotice: number = (provider as any).minimumNoticeMinutes ?? 60;
      const maxBookingDays: number = (provider as any).maximumBookingDays ?? 90;

      // Phase 7 — Timezone-aware "now" (TZ Hardening Sprint).
      // providerTz comes from users.timezone — the single source of truth set by the
      // provider's setup form. Falls back through office_hours → "UTC".
      // providerLocalNowMs() returns the current instant expressed as if it were
      // the provider's local wall-clock time, so all slot comparisons below are
      // in the provider's frame of reference.
      const providerTz = await getProviderTimezone(
        (provider as any).id,
        (provider as any).userId,
      );

      const [dy, dm, dd] = date.split("-").map(Number);
      // Day boundary in the provider's timezone — used only for the max-booking-days guard.
      // We compare UTC instants so the check is TZ-accurate regardless of server locale.
      const provDayStartUtc = localToUTC(date, "00:00", providerTz).getTime();
      const provDayEndUtc   = localToUTC(date, "23:59", providerTz).getTime() + 60_000;
      const nowUtcMs = Date.now();

      // If the entire day is within the minimum-notice window, return nothing.
      if (provDayEndUtc <= nowUtcMs + minNotice * 60_000) return res.json([]);

      // If the day is beyond the maximum booking window, return nothing.
      const daysFromNow = (provDayStartUtc - nowUtcMs) / (24 * 60 * 60 * 1000);
      if (daysFromNow > maxBookingDays) return res.json([]);

      const toMins = (t: string) => {
        const [h, m] = t.split(":").map(Number);
        return (h || 0) * 60 + (m || 0);
      };
      const pad = (n: number) => String(n).padStart(2, "0");
      const fmt = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

      // Per-service availability hours: { clinic?, home?, online? } each { start, end }
      // Fetched once and shared by both the published-slots and synthetic paths.
      if (!resolvedPackage && service && !supportsVisitType((service as any).locationMode, visitTypeKey)) {
        return res.json([]);
      }
      const svcWindow = (resolvedPackage?.ok
        ? intersectPackageAvailabilityWindow(
            resolvedPackage.resolved.pkg.services as any,
            visitTypeKey as "clinic" | "home" | "online",
          )
        : (service?.availabilityHours as any)?.[visitTypeKey]) as
        | { start?: string; end?: string }
        | null
        | undefined;

      // ── Buffer & Schedule-Template helpers (shared across all paths) ──────────
      const templateDow = new Date(`${date}T00:00:00Z`).getUTCDay();
      type ScheduleTemplateWindow = {
        start: string;
        end: string;
        slotDurationMins: number;
        bufferBeforeMins: number;
        bufferAfterMins: number;
      };
      let scheduleWindows: ScheduleTemplateWindow[] = [];
      let hasModalityTemplates = false;
      try {
        const scheduleRows = await pool.query<{
          start_time: string;
          end_time: string;
          slot_duration_mins: number | null;
          buffer_before_mins: number | null;
          buffer_after_mins: number | null;
          modality: string | null;
        }>(
          `SELECT start_time, end_time, slot_duration_mins, buffer_before_mins, buffer_after_mins, modality
             FROM provider_schedule_templates
            WHERE provider_id = $1
              AND day_of_week = $2
              AND is_active = TRUE
              AND (modality IS NULL OR modality = $3)
            ORDER BY start_time`,
          [req.params.id, templateDow, visitTypeKey],
        );
        hasModalityTemplates = scheduleRows.rows.some(row => row.modality === visitTypeKey);
        const scopedRows = hasModalityTemplates
          ? scheduleRows.rows.filter(row => row.modality === visitTypeKey)
          : scheduleRows.rows.filter(row => row.modality == null);
        scheduleWindows = scopedRows.map(row => ({
          start: row.start_time,
          end: row.end_time,
          slotDurationMins: Number(row.slot_duration_mins ?? 30),
          bufferBeforeMins: Number(row.buffer_before_mins ?? 0),
          bufferAfterMins: Number(row.buffer_after_mins ?? 0),
        }));
      } catch (scheduleErr: any) {
        const pgCode = scheduleErr?.code ?? scheduleErr?.cause?.code;
        if (pgCode !== "42703") throw scheduleErr;
      }

      const templateBuffersFor = (startMins: number, endMins: number, win?: ScheduleTemplateWindow) => {
        if (win) {
          return { before: win.bufferBeforeMins, after: win.bufferAfterMins };
        }
        const covering = scheduleWindows.filter(
          w => startMins >= toMins(w.start) && endMins <= toMins(w.end),
        );
        const candidates = covering.length > 0 ? covering : scheduleWindows;
        let before = 0;
        let after = 0;
        for (const c of candidates) {
          before = Math.max(before, c.bufferBeforeMins);
          after = Math.max(after, c.bufferAfterMins);
        }
        return { before, after };
      };

      // Service-level buffers from the requested service or bundled package.
      const svcBufBefore = resolvedPackage?.ok
        ? resolvedPackage.resolved.bufferBefore
        : Number(service?.bufferBefore ?? 0);
      const svcBufAfter = resolvedPackage?.ok
        ? resolvedPackage.resolved.bufferAfter
        : Number(service?.bufferAfter ?? 0);
      const minGapMinutes = Number((provider as any).minGapMinutes ?? 0);

      // Provider-level buffer settings — fetched once.
      const bufSettings = await getBufferSettings(req.params.id, qPractitionerId ?? undefined);
      const provBufBefore =
        visitTypeKey === "home"   ? bufSettings.homeBufferBefore
          : visitTypeKey === "online" ? bufSettings.onlineBufferBefore
          : bufSettings.clinicBufferBefore;
      const provBufAfter =
        visitTypeKey === "home"   ? bufSettings.homeBufferAfter
          : visitTypeKey === "online" ? bufSettings.onlineBufferAfter
          : bufSettings.clinicBufferAfter;

      // Compute the requested slot's effective window using max(modality, template, service) buffers.
      const requestedWindow = (slotStartMins: number, slotEndMins: number, win?: ScheduleTemplateWindow) => {
        const tmpl = templateBuffersFor(slotStartMins, slotEndMins, win);
        return effectiveWindow(
          date,
          fmt(slotStartMins),
          fmt(slotEndMins),
          visitTypeKey === "home" || visitTypeKey === "online" ? visitTypeKey : "clinic",
          bufSettings,
          svcBufBefore,
          svcBufAfter,
          tmpl.before,
          tmpl.after,
        );
      };

      const patientLatitude = qPatientLatitude == null ? null : Number(qPatientLatitude);
      const patientLongitude = qPatientLongitude == null ? null : Number(qPatientLongitude);
      const hasPatientCoordinates =
        Number.isFinite(patientLatitude) && Number.isFinite(patientLongitude);
      const isBlockedByTravel = (slotStartMins: number): boolean => {
        if (!hasPatientCoordinates) return false;
        return !!findTravelDistanceConflict(
          {
            startTime: fmt(slotStartMins),
            visitType: visitTypeKey,
            patientLatitude,
            patientLongitude,
          },
          bookedAppointments,
          bufSettings.travelRadiusKm,
        );
      };

      // Returns true if [slotStartMins, slotEndMins] overlaps any booking's
      // effective window OR violates minGapMinutes.
      const isBookedByAppt = (slotStartMins: number, slotEndMins: number, win?: ScheduleTemplateWindow): boolean => {
        const requested = requestedWindow(slotStartMins, slotEndMins, win);
        for (const booked of bookedAppointments) {
          const bStart = toMins(booked.startTime);
          const bEnd = toMins(booked.endTime);
          const bookedTmpl = templateBuffersFor(bStart, bEnd);
          const existing = effectiveWindow(
            date,
            booked.startTime,
            booked.endTime,
            booked.visitType,
            bufSettings,
            booked.serviceBufferBefore,
            booked.serviceBufferAfter,
            bookedTmpl.before,
            bookedTmpl.after,
          );
          if (
            (requested.effectiveStart < existing.effectiveEnd && requested.effectiveEnd > existing.effectiveStart) ||
            violatesMinGap(slotStartMins, slotEndMins, bStart, bEnd, minGapMinutes)
          ) {
            return true;
          }
        }
        return false;
      };

      // A hold reserves the same effective window as the appointment it
      // represents. In particular, a home hold must also protect its travel
      // buffer from an adjacent clinic/online booking.
      const isHeldByHold = (slotStartMins: number, slotEndMins: number, win?: ScheduleTemplateWindow): boolean => {
        const requested = requestedWindow(slotStartMins, slotEndMins, win);
        for (const hold of (holdsRes as any).rows) {
          const hStart = toMins(hold.start_time);
          const hEnd = toMins(hold.end_time);
          const holdTmpl = templateBuffersFor(hStart, hEnd);
          const held = effectiveWindow(
            date,
            hold.start_time,
            hold.end_time,
            hold.visit_type === "home" || hold.visit_type === "online"
              ? hold.visit_type
              : "clinic",
            bufSettings,
            Number(hold.svc_buf_before ?? 0),
            Number(hold.svc_buf_after ?? 0),
            holdTmpl.before,
            holdTmpl.after,
          );
          if (
            (requested.effectiveStart < held.effectiveEnd && requested.effectiveEnd > held.effectiveStart) ||
            violatesMinGap(slotStartMins, slotEndMins, hStart, hEnd, minGapMinutes)
          ) {
            return true;
          }
        }
        return false;
      };

      // Returns true if [slotStartMins, slotEndMins] overlaps any manual provider block.
      // Uses localToUTC to convert slot wall-clock times to UTC for correct block comparison —
      // blocks are stored as TIMESTAMPTZ (UTC), so we must compare apples to apples.
      const isBlockedByBlock = (slotStartMins: number, slotEndMins: number, win?: ScheduleTemplateWindow): boolean => {
        const requested = requestedWindow(slotStartMins, slotEndMins, win);
        const slotStartMs = localToUTC(date, fmt(Math.max(0, requested.effectiveStart)), providerTz).getTime();
        const slotEndMs   = localToUTC(date, fmt(Math.min(24 * 60 - 1, requested.effectiveEnd)), providerTz).getTime();
        if (!Number.isFinite(slotStartMs) || !Number.isFinite(slotEndMs)) return false;
        for (const block of (provBlocksRes as any).rows) {
          const bStart = new Date(block.start_datetime).getTime();
          const bEnd   = new Date(block.end_datetime).getTime();
          if (slotStartMs < bEnd && slotEndMs > bStart) return true;
        }
        return false;
      };

      // Preferred published slots for this modality: if modality-specific templates exist,
      // prefer modality-specific slots over general (null) slots so modality overrides apply cleanly.
      const allMatchingModalitySlots = slots.filter(s => {
        const modality = (s as any).modality;
        return modality != null && normalizeVisitType(modality) === visitTypeKey;
      });
      const relevantSlots = hasModalityTemplates && allMatchingModalitySlots.length > 0
        ? allMatchingModalitySlots
        : slots.filter(s => {
            const modality = (s as any).modality;
            return modality == null || normalizeVisitType(modality) === visitTypeKey;
          });

      const requestedServiceDur = resolvedPackage?.ok
        ? resolvedPackage.resolved.durationMinutes
        : service?.timeSlotLength
          ? Number(service.timeSlotLength)
          : service?.duration
            ? Number(service.duration)
            : null;
      const publishedMatchesServiceDur =
        requestedServiceDur == null ||
        relevantSlots.some(s => (toMins(s.endTime) - toMins(s.startTime)) === requestedServiceDur);

      const usePublishedSlots =
        slots.length > 0 &&
        !(hasModalityTemplates && allMatchingModalitySlots.length === 0 && scheduleWindows.length > 0) &&
        (relevantSlots.length > 0 && (publishedMatchesServiceDur || scheduleWindows.length === 0));

      if (usePublishedSlots) {
        const noticeMs = minNotice * 60 * 1000;
        const svcStartMins = svcWindow?.start ? toMins(svcWindow.start) : null;
        const svcEndMins   = svcWindow?.end   ? toMins(svcWindow.end)   : null;
        const slotsToEvaluate = requestedServiceDur && relevantSlots.some(s => (toMins(s.endTime) - toMins(s.startTime)) === requestedServiceDur)
          ? relevantSlots.filter(s => (toMins(s.endTime) - toMins(s.startTime)) === requestedServiceDur)
          : relevantSlots;
        const result = slotsToEvaluate
          .filter(s => {
            // Convert provider wall-clock slot time → UTC for accurate past-slot check
            const slotUtcMs = localToUTC(s.date, s.startTime, providerTz).getTime();
            if (!Number.isFinite(slotUtcMs) || slotUtcMs <= Date.now() + noticeMs) return false;
            if (svcStartMins !== null && toMins(s.startTime) < svcStartMins) return false;
            if (svcEndMins   !== null && toMins(s.endTime)   > svcEndMins)   return false;
            const effective = requestedWindow(toMins(s.startTime), toMins(s.endTime));
            if (svcStartMins !== null && effective.effectiveStart < svcStartMins) return false;
            if (svcEndMins !== null && effective.effectiveEnd > svcEndMins) return false;
            if (
              scheduleWindows.length > 0 &&
              !scheduleWindows.some(window =>
                effective.effectiveStart >= toMins(window.start) &&
                effective.effectiveEnd <= toMins(window.end),
              )
            ) return false;
            if (isBlockedByTravel(toMins(s.startTime))) return false;
            return true;
          })
          .map(s => {
            const startMinsVal = toMins(s.startTime);
            const endMinsVal   = toMins(s.endTime);
            const optimal = (startMinsVal >= 540 && startMinsVal < 660) || (startMinsVal >= 840 && startMinsVal < 960);
            const tmpl = templateBuffersFor(startMinsVal, endMinsVal);
            const bufferMinutes = Math.max(provBufAfter, tmpl.after, svcBufAfter);
            // Trust appointment status as the authoritative "booked" signal.
            // is_booked flag on time_slots can be stale if a cancel's slot-release
            // failed silently — using only isBookedByAppt() auto-heals those cases
            // without requiring a DB repair job.
            const isBookedFinal = isBookedByAppt(startMinsVal, endMinsVal);
            const holdKey = `${s.startTime}|${s.endTime}`;
            const status: "BOOKED" | "HELD" | "AVAILABLE" =
              isBookedFinal ? "BOOKED"
              : (holdMap.has(holdKey) || isHeldByHold(startMinsVal, endMinsVal)) ? "HELD"
              : "AVAILABLE";
            // Add authoritative UTC instant so the frontend can compute urgency
            // and past-slot checks without relying on browser-local time parsing.
            const slotUtcForMap = localToUTC(s.date, s.startTime, providerTz).getTime();
            return {
              id: s.id,
              date: s.date,
              startTime: s.startTime,
              endTime: s.endTime,
              startAtUtc: Number.isFinite(slotUtcForMap) ? new Date(slotUtcForMap).toISOString() : undefined,
              isBooked: isBookedFinal,
              isBlocked: s.isBlocked || isBlockedByBlock(startMinsVal, endMinsVal),
              status,
              optimal,
              bufferMinutes,
              groupCapacity: null,
            };
          });
        // Only return slots that are truly available for booking.
        // BOOKED/HELD slots and provider-blocked times must never appear
        // in the patient-facing picker.
        return res.json(result.filter(s => s.status === "AVAILABLE" && !s.isBlocked));
      }

      // ── Fallback / Service-Duration Synthesis from schedule windows ─────────
      // Runs when no time_slots exist yet, when a modality override has no
      // rows yet, or when a service requires a different slot length than the base grid.
      let windowsToProcess: ScheduleTemplateWindow[] = [];
      if (scheduleWindows.length > 0) {
        windowsToProcess = scheduleWindows;
      } else {
        const officeHours = await storage.getProviderOfficeHours(provider.userId);
        if (!officeHours?.weeklySchedule) return res.json([]);

        let weekly: Record<string, { start: string; end: string; enabled: boolean; windows?: { start: string; end: string }[] }> = {};
        try {
          weekly = JSON.parse(officeHours.weeklySchedule);
        } catch { return res.json([]); }

        const dayKey = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][templateDow];
        const day = weekly[dayKey];
        if (!day?.enabled || !day.start || !day.end) return res.json([]);

        const dayWindows = day.windows;
        const baseWindows =
          Array.isArray(dayWindows) && dayWindows.length > 0
            ? dayWindows
            : [{ start: day.start, end: day.end }];
        windowsToProcess = baseWindows.map(w => ({
          start: w.start,
          end: w.end,
          slotDurationMins: 30,
          bufferBeforeMins: 0,
          bufferAfterMins: 0,
        }));
      }

      // Any manually blocked time_slots rows must still block synthesized service-duration slots.
      const blockedSlotRanges = relevantSlots
        .filter(s => (s as any).isBlocked)
        .map(s => ({ start: toMins(s.startTime), end: toMins(s.endTime) }));
      const overlapsBlockedTimeSlot = (slotStartMins: number, slotEndMins: number) =>
        blockedSlotRanges.some(b => slotStartMins < b.end && slotEndMins > b.start);

      // ── Practitioner schedule intersection ──────────────────────────────────
      // When a practitionerId is provided and they have an active schedule,
      // restrict windows to the intersection of provider AND practitioner hours.
      // This ensures patients only see slots when BOTH are available.
      if (qPractitionerId) {
        try {
          const practSched = await storage.getPractitionerSchedule(qPractitionerId);
          if (practSched?.weeklySchedule) {
            const practWeekly = practSched.weeklySchedule as Record<string, any>;
             const practDayKey = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][templateDow];
             const practDay = practWeekly[practDayKey];
            if (!practDay?.enabled) {
              // Practitioner not working this day.
              return res.json([]);
            }
            const practWindows: { start: string; end: string }[] =
              Array.isArray(practDay.windows) && practDay.windows.length > 0
                ? practDay.windows
                : [{ start: practDay.start, end: practDay.end }];
            // Compute all intersecting sub-windows while preserving window template buffers.
            const intersected: ScheduleTemplateWindow[] = [];
            for (const pWin of practWindows) {
              for (const provWin of windowsToProcess) {
                const s = Math.max(toMins(pWin.start), toMins(provWin.start));
                const e = Math.min(toMins(pWin.end), toMins(provWin.end));
                if (s < e) {
                  intersected.push({
                    start: fmt(s),
                    end: fmt(e),
                    slotDurationMins: provWin.slotDurationMins,
                    bufferBeforeMins: provWin.bufferBeforeMins,
                    bufferAfterMins: provWin.bufferAfterMins,
                  });
                }
              }
            }
            if (intersected.length === 0) return res.json([]);
            windowsToProcess = intersected;
          }
        } catch (practErr) {
          console.warn("[available-slots] practitioner schedule lookup failed:", practErr);
          // Non-fatal: fall through and use provider-only windows.
        }
      }

      const noticeMs = minNotice * 60 * 1000;

      // Part 3 — Build sorted booked-window list for buffer squeezer.
      // The squeezer uses this to snap the walking pointer past booked blocks
      // instead of leaving un-bookable gaps between appointments.
      const sortedBooked = bookedAppointments
        .map(booked => {
          const bStart = toMins(booked.startTime);
          const bEnd = toMins(booked.endTime);
          const bTmpl = templateBuffersFor(bStart, bEnd);
          const window = effectiveWindow(
            date,
            booked.startTime,
            booked.endTime,
            booked.visitType,
            bufSettings,
            booked.serviceBufferBefore,
            booked.serviceBufferAfter,
            bTmpl.before,
            bTmpl.after,
          );
          return {
            rawStartMins: bStart,
            rawEndMins: bEnd,
            startMins: window.effectiveStart,
            endMins: window.effectiveEnd,
          };
        })
        .sort((a, b) => a.startMins - b.startMins);

      const synthetic: Array<{
        id: string; date: string; startTime: string; endTime: string;
        isBooked: boolean; isBlocked: boolean; isOptimal: boolean; bufferMinutes: number;
        status: "AVAILABLE" | "HELD" | "BOOKED";
        startAtUtc?: string;
      }> = [];

      for (const win of windowsToProcess) {
        // Slot interval: bundled package duration > service.timeSlotLength > service.duration > window.slotDurationMins > 30
        const SLOT_MIN = resolvedPackage?.ok
          ? resolvedPackage.resolved.durationMinutes
          : service?.timeSlotLength
            ? Number(service.timeSlotLength)
            : service?.duration
              ? Number(service.duration)
              : Number(win.slotDurationMins || 30);

        const winBufBefore = Math.max(provBufBefore, win.bufferBeforeMins, svcBufBefore);
        const winBufAfter  = Math.max(provBufAfter,  win.bufferAfterMins,  svcBufAfter);
        // Buffer-aware step: duration plus the effective after-buffer. The
        // before-buffer is enforced by isBookedByAppt() against the preceding
        // appointment; including it again in the cadence would skip valid
        // home-visit starts (e.g. 09:45 after a 09:00–09:30 visit + 15 min travel).
        const SLOT_STEP = SLOT_MIN + winBufAfter;
        const bufferMinutes = winBufAfter;

        // True intersection of each provider window with the service window.
        const provStartMins = toMins(win.start);
        const provEndMins = toMins(win.end);
        const startMins = svcWindow?.start
          ? Math.max(provStartMins, toMins(svcWindow.start))
          : provStartMins;
        const endMins = svcWindow?.end
          ? Math.min(provEndMins, toMins(svcWindow.end))
          : provEndMins;
        if (startMins >= endMins) continue; // no overlap in this window — skip

        // Start cleanly at the earliest minute where the before-buffer fits inside the provider window.
        let t = Math.max(startMins, provStartMins + winBufBefore);
        while (t + SLOT_MIN <= endMins) {
          // The whole effective window must fit inside the provider window.
          if (t - winBufBefore < provStartMins || t + SLOT_MIN + winBufAfter > provEndMins) {
            t += SLOT_STEP;
            continue;
          }
          const startTime = fmt(t);
          // Convert provider wall-clock time → UTC for accurate past-slot filter
          const slotUtcMs = localToUTC(date, startTime, providerTz).getTime();

          // Part 3 — Buffer Squeezer: if the slot's own range is conflict-free,
          // check whether SLOT_STEP would land inside a booked window. If so,
          // skip the walking pointer past the booked block (bookedEnd + winBufBefore)
          // instead of silently leaving an un-bookable gap.
          const nextT = t + SLOT_STEP;
          if (nextT < endMins) {
            const bookedBlock = sortedBooked.find(
              b =>
                b.startMins < nextT + SLOT_MIN + winBufAfter &&
                Math.max(b.endMins + winBufBefore, b.rawEndMins + minGapMinutes) > nextT,
            );
            if (bookedBlock) {
              // Snap past the booked block so the next iteration starts cleanly.
              const snapTo = Math.max(
                bookedBlock.endMins + winBufBefore,
                bookedBlock.rawEndMins + minGapMinutes,
              );
              if (
                Number.isFinite(slotUtcMs) &&
                slotUtcMs > Date.now() + noticeMs &&
                !isBookedByAppt(t, t + SLOT_MIN, win) &&
                !overlapsBlockedTimeSlot(t, t + SLOT_MIN)
              ) {
                const optimal = (t >= 540 && t < 660) || (t >= 840 && t < 960);
                const holdKey = `${startTime}|${fmt(t + SLOT_MIN)}`;
                if (isBlockedByTravel(t)) {
                  t += SLOT_STEP;
                  continue;
                }
                const status: "AVAILABLE" | "HELD" | "BOOKED" =
                  (holdMap.has(holdKey) || isHeldByHold(t, t + SLOT_MIN, win)) ? "HELD" : "AVAILABLE";
                synthetic.push({
                  id: `virtual-${date}-${startTime}`,
                  date,
                  startTime,
                  endTime: fmt(t + SLOT_MIN),
                  startAtUtc: new Date(slotUtcMs).toISOString(),
                  isBooked: false,
                  isBlocked: isBlockedByBlock(t, t + SLOT_MIN, win),
                  isOptimal: optimal,
                  bufferMinutes,
                  status,
                });
              }
              t = snapTo > t ? snapTo : t + SLOT_STEP;
              continue;
            }
          }

          if (!Number.isFinite(slotUtcMs) || slotUtcMs <= Date.now() + noticeMs) { t += SLOT_STEP; continue; }
          if (overlapsBlockedTimeSlot(t, t + SLOT_MIN)) { t += SLOT_STEP; continue; }
          const optimal = (t >= 540 && t < 660) || (t >= 840 && t < 960);
          const holdKey = `${startTime}|${fmt(t + SLOT_MIN)}`;
          const isBooked = isBookedByAppt(t, t + SLOT_MIN, win);
          if (isBlockedByTravel(t)) {
            t += SLOT_STEP;
            continue;
          }
          const status: "AVAILABLE" | "HELD" | "BOOKED" =
             isBooked ? "BOOKED"
               : (holdMap.has(holdKey) || isHeldByHold(t, t + SLOT_MIN, win)) ? "HELD"
               : "AVAILABLE";
          synthetic.push({
            id: `virtual-${date}-${startTime}`,
            date,
            startTime,
            endTime: fmt(t + SLOT_MIN),
            startAtUtc: new Date(slotUtcMs).toISOString(),
            isBooked,
            isBlocked: isBlockedByBlock(t, t + SLOT_MIN, win),
            isOptimal: optimal,
            bufferMinutes,
            status,
          });
          t += SLOT_STEP;
        }
      }
      // Filter out BOOKED/HELD and provider-blocked synthetic slots.
      res.json(synthetic.filter(s => s.status === "AVAILABLE" && !s.isBlocked));
    } catch (error) {
      console.error("Available slots error:", error);
      res.status(500).json({ message: "Failed to get available slots" });
    }
  });

  // ============ SAVED PROVIDERS (favourites) ============

}
