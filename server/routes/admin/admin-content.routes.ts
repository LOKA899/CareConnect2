/**
 * Admin Content routes — extracted from server/routes.ts
 *
 * Covers: browse/services (public), sub-services, categories, catalog-services,
 * service-requests, FAQs, announcements, support-tickets.
 */

import type { Express, Request, Response } from "express";
import { formatLocal } from "../../services/currency";
import { storage } from "../../storage";
import { pool } from "../../db";
import { z } from "zod";
import {
  insertSubServiceSchema,
  insertCategorySchema,
  insertCatalogServiceSchema,
  insertServicePractitionerSchema,
  insertFaqSchema,
  insertAnnouncementSchema,
  ticketStatusEnum,
  ticketPriorityEnum,
} from "@shared/schema";
import {
  authenticateToken,
  requireAdmin,
  AuthRequest,
} from "../../middleware/auth";
import { requirePermission, PERMISSIONS } from "../../middleware/rbac";
import {
  canAccessCountry,
  listingCountryFilter,
} from "../../middleware/country";
import { categoriesCache, publicServicesCache, subServicesCache } from "../../lib/cache";
import { sendAppointmentEmail } from "../shared/helpers";
import { notify } from "../../services/notification-dispatcher";
import { CURRENCY_CONFIGS } from "@shared/currency";
import { nativeCurrencyForCountry } from "../../lib/service-currency-guard";

