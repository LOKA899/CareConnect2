/**
 * Provider Media — gallery, documents, credentials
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
import { checkConflict, getBufferSettings, BLOCKING_STATUSES } from "../conflictEngine";
import multer from "multer";
import { notify } from "../services/notification-dispatcher";

export function registerProviderMediaRoutes(app: Express): void {
  // ── Provider Gallery ─────────────────────────────────────────────────────────
  // All uploads go through Cloudinary (external storage). Only URLs + public_id
  // are stored in the DB. Server disk is never used for gallery images.

  const galleryUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
      if (allowed.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error("Unsupported format. Use jpg, png, or webp"));
      }
    },
  });

  app.get("/api/provider/gallery", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const images = await storage.getProviderGallery(provider.id);
      res.json(images);
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch gallery" });
    }
  });

  // POST /api/provider/gallery/upload — multipart file upload → Cloudinary
  app.post(
    "/api/provider/gallery/upload",
    authenticateToken,
    galleryUpload.single("image"),
    async (req: AuthRequest, res: Response) => {
      try {
        if (!isCloudinaryConfigured()) {
          return res.status(503).json({ message: "Image storage not configured" });
        }
        const provider = await storage.getProviderByUserId(req.user!.id);
        if (!provider) return res.status(404).json({ message: "Provider not found" });

        const existing = await storage.getProviderGallery(provider.id);
        if (existing.length >= 10) {
          return res.status(400).json({ message: "Gallery limit is 10 images" });
        }

        if (!req.file) return res.status(400).json({ message: "No image file provided" });

        const caption = typeof req.body.caption === "string" ? req.body.caption.trim() : null;

        const uploaded = await uploadGalleryImage(
          req.file.buffer,
          req.file.mimetype,
          `provider_gallery/${provider.id}`
        );

        const image = await storage.addGalleryImage({
          providerId: provider.id,
          imageUrl: uploaded.secureUrl,
          publicId: uploaded.publicId,
          caption: caption || null,
          sortOrder: existing.length,
        });

        pool.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'gallery_upload', 'provider_gallery', $2, $3, $4)`,
          [req.user!.id, image.id, JSON.stringify({ publicId: uploaded.publicId }), (provider as any).countryCode ?? null]
        ).catch(() => {});

        res.status(201).json({ ...image, thumbnailUrl: uploaded.thumbnailUrl });
      } catch (err: any) {
        console.error("[gallery upload]", err);
        res.status(400).json({ message: err?.message ?? "Upload failed" });
      }
    }
  );

  app.patch("/api/provider/gallery/:imageId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const rawCaption = req.body?.caption;
      const caption = typeof rawCaption === "string" ? rawCaption.trim().slice(0, 200) || null : null;
      const updated = await storage.updateGalleryImage(req.params.imageId, provider.id, { caption });
      if (!updated) return res.status(404).json({ message: "Image not found" });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ message: "Failed to update gallery image" });
    }
  });

  app.delete("/api/provider/gallery/:imageId", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      // Fetch before delete so we can clean up from Cloudinary
      const img = await storage.getGalleryImage(req.params.imageId, provider.id);
      if (!img) return res.status(404).json({ message: "Image not found" });
      await storage.deleteGalleryImage(req.params.imageId, provider.id);
      if (img.publicId) {
        await deleteCloudinaryImage(img.publicId);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ message: "Failed to delete gallery image" });
    }
  });

  app.post("/api/provider/gallery/reorder", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const { orderedIds } = req.body;
      if (!Array.isArray(orderedIds)) return res.status(400).json({ message: "orderedIds array required" });
      await storage.reorderGalleryImages(provider.id, orderedIds);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ message: "Failed to reorder gallery" });
    }
  });

  // Public: get provider gallery
  app.get("/api/providers/:id/gallery", async (req: Request, res: Response) => {
    try {
      const images = await storage.getProviderGallery(req.params.id);
      res.json(images);
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch gallery" });
    }
  });

  const docUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"];
      cb(null, allowed.includes(file.mimetype));
    },
  });

  // ── POST /api/provider/documents — JSON re-upload trigger ────────────────
  // Accepts JSON body (documentType) without a file. Redirects to the full
  // multipart upload at /api/provider/documents/upload. Exists so that the
  // KYC re-upload flow can reference a stable non-/upload path and so that
  // the endpoint returns 403/400 (not 404) for non-providers.
  app.post("/api/provider/documents", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) {
        return res.status(403).json({ message: "Provider account required" });
      }
      // Actual file upload must go through /api/provider/documents/upload (multipart).
      return res.status(400).json({
        message: "File upload required. Use POST /api/provider/documents/upload with multipart/form-data",
        uploadUrl: "/api/provider/documents/upload",
      });
    } catch (err: any) {
      res.status(500).json({ message: "Failed to process request" });
    }
  });

  app.get("/api/provider/documents", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const docs = await storage.getProviderDocuments(provider.id);
      res.json(docs);
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch documents" });
    }
  });

  app.post("/api/provider/documents/upload", authenticateToken, docUpload.single("file"), async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      if (!req.file) return res.status(400).json({ message: "No file provided" });
      if (!isCloudinaryConfigured()) return res.status(503).json({ message: "File storage not configured" });

      const { documentType, expiryDate, expiryRequired, documentCriticality, reminderDaysBefore } = req.body;
      if (!documentType) return res.status(400).json({ message: "documentType is required" });

      const isExpiryRequired =
        documentType === "id_card"
          ? false
          : (expiryRequired === "true" || expiryRequired === true);
      let normalizedExpiryDate: string | null = null;
      if (typeof expiryDate === "string" && expiryDate.trim() !== "") {
        const raw = expiryDate.trim();
        const isValidYmd = (y: number, m: number, d: number): string | null => {
          if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
          const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
          if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
          return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        };
        const ymdMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
        if (ymdMatch) {
          normalizedExpiryDate = isValidYmd(Number(ymdMatch[1]), Number(ymdMatch[2]), Number(ymdMatch[3]));
        } else {
          const flexMatch = raw.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
          if (flexMatch) {
            normalizedExpiryDate = isValidYmd(Number(flexMatch[1]), Number(flexMatch[2]), Number(flexMatch[3]));
          } else {
            const parsed = new Date(raw);
            if (!isNaN(parsed.getTime())) {
              const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
              normalizedExpiryDate = hasExplicitTz
                ? isValidYmd(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate())
                : isValidYmd(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
            }
          }
        }
        if (!normalizedExpiryDate) {
          return res.status(400).json({ message: "Invalid expiry date format. Please use YYYY-MM-DD." });
        }
      }
      if (isExpiryRequired && !normalizedExpiryDate) {
        return res.status(400).json({ message: "Expiry date is required for this document." });
      }

      const todayYmd = new Date().toISOString().slice(0, 10);
      if (normalizedExpiryDate && normalizedExpiryDate < todayYmd) {
        return res.status(400).json({ message: "Expiry date cannot be in the past. Please upload a valid, unexpired document." });
      }

      const existingDocs = await storage.getProviderDocuments(provider.id).catch(() => []);
      const replacedDocs = existingDocs.filter((d) => d.documentType === documentType);
      const isDocFlagged = (d: any): boolean => {
        const s = String(d?.verificationStatus ?? "").trim().toLowerCase();
        if (["rejected", "reupload_required", "reupload_requested", "needs_reupload", "expired"].includes(s)) return true;
        if (s === "approved" && d?.expiryDate) {
          const m = String(d.expiryDate).trim().match(/^(\d{4}-\d{2}-\d{2})/);
          if (m && m[1] < todayYmd) return true;
        }
        return false;
      };
      const replacedFlaggedDoc = replacedDocs.some((d) => isDocFlagged(d));

      const uploaded = await uploadDocumentFile(req.file.buffer, req.file.mimetype);
      const doc = await storage.createProviderDocument({
        providerId: provider.id,
        documentType,
        documentUrl: uploaded.secureUrl,
        cloudinaryPublicId: uploaded.publicId,
        fileName: (req.file as any).originalname || null,
        verificationStatus: "pending",
        expiryDate: normalizedExpiryDate,
        expiryRequired: isExpiryRequired,
        documentCriticality: documentCriticality || "optional",
        reminderDaysBefore: reminderDaysBefore ? Number(reminderDaysBefore) : 30,
        expiredAt: null,
        verifiedBy: null,
        verifiedAt: null,
      });

      // Soft-delete previous active rows of this same documentType so stale
      // reupload_required / rejected rows do not remain alongside the fresh upload,
      // and clean up replaced Cloudinary assets in the background.
      if (replacedDocs.length > 0) {
        const replacedIds = replacedDocs.map((d) => d.id);
        await pool.query(
          `UPDATE provider_documents SET deleted_at = NOW() WHERE id::text = ANY($1::text[]) AND provider_id = $2`,
          [replacedIds, provider.id],
        ).catch(() => {});
        for (const oldDoc of replacedDocs) {
          if (oldDoc.cloudinaryPublicId) {
            deleteCloudinaryFile(oldDoc.cloudinaryPublicId).catch(() => {});
          }
        }
      }

      // Synchronously auto-promote action_required -> submitted when a flagged doc
      // was replaced, no other active docs remain flagged, and all 4 mandatory docs exist.
      // Awaiting prevents the client's immediate cache invalidation from reading stale status.
      let nextProviderStatus: string | undefined = (provider as any).status;
      if (replacedFlaggedDoc && (provider as any).status === "action_required") {
        try {
          const latestDocs = await storage.getProviderDocuments(provider.id);
          const latestByType = new Map<string, any>();
          for (const d of latestDocs) {
            if (!latestByType.has(d.documentType)) latestByType.set(d.documentType, d);
          }
          const hasRemainingFlagged = Array.from(latestByType.values()).some((d) => isDocFlagged(d));
          const requiredTypes = ["medical_license", "degree", "id_card", "address_proof"];
          const hasAllMandatory = requiredTypes.every((t) => latestByType.has(t));
          if (!hasRemainingFlagged && hasAllMandatory) {
            await pool.query(
              `UPDATE providers
                  SET status = 'submitted',
                      rejection_reason = NULL,
                      last_resubmitted_at = NOW(),
                      profile_updated_after_submission = FALSE,
                      updated_at = NOW()
                WHERE id = $1`,
              [provider.id],
            );
            nextProviderStatus = "submitted";
            providerListCache.clear();
            providerSearchCache.clear();
            invalidateAuthCache(req.user!.id);
          }
        } catch {
          // Non-fatal: provider can still click Resubmit explicitly
        }
      }

      // Fire admin notification (fire-and-forget — never blocks response)
      storage.getUser(req.user!.id).then((u) => {
        const name = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        const crit = documentCriticality || "optional";
        fireAdminNotification(
          nextProviderStatus === "submitted" && (provider as any).status === "action_required"
            ? "kyc_resubmitted"
            : "document_uploaded",
          nextProviderStatus === "submitted" && (provider as any).status === "action_required"
            ? "Provider resubmitted flagged documents"
            : `Document uploaded: ${documentType.replace(/_/g, " ")}`,
          `${name || "A provider"} uploaded a ${documentType.replace(/_/g, " ")} document`,
          {
            providerId:   provider.id,
            providerName: name,
            countryCode:  (provider as any).countryCode ?? null,
            severity:     crit === "critical" ? "critical" : crit === "high" ? "warning" : "info",
            actionType:   nextProviderStatus === "submitted" && (provider as any).status === "action_required"
              ? "kyc_resubmitted"
              : "document_uploaded",
            metadata:     { documentType, docId: doc.id, criticality: crit, autoResubmitted: nextProviderStatus === "submitted" },
          }
        );
        // Write to audit log for provider timeline
        pool.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
           VALUES ($1, 'create', 'provider_document', $2, $3, $4)`,
          [req.user!.id, doc.id, JSON.stringify({ documentType, fileName: (req.file as any).originalname, replacedFlaggedDoc }), (provider as any).countryCode ?? null]
        ).catch(() => {});
      }).catch(() => {});
      res.status(201).json({ ...doc, providerStatus: nextProviderStatus });
    } catch (err: any) {
      res.status(500).json({ message: err?.message || "Upload failed" });
    }
  });

  app.delete("/api/provider/documents/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const doc = await storage.getProviderDocument(req.params.id);
      if (!doc || doc.providerId !== provider.id) return res.status(404).json({ message: "Document not found" });
      await storage.deleteProviderDocument(doc.id);
      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code) VALUES ($1, 'delete', 'provider_document', $2, $3, $4)`,
        [req.user!.id, doc.id, JSON.stringify({ documentType: doc.documentType, softDeleted: true }), (provider as any).countryCode ?? null]
      ).catch(() => {});
      storage.getUser(req.user!.id).then((u) => {
        const name = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        const docLabel = (doc.documentType || "document").replace(/_/g, " ");
        fireAdminNotification(
          "document_deleted",
          `Document removed: ${docLabel}`,
          `${name || "A provider"} removed a ${docLabel} document.`,
          {
            providerId: provider.id,
            providerName: name,
            countryCode: (provider as any).countryCode ?? null,
            severity: "warning",
            actionType: "document_deleted",
            metadata: { documentType: doc.documentType, docId: doc.id },
          },
        );
      }).catch(() => {});
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ message: "Failed to delete document" });
    }
  });

  // ── Provider Credentials ─────────────────────────────────────────────────────
  app.get("/api/provider/credentials", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const creds = await storage.getProviderCredentials(provider.id);
      res.json(creds);
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch credentials" });
    }
  });

  app.post("/api/provider/credentials/upload", authenticateToken, docUpload.single("file"), async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const { credentialType, title, licenseNumber, issuingBody } = req.body;
      if (!credentialType || !title) return res.status(400).json({ message: "credentialType and title are required" });

      let fileUrl: string | undefined;
      let cloudinaryPublicId: string | undefined;
      if (req.file) {
        if (!isCloudinaryConfigured()) return res.status(503).json({ message: "File storage not configured" });
        const uploaded = await uploadCredentialFile(req.file.buffer, req.file.mimetype);
        fileUrl = uploaded.secureUrl;
        cloudinaryPublicId = uploaded.publicId;
      }

      const cred = await storage.createProviderCredential({
        providerId: provider.id,
        credentialType,
        title,
        fileUrl: fileUrl ?? null,
        cloudinaryPublicId: cloudinaryPublicId ?? null,
        licenseNumber: licenseNumber || null,
        issuingBody: issuingBody || null,
      });
      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, country_code)
         VALUES ($1, 'credential_upload', 'provider_credential', $2, $3, $4)`,
        [req.user!.id, cred.id, JSON.stringify({ credentialType, title }), (provider as any).countryCode ?? null]
      ).catch(() => {});
      storage.getUser(req.user!.id).then((u) => {
        const name = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        fireAdminNotification(
          "credential_uploaded",
          `Credential uploaded: ${title}`,
          `${name || "A provider"} uploaded a ${String(credentialType).replace(/_/g, " ")} credential ("${title}").`,
          {
            providerId: provider.id,
            providerName: name,
            countryCode: (provider as any).countryCode ?? null,
            severity: "info",
            actionType: "credential_uploaded",
            metadata: { credentialId: cred.id, credentialType, title },
          },
        );
      }).catch(() => {});
      res.status(201).json(cred);
    } catch (err: any) {
      res.status(500).json({ message: err?.message || "Upload failed" });
    }
  });

  app.patch("/api/provider/credentials/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const { credentialType, title, licenseNumber, issuingBody } = req.body;
      const updated = await storage.updateProviderCredential(req.params.id, provider.id, { credentialType, title, licenseNumber, issuingBody });
      if (!updated) return res.status(404).json({ message: "Credential not found" });
      storage.getUser(req.user!.id).then((u) => {
        const name = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        const label = title || updated.title || "credential";
        fireAdminNotification(
          "credential_updated",
          `Credential updated: ${label}`,
          `${name || "A provider"} updated credential "${label}".`,
          {
            providerId: provider.id,
            providerName: name,
            countryCode: (provider as any).countryCode ?? null,
            severity: "info",
            actionType: "credential_updated",
            metadata: { credentialId: updated.id, credentialType: updated.credentialType ?? credentialType ?? null },
          },
        );
      }).catch(() => {});
      res.json(updated);
    } catch (err) {
      res.status(500).json({ message: "Failed to update credential" });
    }
  });

  app.delete("/api/provider/credentials/:id", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      const provider = await storage.getProviderByUserId(req.user!.id);
      if (!provider) return res.status(404).json({ message: "Provider not found" });
      const cred = await storage.getProviderCredential(req.params.id);
      if (!cred || cred.providerId !== provider.id) return res.status(404).json({ message: "Credential not found" });
      if (cred.cloudinaryPublicId) await deleteCloudinaryFile(cred.cloudinaryPublicId);
      await storage.deleteProviderCredential(cred.id);
      storage.getUser(req.user!.id).then((u) => {
        const name = u ? `${u.firstName} ${u.lastName}`.trim() : null;
        fireAdminNotification(
          "credential_deleted",
          `Credential removed: ${cred.title || "credential"}`,
          `${name || "A provider"} removed credential "${cred.title || cred.credentialType}".`,
          {
            providerId: provider.id,
            providerName: name,
            countryCode: (provider as any).countryCode ?? null,
            severity: "warning",
            actionType: "credential_deleted",
            metadata: { credentialId: cred.id, credentialType: cred.credentialType ?? null },
          },
        );
      }).catch(() => {});
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ message: "Failed to delete credential" });
    }
  });

  // ── Authenticated: provider credentials with ownership-aware access control ──
  // Provider self → all credentials (including unverified)
  // Admin         → all credentials
  // Any other authenticated user → verified credentials only (metadata, no file URLs)
  // Unauthenticated → 404
  app.get("/api/providers/:id/credentials", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (!req.user) return res.status(404).json({ message: "Not found" });

      const providerId = req.params.id;
      const isAdmin = isAdminRole(req.user.role);

      // Fetch provider for country check
      const provider = await storage.getProvider(providerId);
      if (!provider) return res.status(404).json({ message: "Not found" });

      // Country isolation: non-admins may only view providers in their own country
      if (!isAdmin && provider.countryCode !== req.user.countryCode) {
        return res.status(404).json({ message: "Not found" });
      }

      // Check if the requesting user is this provider
      const ownProvider = req.user.role === "provider"
        ? await storage.getProviderByUserId(req.user.id)
        : null;
      const isSelf = ownProvider?.id === providerId;

      if (isAdmin || isSelf) {
        const creds = await storage.getProviderCredentials(providerId);
        return res.json(creds.map(c => ({
          id: c.id,
          credentialType: c.credentialType,
          title: c.title,
          licenseNumber: c.licenseNumber,
          issuingBody: c.issuingBody,
          verified: c.verified,
          verifiedAt: c.verifiedAt,
        })));
      }

      // Authenticated non-owner: verified metadata only — no license number, no file URLs
      const creds = await storage.getPublicProviderCredentials(providerId);
      res.json(creds.map(c => ({
        id: c.id,
        credentialType: c.credentialType,
        title: c.title,
        issuingBody: c.issuingBody,
        verifiedAt: c.verifiedAt,
      })));
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch credentials" });
    }
  });

  // ── Document proxy: generates a short-lived signed URL for a Cloudinary asset ─
  // Requires authentication. Access rules:
  //   Admin     → any asset by publicId
  //   Provider  → only assets from their own documents/credentials
  //   Patient   → only assets from their own patient documents
  //   Others    → 403
  app.get("/api/documents/signed-url", authenticateToken, async (req: AuthRequest, res: Response) => {
    try {
      if (!req.user) return res.status(401).json({ message: "Authentication required" });
      if (!isCloudinaryConfigured()) return res.status(503).json({ message: "Document storage not configured" });

      const publicId = (req.query.publicId as string | undefined)?.trim();
      const resourceType = req.query.resourceType === "image" ? "image" : "raw";
      if (!publicId || publicId.includes("..") || !/^[a-zA-Z0-9/_-]+$/.test(publicId)) {
        return res.status(400).json({ message: "Valid publicId is required" });
      }

      const isAdmin = isAdminRole(req.user.role);

      if (isAdmin && !isGlobalAdmin(req.user.role)) {
        // Country admins can only access documents owned by providers or patients in their own country
        const { rows: countryRows } = await pool.query<{ country_code: string | null }>(
          `SELECT p.country_code FROM provider_documents d
             JOIN providers p ON p.id = d.provider_id WHERE d.cloudinary_public_id = $1
           UNION ALL
           SELECT p.country_code FROM provider_credentials c
             JOIN providers p ON p.id = c.provider_id WHERE c.cloudinary_public_id = $1
           UNION ALL
           SELECT u.country_code FROM patient_documents pd
             JOIN users u ON u.id = pd.patient_id WHERE pd.cloudinary_public_id = $1
           LIMIT 1`,
          [publicId],
        );
        const docCountry = (countryRows[0]?.country_code as CountryCode | undefined) ?? null;
        if (!docCountry || !canAccessCountry(req.user, docCountry)) {
          return res.status(403).json({ message: "Cross-country access denied" });
        }
      }

      if (!isAdmin) {
        if (req.user.role === "provider") {
          // Validate provider owns the document or credential
          const provider = await storage.getProviderByUserId(req.user.id);
          if (!provider) return res.status(403).json({ message: "Access denied" });

          const [docs, creds] = await Promise.all([
            storage.getProviderDocuments(provider.id),
            storage.getProviderCredentials(provider.id),
          ]);
          const owned = [...docs, ...creds].some(
            (d: any) => d.cloudinaryPublicId === publicId
          );
          if (!owned) return res.status(403).json({ message: "Access denied" });
        } else if (req.user.role === "patient") {
          // Validate patient owns the document
          const patientDocs = await storage.getPatientDocuments(req.user.id);
          const owned = patientDocs.some((d: any) => d.cloudinaryPublicId === publicId);
          if (!owned) return res.status(403).json({ message: "Access denied" });
        } else {
          return res.status(403).json({ message: "Access denied" });
        }
      }

      const signedUrl = generateSignedDocumentUrl(publicId, resourceType);

      // Audit log: document access (best-effort, non-blocking)
      pool.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, country_code)
         VALUES ($1, 'view', 'document', $2, $3, $4, $5)`,
        [req.user.id, publicId, JSON.stringify({ resourceType, role: req.user.role }), req.ip ?? null, req.user.countryCode ?? null]
      ).catch(() => {});

      res.json({ url: signedUrl, expiresInSeconds: 300 });
    } catch (err) {
      res.status(500).json({ message: "Failed to generate document URL" });
    }
  });

}