export function registerAdminContentRoutes(app: Express): void {

  // ── Review moderation ─────────────────────────────────────────────────────
  // Public/provider review endpoints intentionally filter to approved rows.
  // Admins can inspect the complete queue and make the publication decision.
  app.get("/api/admin/reviews", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : "pending";
      const allowed = new Set(["pending", "approved", "rejected", "all"]);
      if (!allowed.has(status)) return res.status(400).json({ message: "Invalid review status" });
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      const conditions: string[] = [];
      if (status !== "all") {
        params.push(status);
        conditions.push(`r.status = $${params.length}`);
      }
      if (countryFilter) {
        params.push(countryFilter);
        conditions.push(`p.country_code::text = $${params.length}`);
      }
      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const result = await pool.query(
        `SELECT r.id, r.appointment_id, r.provider_id, r.patient_id, r.rating,
                r.comment, r.status, r.provider_reply, r.provider_reply_at, r.created_at,
                a.date AS appointment_date, a.start_time,
                pu.first_name AS patient_first_name, pu.last_name AS patient_last_name,
                pu.email AS patient_email,
                vu.first_name AS provider_first_name, vu.last_name AS provider_last_name,
                p.clinic_name
           FROM reviews r
           JOIN appointments a ON a.id = r.appointment_id
           JOIN providers p ON p.id = r.provider_id
           JOIN users pu ON pu.id = r.patient_id
           JOIN users vu ON vu.id = p.user_id
           ${where}
          ORDER BY r.created_at DESC`,
        params,
      );
      return res.json(result.rows);
    } catch (error) {
      console.error("[GET /api/admin/reviews]", error);
      return res.status(500).json({ message: "Failed to load review queue" });
    }
  });

  app.patch("/api/admin/reviews/:id/status", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const status = req.body?.status;
      if (!["approved", "rejected"].includes(status)) {
        return res.status(400).json({ message: "Status must be approved or rejected" });
      }
      const existing = await pool.query(
        `SELECT r.id, r.provider_id, p.country_code::text AS country_code
           FROM reviews r JOIN providers p ON p.id = r.provider_id
          WHERE r.id = $1`,
        [req.params.id],
      );
      const row = existing.rows[0];
      if (!row) return res.status(404).json({ message: "Review not found" });
      if (!canAccessCountry(req.user!, row.country_code)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const updated = await pool.query(
        `UPDATE reviews SET status = $1 WHERE id = $2 RETURNING *`,
        [status, req.params.id],
      );
      // Rating is derived only from approved reviews, so rejection immediately
      // removes a previously approved row from the aggregate as well.
      await storage.recomputeProviderRating(row.provider_id);
      return res.json(updated.rows[0]);
    } catch (error) {
      console.error("[PATCH /api/admin/reviews/:id/status]", error);
      return res.status(500).json({ message: "Failed to update review status" });
    }
  });

  // ── Admin sub-services CRUD ───────────────────────────────────────────────
  // NOTE: Public routes (GET /api/sub-services, POST, PATCH, DELETE, /restore,
  //        GET /api/browse/services, GET /api/categories, GET /api/catalog-services)
  //        are owned by catalog.routes.ts which registers first. Only /api/admin/*
  //        routes live here.
  app.get("/api/admin/sub-services", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const { rows } = await pool.query(`
        SELECT
          id, category, catalog_service_id AS "catalogServiceId",
          name, description,
          platform_fee AS "platformFee", base_price AS "basePrice",
          currency,
          duration_minutes AS "durationMinutes",
          buffer_before AS "bufferBefore", buffer_after AS "bufferAfter",
           pricing_type AS "pricingType",
          is_active AS "isActive", deleted_at AS "deletedAt", created_at AS "createdAt",
          status, sub_group AS "subGroup",
          provider_category_name AS "providerCategoryName",
          name_en AS "nameEn", name_hu AS "nameHu", name_fa AS "nameFa",
          description_en AS "descriptionEn", description_hu AS "descriptionHu", description_fa AS "descriptionFa",
          min_price AS "minPrice", max_price AS "maxPrice",
          suggested_min_price AS "suggestedMinPrice", suggested_max_price AS "suggestedMaxPrice",
          requirements
        FROM sub_services
        ORDER BY category, name
      `);
      res.json(rows);
    } catch (err: any) {
      console.error("[admin/sub-services GET]", err);
      res.status(500).json({ message: "Failed to fetch sub-services" });
    }
  });

  app.post("/api/admin/sub-services", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const b = req.body;
      if (!b.name?.trim()) return res.status(400).json({ message: "name is required" });
      if (!b.category)     return res.status(400).json({ message: "category is required" });

      // Prevent duplicate catalogue entries: same name + same category
      const dupCheck = await pool.query(
        `SELECT id FROM sub_services WHERE LOWER(name) = LOWER($1) AND category::text = $2::text AND deleted_at IS NULL LIMIT 1`,
        [b.name.trim(), b.category]
      );
      if (dupCheck.rows[0]) {
        return res.status(409).json({ message: "A service with this name already exists in this category." });
      }

      const { rows } = await pool.query(`
        INSERT INTO sub_services (
          name, category, catalog_service_id, description,
          platform_fee, base_price, currency, duration_minutes,
           buffer_before, buffer_after, pricing_type,
          is_active, status, provider_category_name, sub_group,
          name_en, name_hu, name_fa,
          description_en, description_hu, description_fa,
          min_price, max_price, suggested_min_price, suggested_max_price,
          requirements, created_at
        ) VALUES (
          $1,  $2,  $3,  $4,
          $5,  $6,  $7,  $8,
           $9,  $10, $11,
           $12, $13, $14, $15,
           $16, $17, $18,
           $19, $20, $21,
           $22, $23, $24, $25,
           $26, NOW()
        )
        RETURNING
          id, category, catalog_service_id AS "catalogServiceId",
          name, description,
          platform_fee AS "platformFee", base_price AS "basePrice",
          currency,
          duration_minutes AS "durationMinutes",
          buffer_before AS "bufferBefore", buffer_after AS "bufferAfter",
           pricing_type AS "pricingType",
          is_active AS "isActive", deleted_at AS "deletedAt", created_at AS "createdAt",
          status, sub_group AS "subGroup",
          provider_category_name AS "providerCategoryName",
          name_en AS "nameEn", name_hu AS "nameHu", name_fa AS "nameFa",
          description_en AS "descriptionEn", description_hu AS "descriptionHu", description_fa AS "descriptionFa",
          min_price AS "minPrice", max_price AS "maxPrice",
          suggested_min_price AS "suggestedMinPrice", suggested_max_price AS "suggestedMaxPrice",
          requirements
      `, [
        b.name?.trim(),
        b.category,
        b.catalogServiceId  || null,
        b.description       || null,
        b.platformFee       || "0.00",
        b.basePrice         || "0.00",
        String(b.currency || "USD").toUpperCase(),
        b.durationMinutes   ?? 30,
        b.bufferBefore      ?? 0,
         b.bufferAfter       ?? 0,
         b.pricingType       || "fixed",
        b.isActive          !== false,
        b.status            || "active",
        b.providerCategoryName || null,
        b.subGroup          || null,
        b.nameEn            || null,
        b.nameHu            || null,
        b.nameFa            || null,
        b.descriptionEn     || null,
        b.descriptionHu     || null,
        b.descriptionFa     || null,
        b.minPrice          ? String(b.minPrice)          : null,
        b.maxPrice          ? String(b.maxPrice)          : null,
        b.suggestedMinPrice ? String(b.suggestedMinPrice) : null,
        b.suggestedMaxPrice ? String(b.suggestedMaxPrice) : null,
        b.requirements      ? JSON.stringify(b.requirements) : null,
      ]);
      subServicesCache.clear();
      res.status(201).json(rows[0]);
    } catch (err: any) {
      console.error("[admin/sub-services POST]", err);
      const msg = err?.code === "23505"
        ? "A sub-service with this name already exists in that category"
        : err?.message || "Failed to create sub-service";
      res.status(400).json({ message: msg });
    }
  });

  app.patch("/api/admin/sub-services/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const b   = req.body;
      const id  = req.params.id;
      const colMap: Record<string, any> = {
        name:                 b.name?.trim(),
        category:             b.category,
        catalog_service_id:   b.catalogServiceId,
        description:          b.description,
        platform_fee:         b.platformFee,
        base_price:           b.basePrice,
        currency:             b.currency ? String(b.currency).toUpperCase() : undefined,
        duration_minutes:     b.durationMinutes,
        buffer_before:        b.bufferBefore,
        buffer_after:         b.bufferAfter,
        pricing_type:         b.pricingType,
        is_active:            b.isActive,
        status:               b.status,
        provider_category_name: b.providerCategoryName,
        sub_group:            b.subGroup,
        name_en:              b.nameEn,
        name_hu:              b.nameHu,
        name_fa:              b.nameFa,
        description_en:       b.descriptionEn,
        description_hu:       b.descriptionHu,
        description_fa:       b.descriptionFa,
        min_price:            b.minPrice    ? String(b.minPrice)    : undefined,
        max_price:            b.maxPrice    ? String(b.maxPrice)    : undefined,
        suggested_min_price:  b.suggestedMinPrice ? String(b.suggestedMinPrice) : undefined,
        suggested_max_price:  b.suggestedMaxPrice ? String(b.suggestedMaxPrice) : undefined,
        requirements:         b.requirements !== undefined ? JSON.stringify(b.requirements) : undefined,
      };

      const setClauses: string[] = [];
      const vals: any[]          = [];
      let   idx = 1;

      for (const [col, val] of Object.entries(colMap)) {
        if (val === undefined) continue;
        setClauses.push(`${col} = $${idx++}`);
        vals.push(val === "" ? null : val);
      }

      if (setClauses.length === 0) return res.status(400).json({ message: "No fields to update" });
      vals.push(id);

      const { rows } = await pool.query(`
        UPDATE sub_services
        SET    ${setClauses.join(", ")}
        WHERE  id = $${idx}
        RETURNING
          id, category, catalog_service_id AS "catalogServiceId",
          name, description,
          platform_fee AS "platformFee", base_price AS "basePrice",
          currency,
          duration_minutes AS "durationMinutes",
          buffer_before AS "bufferBefore", buffer_after AS "bufferAfter",
           pricing_type AS "pricingType",
          is_active AS "isActive", deleted_at AS "deletedAt", created_at AS "createdAt",
          status, sub_group AS "subGroup",
          provider_category_name AS "providerCategoryName",
          name_en AS "nameEn", name_hu AS "nameHu", name_fa AS "nameFa",
          description_en AS "descriptionEn", description_hu AS "descriptionHu", description_fa AS "descriptionFa",
          min_price AS "minPrice", max_price AS "maxPrice",
          suggested_min_price AS "suggestedMinPrice", suggested_max_price AS "suggestedMaxPrice",
          requirements
      `, vals);

      if (!rows[0]) return res.status(404).json({ message: "Sub-service not found" });
      subServicesCache.clear();
      res.json(rows[0]);
    } catch (err: any) {
      console.error("[admin/sub-services PATCH]", err);
      res.status(500).json({ message: err?.message || "Failed to update sub-service" });
    }
  });

  app.delete("/api/admin/sub-services/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    const existing = await storage.getSubService(req.params.id);
    const force = req.query.force === "true";
    const result = await storage.deleteSubService(req.params.id, { force });
    subServicesCache.clear();
    if ("soft" in result && result.soft) {
      return res.json({ ok: true, archived: true, message: existing ? `"${existing.name}" archived (in use). Existing data preserved.` : "Archived." });
    }
    res.status(204).end();
  });

  // ── Categories (admin CRUD only — public GET /api/categories is in catalog.routes.ts) ──
  app.get("/api/admin/categories", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    res.json(await storage.getAllCategories(true));
  });

  const normalizeProviderTypeSlug = (raw: string): string =>
    raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

  const normalizeStringList = (raw: unknown): string[] => {
    const items = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(/[\n,]/)
        : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().replace(/\s+/g, " ");
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
    return out;
  };

  const ensureProviderTypeEnumValue = async (slug: string): Promise<void> => {
    if (!/^[a-z][a-z0-9_-]{0,62}$/.test(slug)) return;
    await pool.query(
      `DO $$ BEGIN ALTER TYPE provider_type ADD VALUE IF NOT EXISTS '${slug}'; EXCEPTION WHEN others THEN NULL; END $$`
    ).catch((err: any) => {
      console.warn(`[admin/categories] provider_type enum sync '${slug}':`, err?.message);
    });
  };

  app.post("/api/admin/categories", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const body = { ...req.body };
      const rawSlug = typeof body.slug === "string" && body.slug.trim()
        ? body.slug
        : (typeof body.name === "string" ? body.name : "");
      const slug = normalizeProviderTypeSlug(rawSlug);
      if (!slug || !/^[a-z][a-z0-9_-]{0,62}$/.test(slug)) {
        return res.status(400).json({ message: "Slug must start with a letter and contain only lowercase letters, numbers, underscores, or hyphens." });
      }
      body.slug = slug;
      if (body.specializations !== undefined) {
        body.specializations = normalizeStringList(body.specializations);
      }
      if (body.displayTitles !== undefined) {
        body.displayTitles = normalizeStringList(body.displayTitles);
      }
      const data = insertCategorySchema.parse(body);
      const existing = await storage.getCategoryBySlug(data.slug);
      if (existing) return res.status(409).json({ message: `A provider type / category with slug "${data.slug}" already exists.` });
      await ensureProviderTypeEnumValue(data.slug);
      const created = await storage.createCategory(data);
      categoriesCache.clear();
      res.json(created);
    } catch (error: any) {
      console.error("[admin/categories POST]", error);
      res.status(400).json({ message: error?.message || "Invalid category data" });
    }
  });

  app.patch("/api/admin/categories/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const updates: Record<string, any> = { ...(req.body && typeof req.body === "object" ? req.body : {}) };
      if (typeof updates.slug === "string" && updates.slug.trim()) {
        const slug = normalizeProviderTypeSlug(updates.slug);
        if (!slug || !/^[a-z][a-z0-9_-]{0,62}$/.test(slug)) {
          return res.status(400).json({ message: "Slug must start with a letter and contain only lowercase letters, numbers, underscores, or hyphens." });
        }
        updates.slug = slug;
        await ensureProviderTypeEnumValue(slug);
      }
      if (updates.specializations !== undefined) {
        updates.specializations = normalizeStringList(updates.specializations);
      }
      if (updates.displayTitles !== undefined) {
        updates.displayTitles = normalizeStringList(updates.displayTitles);
      }
      const parsedUpdates = insertCategorySchema.partial().strip().safeParse(updates);
      if (!parsedUpdates.success) {
        return res.status(400).json({ message: parsedUpdates.error.errors[0]?.message || "Invalid category update data" });
      }
      const updated = await storage.updateCategory(req.params.id, parsedUpdates.data);
      if (!updated) return res.status(404).json({ message: "Category not found" });
      categoriesCache.clear();
      res.json(updated);
    } catch (error: any) {
      console.error("[admin/categories PATCH]", error);
      res.status(400).json({ message: error?.message || "Failed to update category" });
    }
  });

  app.delete("/api/admin/categories/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const cat = await storage.getCategory(req.params.id);
      if (!cat) return res.status(404).json({ message: "Category not found" });
      const force = req.query.force === "true";
      const result = await storage.deleteCategory(req.params.id, { force });
      categoriesCache.clear();
      if ("soft" in result && result.soft) {
        return res.json({ ok: true, archived: true, message: `"${cat.name}" archived. Existing sub-services and bookings preserved.` });
      }
      res.status(204).end();
    } catch (error: any) {
      console.error("[admin/categories DELETE]", error);
      res.status(500).json({ message: error?.message || "Failed to delete category" });
    }
  });

  app.post("/api/admin/categories/:id/restore", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const c = await storage.restoreCategory(req.params.id);
      if (!c) return res.status(404).json({ message: "Not found" });
      categoriesCache.clear();
      res.json(c);
    } catch (error: any) {
      console.error("[admin/categories restore POST]", error);
      res.status(500).json({ message: error?.message || "Failed to restore category" });
    }
  });

  // ── Catalog Services (admin CRUD only — public GET /api/catalog-services is in catalog.routes.ts) ──
  app.get("/api/admin/catalog-services", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    const all = await storage.getAllCatalogServices(true);
    res.json(all);
  });

  app.post("/api/admin/catalog-services", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const data = insertCatalogServiceSchema.parse(req.body);
      const cs = await storage.createCatalogService(data);
      publicServicesCache.clear();
      res.status(201).json(cs);
    } catch (e: any) {
      res.status(400).json({ message: e?.errors?.[0]?.message || e?.message || "Invalid data" });
    }
  });

  app.patch("/api/admin/catalog-services/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    const parsed = insertCatalogServiceSchema.partial().strip().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid catalog service update payload" });
    }
    const cs = await storage.updateCatalogService(req.params.id, parsed.data);
    if (!cs) return res.status(404).json({ message: "Not found" });
    publicServicesCache.clear();
    res.json(cs);
  });

  app.delete("/api/admin/catalog-services/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    await storage.deleteCatalogService(req.params.id);
    publicServicesCache.clear();
    res.json({ ok: true });
  });

  // ── Admin: add practitioner to service ───────────────────────────────────
  app.post("/api/admin/services/:serviceId/practitioners", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = insertServicePractitionerSchema.strip().safeParse({
        ...(req.body && typeof req.body === "object" ? req.body : {}),
        serviceId: req.params.serviceId,
      });
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid practitioner assignment payload" });
      }
      const sp = await storage.addPractitionerToService(parsed.data);
      res.status(201).json(sp);
    } catch (error) {
      res.status(400).json({ message: "Failed to add practitioner to service" });
    }
  });

  // ── Service requests ──────────────────────────────────────────────────────
  app.get("/api/admin/service-requests", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const params: any[] = [];
      let where = "WHERE 1=1";
      if (countryFilter) { params.push(countryFilter); where += ` AND sr.country_code = $${params.length}`; }
      const result = await pool.query(
        `SELECT sr.*,
                p.id AS provider_db_id,
                p.account_type, p.clinic_name,
                p.provider_type, p.provider_category, p.provider_subcategory,
                COALESCE(p.clinic_name, '') AS business_name,
                u.first_name AS user_first_name, u.last_name AS user_last_name, u.email AS user_email
         FROM service_requests sr
         JOIN providers p ON p.id = sr.provider_id
         JOIN users u ON u.id = p.user_id
         ${where}
         ORDER BY CASE WHEN sr.status = 'pending_review' THEN 0 ELSE 1 END, sr.created_at DESC`,
        params
      );
      const rows = result.rows.map((r: any) => ({
        id: r.id,
        status: r.status,
        category: r.category,
        serviceName: r.service_name,
        subServiceName: r.sub_service_name,
        description: r.description,
        suggestedPrice: r.suggested_price,
        currency: r.currency ?? "USD",
        durationMinutes: r.duration_minutes,
        locationMode: r.location_mode,
        adminNotes: r.admin_notes,
        rejectionReason: r.rejection_reason,
        countryCode: r.country_code,
        createdAt: r.created_at,
        reviewedAt: r.reviewed_at,
        provider: {
          id: r.provider_db_id,
          accountType: r.account_type,
          clinicName: r.clinic_name,
          businessName: r.business_name,
          providerType: r.provider_type,
          providerCategory: r.provider_category,
          providerSubcategory: r.provider_subcategory,
          user: {
            name: `${r.user_first_name || ""} ${r.user_last_name || ""}`.trim() || r.user_email,
            email: r.user_email,
          },
        },
      }));
      res.json(rows);
    } catch (err) {
      console.error("[GET /api/admin/service-requests]", err);
      res.status(500).json({ message: "Failed to load service requests" });
    }
  });

  app.patch("/api/admin/service-requests/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const colMap: Record<string, string> = {
        category: "category",
        serviceName: "service_name",
        subServiceName: "sub_service_name",
        suggestedPrice: "suggested_price",
        currency: "currency",
        description: "description",
        adminNotes: "admin_notes",
        locationMode: "location_mode",
      };
      const updates: Record<string, any> = {};
      for (const [k, col] of Object.entries(colMap)) {
        if (req.body[k] !== undefined) {
          if (k === "currency") {
            const code = String(req.body[k] ?? "").trim().toUpperCase();
            if (!(code in CURRENCY_CONFIGS)) {
              return res.status(400).json({ message: `Unsupported currency: ${code}` });
            }
            updates[col] = code;
          } else {
            updates[col] = req.body[k];
          }
        }
      }
      if (Object.keys(updates).length === 0) return res.status(400).json({ message: "No fields to update" });
      const setClauses = Object.keys(updates).map((col, i) => `${col} = $${i + 2}`).join(", ");
      const vals = [req.params.id, ...Object.values(updates)];
      await pool.query(`UPDATE service_requests SET ${setClauses}, updated_at = NOW() WHERE id = $1`, vals);
      const r = await pool.query(`SELECT * FROM service_requests WHERE id = $1`, [req.params.id]);
      if (!r.rows[0]) return res.status(404).json({ message: "Request not found" });
      res.json(r.rows[0]);
    } catch (err) {
      console.error("[PATCH /api/admin/service-requests]", err);
      res.status(500).json({ message: "Failed to update request" });
    }
  });

  app.post("/api/admin/service-requests/:id/approve", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const rq = await pool.query(
        `SELECT sr.*, p.id AS pid, p.provider_type, p.country_code AS pcountry,
                u.id AS uid, u.email AS uemail, u.first_name AS ufirst
         FROM service_requests sr
         JOIN providers p ON p.id = sr.provider_id
         JOIN users u ON u.id = p.user_id
         WHERE sr.id = $1`,
        [req.params.id]
      );
      if (!rq.rows[0]) return res.status(404).json({ message: "Request not found" });
      const row = rq.rows[0];
      if (row.status !== "pending_review") return res.status(400).json({ message: "Request is not pending review" });

      const durationMins = Number(req.body?.duration) || row.duration_minutes || 30;
      const price = String(req.body?.finalPrice || row.suggested_price || "0.00");
      const rawCurrency = String(req.body?.currency || row.currency || "").trim().toUpperCase();
      const svcCurrency = rawCurrency in CURRENCY_CONFIGS
        ? rawCurrency
        : nativeCurrencyForCountry(row.pcountry);
      const bufBefore = Math.min(240, Math.max(0, Number(req.body?.bufferBefore ?? 0)));
      const bufAfter  = Math.min(240, Math.max(0, Number(req.body?.bufferAfter  ?? 0)));

      let subSvc = await pool.query(
        `SELECT id FROM sub_services WHERE LOWER(name) = LOWER($1) AND category::text = $2::text AND deleted_at IS NULL LIMIT 1`,
        [row.service_name, row.category]
      );
      let subServiceId: string;
      if (subSvc.rows[0]) {
        subServiceId = subSvc.rows[0].id;
      } else {
        const ns = await pool.query(
          `INSERT INTO sub_services (name, category, description, base_price, duration_minutes, is_active, created_at)
           VALUES ($1,$2,$3,$4,$5,true,NOW()) RETURNING id`,
          [row.service_name, row.category, row.description ?? null, price, durationMins]
        );
        if (!ns.rows[0]?.id) throw new Error("Failed to create sub-service record");
        subServiceId = ns.rows[0].id;
      }

      const svc = await pool.query(
        `INSERT INTO services
           (provider_id, sub_service_id, name, description, duration, price, currency, location_mode, buffer_before, buffer_after, is_active, country_code, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11,NOW(),NOW())
         RETURNING id`,
        [row.pid, subServiceId, row.service_name, row.description ?? null, durationMins, price, svcCurrency, row.location_mode ?? "both", bufBefore, bufAfter, row.pcountry ?? "HU"]
      );

      await pool.query(
        `UPDATE service_requests SET status='approved', currency=$3, reviewed_by=$1, reviewed_at=NOW(), updated_at=NOW() WHERE id=$2`,
        [req.user!.id, req.params.id, svcCurrency]
      );

      await storage.createNotification({
        userId: row.uid,
        type: "service_approved",
        subject: "Service request approved",
        body: `Your request for "${row.service_name}" has been approved and is now live on your profile.`,
      });
      await sendAppointmentEmail({
        to: row.uemail,
        subject: "",
        heading: "",
        intro: "",
        subjectKey: "provider.service_request.approved.subject",
        headingKey: "provider.service_request.approved.heading",
        introKey: "provider.service_request.approved.intro",
        variables: { serviceName: row.service_name },
        details: [
          { label: "Service", value: row.service_name },
          { label: "Duration", value: `${durationMins} min` },
          { label: "Price", value: formatLocal(Number(price || 0), "USD") },
        ],
        cta: "",
        ctaKey: "provider.service_request.approved.cta",
      });

      if (!svc.rows[0]?.id) throw new Error("Failed to create service record");
      res.json({ ok: true, serviceId: svc.rows[0].id, subServiceId });
    } catch (err) {
      console.error("[POST /api/admin/service-requests/:id/approve]", err);
      res.status(500).json({ message: "Failed to approve request" });
    }
  });

  app.post("/api/admin/service-requests/:id/reject", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const rq = await pool.query(
        `SELECT sr.*, u.id AS uid, u.email AS uemail, u.first_name AS ufirst
         FROM service_requests sr
         JOIN providers p ON p.id = sr.provider_id
         JOIN users u ON u.id = p.user_id
         WHERE sr.id = $1`,
        [req.params.id]
      );
      if (!rq.rows[0]) return res.status(404).json({ message: "Request not found" });
      const row = rq.rows[0];
      if (row.status !== "pending_review") return res.status(400).json({ message: "Request is not pending review" });
      const reason = String(req.body?.rejectionReason || req.body?.reason || "").slice(0, 2000);
      await pool.query(
        `UPDATE service_requests SET status='rejected', rejection_reason=$1, reviewed_by=$2, reviewed_at=NOW(), updated_at=NOW() WHERE id=$3`,
        [reason || null, req.user!.id, req.params.id]
      );
      await storage.createNotification({
        userId: row.uid,
        type: "service_rejected",
        subject: "Service request not approved",
        body: `Your request for "${row.service_name}" was not approved.${reason ? ` Reason: ${reason}` : ""}`,
      });
      await sendAppointmentEmail({
        to: row.uemail,
        subject: "",
        heading: "",
        intro: "",
        subjectKey: "provider.service_request.rejected.subject",
        headingKey: "provider.service_request.rejected.heading",
        introKey: "provider.service_request.rejected.intro",
        variables: { serviceName: row.service_name },
        details: reason ? [{ label: "Reason", value: reason }] : [],
        cta: "",
        ctaKey: "provider.service_request.rejected.cta",
      });
      res.json({ ok: true });
    } catch (err) {
      console.error("[POST /api/admin/service-requests/:id/reject]", err);
      res.status(500).json({ message: "Failed to reject request" });
    }
  });

  // ── FAQs ──────────────────────────────────────────────────────────────────
  app.get("/api/admin/faqs", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const faqs = await storage.getAllFaqs();
      res.json(faqs);
    } catch (error) {
      res.status(500).json({ message: "Failed to get FAQs" });
    }
  });

  app.post("/api/admin/faqs", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = insertFaqSchema.strip().safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid FAQ data" });
      }
      const faq = await storage.createFaq(parsed.data);
      res.status(201).json(faq);
    } catch (error) {
      res.status(500).json({ message: "Failed to create FAQ" });
    }
  });

  app.delete("/api/admin/faqs/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      await storage.deleteFaq(req.params.id);
      res.json({ message: "FAQ deleted successfully" });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete FAQ" });
    }
  });

  // ── Announcements ─────────────────────────────────────────────────────────
  app.get("/api/admin/announcements", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const announcements = await storage.getAllAnnouncements(countryFilter ? { countryCode: countryFilter } : undefined);
      res.json(announcements);
    } catch (error) {
      res.status(500).json({ message: "Failed to get announcements" });
    }
  });

  app.post("/api/admin/announcements", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = insertAnnouncementSchema.strip().safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid announcement data" });
      }
      if ((parsed.data as any).countryCode && !canAccessCountry(req.user!, (parsed.data as any).countryCode)) {
        return res.status(403).json({ message: "Cross-country access denied" });
      }
      const announcement = await storage.createAnnouncement(parsed.data);
      res.status(201).json(announcement);
    } catch (error) {
      res.status(500).json({ message: "Failed to create announcement" });
    }
  });

  app.delete("/api/admin/announcements/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      await storage.deleteAnnouncement(req.params.id);
      res.json({ message: "Announcement deleted successfully" });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete announcement" });
    }
  });

  // ── Support Tickets ───────────────────────────────────────────────────────
  app.get("/api/admin/support-tickets", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const tickets = await storage.getAllSupportTickets();
      const neededIds = [...new Set([
        ...tickets.map((t: any) => t.userId).filter(Boolean),
        ...tickets.map((t: any) => t.assignedTo).filter(Boolean),
      ])] as string[];
      const ticketUsers = await storage.getUsersByIds(neededIds);
      const userMap = new Map(ticketUsers.map((u: any) => [u.id, u]));
      const countryFilter = listingCountryFilter(req.user!, req.query as any);
      const statusFilter = req.query.status as string | undefined;
      const search = (req.query.search as string | undefined)?.trim().toLowerCase();
      const enriched = tickets
        .filter((t: any) => {
          if (countryFilter) {
            if (!t.userId) return false;
            const creator = userMap.get(t.userId);
            if (creator?.countryCode !== countryFilter) return false;
          }
          if (statusFilter && t.status !== statusFilter) return false;
          if (search) {
            const u = t.userId ? userMap.get(t.userId) : null;
            const haystack = `${t.subject ?? ""} ${u?.firstName ?? ""} ${u?.lastName ?? ""} ${u?.email ?? ""}`.toLowerCase();
            if (!haystack.includes(search)) return false;
          }
          return true;
        })
        .map((t: any) => {
          const u = t.userId ? userMap.get(t.userId) : null;
          const a = t.assignedTo ? userMap.get(t.assignedTo) : null;
          return {
            ...t,
            creator: u ? { id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, role: u.role } : null,
            assignee: a ? { id: a.id, firstName: a.firstName, lastName: a.lastName } : null,
          };
        });
      res.json(enriched);
    } catch (error) {
      res.status(500).json({ message: "Failed to get support tickets" });
    }
  });

  app.get("/api/admin/support-tickets/:id/messages", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const ticket = await storage.getSupportTicket(req.params.id);
      if (!ticket) return res.status(404).json({ message: "Ticket not found" });
      if (ticket.userId) {
        const ticketOwner = await storage.getUser(ticket.userId);
        if (ticketOwner && !canAccessCountry(req.user!, ticketOwner.countryCode as any)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
      }
      const messages = await storage.getTicketMessages(req.params.id);
      const senderIds = [...new Set(messages.map((m: any) => m.userId).filter(Boolean))] as string[];
      const senders = await storage.getUsersByIds(senderIds);
      const userMap = new Map(senders.map((u: any) => [u.id, u]));
      const enriched = messages.map((m: any) => {
        const u = userMap.get(m.userId);
        return {
          ...m,
          sender: u ? { id: u.id, firstName: u.firstName, lastName: u.lastName, role: u.role } : null,
        };
      });
      res.json(enriched);
    } catch (error) {
      res.status(500).json({ message: "Failed to get ticket messages" });
    }
  });

  app.patch("/api/admin/support-tickets/:id", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const existing = await storage.getSupportTicket(req.params.id);
      if (!existing) return res.status(404).json({ message: "Ticket not found" });
      if (existing.userId) {
        const ticketOwner = await storage.getUser(existing.userId);
        if (ticketOwner && !canAccessCountry(req.user!, ticketOwner.countryCode as any)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
      }
      const ticketPatchSchema = z.object({
        status: z.enum(ticketStatusEnum.enumValues).optional(),
        priority: z.enum(ticketPriorityEnum.enumValues).optional(),
        assignedTo: z.string().trim().min(1).max(128).nullable().optional(),
        category: z.string().trim().min(1).max(100).optional(),
        subject: z.string().trim().min(1).max(300).optional(),
      }).strip();
      const parsedPatch = ticketPatchSchema.safeParse(req.body || {});
      if (!parsedPatch.success) {
        return res.status(400).json({ message: parsedPatch.error.errors[0]?.message || "Invalid support ticket update" });
      }
      if (Object.keys(parsedPatch.data).length === 0) {
        return res.status(400).json({ message: "No valid update fields supplied" });
      }
      const ticket = await storage.updateSupportTicket(req.params.id, parsedPatch.data);
      res.json(ticket);
    } catch (error) {
      res.status(500).json({ message: "Failed to update ticket" });
    }
  });

  app.post("/api/admin/support-tickets/:id/messages", authenticateToken, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const ticket = await storage.getSupportTicket(req.params.id);
      if (!ticket) return res.status(404).json({ message: "Ticket not found" });
      if (ticket.userId) {
        const ticketOwner = await storage.getUser(ticket.userId);
        if (ticketOwner && !canAccessCountry(req.user!, ticketOwner.countryCode as any)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
      }
      const msgSchema = z.object({
        message: z.string().trim().min(1, "Message required").max(10000),
        isInternal: z.boolean().optional().default(false),
      });
      const parsedMsg = msgSchema.safeParse(req.body || {});
      if (!parsedMsg.success) {
        return res.status(400).json({ message: parsedMsg.error.errors[0]?.message || "Message required" });
      }
      const { message: cleanMessage, isInternal } = parsedMsg.data;
      const message = await storage.createTicketMessage({
        ticketId: req.params.id,
        userId: req.user!.id,
        message: cleanMessage,
        isInternal,
      });
      if (!isInternal && ticket.status === "open") {
        await storage.updateSupportTicket(ticket.id, { status: "in_progress" });
      }
      if (!isInternal && ticket.userId) {
        notify.ticketReplied(ticket.userId, { ticketId: ticket.id, subject: ticket.subject }).catch(() => {});
      }
      res.status(201).json(message);
    } catch (error) {
      res.status(500).json({ message: "Failed to send message" });
    }
  });
}
