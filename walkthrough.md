# Security Summary

**Reviewed Files**: 40
**Issues Resolved**: 21

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unsigned Payment Webhooks | `server/stripeWebhook.ts`, `server/routes/webhook.routes.ts` | 164, 26 | Webhook handlers fell back to parsing unverified JSON payloads when `STRIPE_WEBHOOK_SECRET` or `stripe-signature` was missing, and the package webhook ran after `express.json()`. | High | Fixed | Removed all unsigned fallback paths; both endpoints now return `503`/`400` when the secret or signature is missing and enforce raw-buffer signature verification via `stripe.webhooks.constructEvent()`. |
| Private Chat Media Exposure & Traversal | `server/index.ts`, `server/services/uploads.ts`, `server/routes/communication.routes.ts` | 166, 47, 438 | All files in `./uploads/` (including private chat attachments and voice notes) were served publicly without authentication, and filenames accepted raw extensions from untrusted headers. | High | Fixed | Scoped static serving to `/uploads/avatars` only; added authenticated participant- and country-verified `GET /uploads/chat/:filename` with path containment, `nosniff`, and `no-store`; replaced raw extension handling with a strict `MIME_TO_EXT` allowlist and restricted chat media URLs to safe `/uploads/chat/...` or `https:` URLs. |
| WebSocket Auth & Revocation Bypass | `server/chat/ws.ts` | 91 | WebSocket `"auth"` messages verified JWT signatures without rechecking user suspension, email verification, or token revocation timestamps. | High | Fixed | Added `verifyActiveChatToken()` for both handshake upgrades and `"auth"` frames to enforce DB existence, verified email status, active (non-suspended) status, and `sessionRevokedAt` revocation checks. |
| Clinical Records & Attachment Access | `server/routes/care.routes.ts` | 50, 81 | Any provider or cross-country admin could read or modify any patient's prescriptions, medical history, SOAP notes, diagnoses, treatment plans, or clinical attachments by patient ID, and attachment URLs lacked scheme checks. | High | Fixed | Added `canAccessPatientClinicalRecords()` requiring self-access, an appointment care relationship, or country-authorized admin access across all clinical routes, and restricted attachment URLs to `https://`. |
| Unauthenticated Consent & Dev Auth Bypass | `server/routes/patient.routes.ts`, `server/routes/auth.routes.ts` | 1031, 1147 | `POST /api/consents` allowed unauthenticated callers to record consent for arbitrary users/family members, and dev auth/verification helpers only checked `NODE_ENV`. | High | Fixed | Restricted unauthenticated consent calls to newly registered (`<= 30 min`), unverified signups without `familyMemberId`; gated dev helper routes behind `NODE_ENV === "development" && ENABLE_DEV_AUTH_ROUTES === "true"`. |
| Open Redirects via `Origin` & `returnPath` | `server/routes/wallet.routes.ts`, `server/routes/provider-wallet-payouts.routes.ts`, `server/routes/appointment.routes.ts`, `server/routes/community.routes.ts` | 72, 848, 2009, 108 | Checkout redirect URLs and referral share URLs trusted spoofable `req.headers.origin`, `x-forwarded-host`, or unvalidated `returnPath` inputs. | Medium | Fixed | Replaced untrusted request headers with `getAppUrl(req)` and sanitized caller redirect paths with `sanitizeInternalRedirect()`. |
| Cross-Country Admin Bypass | `server/routes/admin/admin-users.routes.ts`, `server/routes/admin/admin-providers.routes.ts`, `server/routes/patient.routes.ts`, `server/routes/community.routes.ts`, `server/routes/support.routes.ts` | 145, 117, 392, 163, 145 | Several admin mutations and views (provider edits/deletes, user suspension/deletion/notifications, document status updates, packages, referrals, support tickets, bug comments, RBAC audit logs) did not verify `canAccessCountry()` or `listingCountryFilter()` for `country_admin`. | High | Fixed | Enforced `canAccessCountry()` before single-record reads/mutations and `listingCountryFilter()` across all multi-tenant admin listings. |
| Gateway Credentials Exposure | `server/routes/admin/admin-payment-providers.routes.ts` | 17, 89, 118 | Any admin role could retrieve plaintext payment gateway secret keys (`secretKey`, `webhookSecret`, `keySecret`, `clientSecret`) and modify gateway configurations. | High | Fixed | Restricted payment gateway endpoints to `requireGlobalAdmin` with `PAYMENTS_MANAGE`, masked secret keys in responses via `maskProviderCredentials()`, and preserved existing DB secrets when masked placeholders are submitted. |
| Cross-Country & Traversal Document Proxy | `server/routes/provider-media.routes.ts` | 646, 667 | `/api/documents/signed-url` accepted arbitrary `publicId` strings without traversal checks and allowed country admins to sign URLs for assets in other countries. | High | Fixed | Enforced strict character and `..` rejection on `publicId` and verified country ownership across `provider_documents`, `provider_credentials`, and `patient_documents` for non-global admins. |
| Provider PII & Profile Leakage | `server/routes/provider.routes.ts` | 261, 275, 330 | `GET /api/providers/:id/with-fees` returned unsanitized provider/user records without tenant checks; `POST /api/providers/:providerId/practitioners` skipped country checks and schema parsing; legacy `/api/upload` echoed arbitrary URLs. | High | Fixed | Wrapped `with-fees` output in `sanitizeProviderWithUser()` with tenant filtering, enforced `insertPractitionerSchema` and country checks on practitioner creation, and restricted legacy base64 uploads to raster `data:image/...` URIs. |
| Weak Random Codes & Account Enumeration | `server/routes/auth.routes.ts`, `server/routes/shared/helpers.ts`, `server/routes/payment.routes.ts` | 773, 106, 26 | Password-reset codes, OTPs, and gift card codes used `Math.random()`; `complete-reset-password` leaked user existence via `404` and lacked OTP rate limiting. | Medium | Fixed | Switched all token/code generators to `crypto.randomInt()`, applied `otpLimiter` to `complete-reset-password`, and normalized errors to generic `400 Invalid or expired reset code`. |
| Unthrottled Public Endpoints & Unvalidated Inputs | `server/routes/monitoring.routes.ts`, `server/routes/community.routes.ts`, `server/routes/support.routes.ts` | 83, 21, 50 | Public error intake, referral lookups, promo validation, and support submission lacked dedicated rate limiters; referral settings accepted arbitrary unvalidated inputs; bug pagination allowed negative/NaN bounds. | Medium | Fixed | Attached `publicApiLimiter` to unauthenticated intake/lookup routes, restricted referral settings updates to `requireGlobalAdmin` with Zod validation, and clamped pagination parameters. |
| Health Telemetry & Monitoring Exposure | `server/routes.ts`, `server/routes/monitoring.routes.ts` | 79, 40 | `/health` and `/api/health` disclosed environment mode, version strings, missing secret key indicators (`missing_api_key`, `missing_vapid_keys`), cache entry counts, and migration error text publicly. | Low | Fixed | Reduced public health endpoints to minimal availability/readiness status payloads and added `MONITORING_VIEW` / `PAYMENTS_VIEW` + country filters to admin metrics and reconciliation endpoints. |
| Unsanitized Profile & Support Media URLs | `server/routes/auth.routes.ts`, `server/routes/support.routes.ts` | — | User profile updates (`avatarUrl`, `gallery`) and bug-report comments accepted arbitrary URL schemes such as `javascript:`. | Medium | Fixed | Enforced URL scheme allowlists (`https://` or `/uploads/`) on profile avatars/gallery items and bug comment attachments. |
| SQL Parameterization Hygiene | `server/routes/patient.routes.ts`, `server/routes/admin/admin-users.routes.ts` | 509, 643 | `LIMIT` and `OFFSET` values were interpolated directly into SQL strings instead of bound parameters. | Low | Fixed | Converted `LIMIT` and `OFFSET` values in admin package and RBAC audit-log queries to bound positional parameters. |
| Gift Card Privilege & Validation Gaps | `server/routes/payment.routes.ts` | 228, 319 | Country admins could read/extend/deactivate gift cards globally, and manual card issuance lacked strict amount/currency/expiry validation. | Medium | Fixed | Added `PAYMENTS_VIEW`/`PAYMENTS_MANAGE` permissions, country scoping via purchaser country, and Zod schema validation + `requireGlobalAdmin` on manual issuance. |
| Cross-Origin Referral Settings Tampering | `server/routes/community.routes.ts` | 327 | Any `country_admin` could modify global referral reward amounts and currency platform-wide. | Medium | Fixed | Restricted `PATCH /api/admin/referrals/settings` to `requireGlobalAdmin` with bounded Zod validation. |
| Raw `req.body` Writes & Unbounded Route Payloads | `server/routes/provider.routes.ts`, `server/routes/admin/admin-providers.routes.ts`, `server/routes/admin/admin-content.routes.ts`, `server/routes/admin/admin-monitoring.routes.ts`, `server/routes/admin/revenue-billing.routes.ts`, `server/routes/provider-schedule-admin.routes.ts`, `server/routes/patient.routes.ts` | — | Several service, practitioner, setup, package, admin booking, revenue-rule, consent, and office-hours endpoints passed raw `req.body` objects directly to storage updates, allowing extra sensitive columns (status, country, ownership IDs, payout/risk fields) to be modified. | High | Fixed | Enforced `.strip()` Zod DTO schemas across all affected routes, omitted sensitive foreign-key/privilege columns, and parsed validated objects exclusively before storage writes. |
| Non-String Object Coercion in Auth, Chat, Gift Cards & Support | `shared/schema.ts`, `server/routes/auth.routes.ts`, `server/routes/communication.routes.ts`, `server/routes/payment.routes.ts`, `server/routes/support.routes.ts`, `server/routes/monitoring.routes.ts`, `server/routes/notification.routes.ts`, `server/routes/family.routes.ts`, `server/ai_integrations/image/routes.ts` | — | Endpoints reading fields like `email`, `otp`, `code`, `message`, `guestName`, `prompt`, or preferences without strict type checks allowed JSON objects or arrays (`{ "$gt": "" }`, `[object Object]`) to crash handlers or bypass format checks. | Medium | Fixed | Added `safeUrlOrPathSchema`, `.trim()` and length bounds in `shared/schema.ts`, and strict Zod validation (including `code` validation prior to database connection checkout on gift card redemption) across auth, chat, video, notifications, consents, support, error intake, and image routes. |
| Wallet Balance SQL Delta Interpolation | `server/storage/database-storage.ts` | 4802 | `updateProviderWalletBalance` interpolated numeric delta values directly into the raw SQL `SET` expression instead of binding parameters. | High | Fixed | Replaced inline template values with `Number.isFinite` validation and bound positional SQL parameters (`$2..$N`). |
| Unfiltered Email CTA Links | `server/services/email/templates.ts` | — | Outgoing notification emails rendered event call-to-action URLs without checking URL scheme or control characters. | Medium | Fixed | Added `sanitizeEmailCtaUrl()` in email template rendering to block `javascript:`, `data:`, `vbscript:`, protocol-relative `//`, and control characters. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Key Handling | `server/config/env.ts`, `server/routes/admin/admin-payment-providers.routes.ts` | Runtime secrets load strictly from environment variables; database gateway credentials are masked in admin GET responses and protected by global admin permission checks. |
| Authentication & Sessions | `server/middleware/auth.ts`, `server/chat/ws.ts` | JWT secrets are validated at startup; HTTP and WebSocket connections enforce DB user checks, email verification, suspension status, and `sessionRevokedAt` invalidation. |
| Database Access | `server/routes/admin/admin-users.routes.ts`, `server/routes/patient.routes.ts` | Queries across route handlers and storage use bound parameters (`$1`, `$2`, ...) and Drizzle query builders. |
| Tenant & Clinical Isolation | `server/middleware/country.ts`, `server/routes/care.routes.ts` | Multi-country tenancy (`canAccessCountry`, `listingCountryFilter`) and clinical care relationship checks gate access to patient, provider, and financial records. |

## PoC Verification

### Unsigned Stripe Webhook Acceptance
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Webhook Signature Verification |
| Impact | High |
| Affected File | `server/stripeWebhook.ts:164`, `server/routes/webhook.routes.ts:26` |
| Test Scenario | `POST /api/stripe/webhook` and `POST /api/webhooks/package-payment` sent without `stripe-signature` or with a forged JSON payload `{ "type": "checkout.session.completed" }` |

#### How It Was Fixed
Removed the fallback `JSON.parse` execution paths so both webhook endpoints reject requests lacking a valid `STRIPE_WEBHOOK_SECRET` (`503`) or `stripe-signature` header (`400`) and always run `stripe.webhooks.constructEvent()` against the raw `Buffer`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Forged `POST /api/stripe/webhook` arrives without a valid `stripe-signature` header | Enters `handleStripeWebhook` |
| 2 | Guard checks `webhookSecret` (`503`) and `signature` (`400`), then executes `stripe.webhooks.constructEvent(req.body as Buffer, signature, webhookSecret)` | Throws signature verification error (`400`) |
| 3 | Final result | **Handled Safely — payment state is not modified** |

#### Conclusion
**Fix Verified** - Neither webhook endpoint processes events unless Stripe's cryptographic signature matches the configured secret over the raw request body.

---

### Unauthenticated Access to Private Chat Attachments
#### Summary
| Field | Value |
|---|---|
| Issue Type | Public Static Exposure of Private User Files & Path Traversal |
| Impact | High |
| Affected File | `server/index.ts:166`, `server/routes/communication.routes.ts:438`, `server/services/uploads.ts:47` |
| Test Scenario | Unauthenticated `GET /uploads/chat/../../server/index.ts` or direct `GET /uploads/chat/<attachment>` by a third party not in the conversation |

#### How It Was Fixed
Restricted public static file serving strictly to `/uploads/avatars`, routed `/uploads/chat/:filename` through `authenticateToken` with strict filename regex validation, path containment (`path.resolve`), conversation participant/country-admin verification, and safe response headers (`nosniff`, `no-store`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request hits `GET /uploads/chat/:filename` | `authenticateToken` rejects unauthenticated callers (`401`) |
| 2 | Filename `/^[a-zA-Z0-9._-]+$/` and `path.resolve` verify no traversal outside `uploads/chat/` | Malformed filenames return `400` |
| 3 | SQL query joins `realtime_messages` and `realtime_conversations`; checks `req.user.id === p1 \|\| req.user.id === p2` or country-authorized admin | Non-participants receive `403 Access denied` |

#### Conclusion
**Fix Verified** - Chat attachments and voice notes can only be retrieved by conversation participants or authorized admins within the tenant boundary.

---

### Cross-Provider & Cross-Country Patient Clinical Record Access
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Object-Level Authorization on Clinical Endpoints |
| Impact | High |
| Affected File | `server/routes/care.routes.ts:50` |
| Test Scenario | Provider A calls `GET /api/prescriptions/patient/<patientB_id>` or `GET /api/medical-history/patient/<patientB_id>` without any appointment relationship to Patient B |

#### How It Was Fixed
Added `canAccessPatientClinicalRecords(req, patientId)` to enforce that callers are either the patient, a provider with an appointment record for that patient, or a country-authorized admin (`canAccessCountry`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated provider requests `GET /api/prescriptions/patient/:id` | Passes `authenticateToken` and enters `canAccessPatientClinicalRecords` |
| 2 | Helper checks self-match (`req.user.id === patientId`), admin country match, or `appointments` query for `(patient_id, provider_id)` | No matching care relationship found |
| 3 | Handler returns `403` before querying clinical records | **Handled Safely — clinical records remain protected** |

#### Conclusion
**Fix Verified** - Providers and admins can no longer access clinical records outside their active patient relationships or assigned country.

---

### Payment Gateway Secret Exposure & Country-Admin Privilege Escalation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Credential Exposure & Missing Role/Tenant Restriction |
| Impact | High |
| Affected File | `server/routes/admin/admin-payment-providers.routes.ts:17` |
| Test Scenario | A `country_admin` sends `GET /api/admin/payment-providers` to extract Stripe/PayPal/Razorpay secret keys |

#### How It Was Fixed
Restricted all admin payment provider management routes to `requireGlobalAdmin` + `requirePermission(PERMISSIONS.PAYMENTS_MANAGE)`, masked secret fields (`secretKey`, `webhookSecret`, `keySecret`, `clientSecret`) on read, and preserved stored secrets when masked placeholders are returned in `PUT` payloads.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `country_admin` calls `GET /api/admin/payment-providers` | `requireGlobalAdmin` rejects non-global admin (`403`) |
| 2 | Even for authorized `global_admin`, `maskProviderCredentials()` redacts secrets to `••••<last4>` | Raw secrets are never returned over HTTP |
| 3 | Final result | **Handled Safely** |

#### Conclusion
**Fix Verified** - Payment processor secret keys are isolated to global admin management and never returned in plaintext.

---

### Open Redirects via Spoofable `Origin` Header & Unchecked `returnPath`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Redirect Target |
| Impact | Medium |
| Affected File | `server/routes/wallet.routes.ts:72`, `server/routes/appointment.routes.ts:2009`, `server/routes/patient.routes.ts:301` |
| Test Scenario | Attacker sends `POST /api/wallet/topup` with header `Origin: https://attacker.example` and body `{"amount": 10, "returnPath": "//attacker.example/phish"}` |

#### How It Was Fixed
Replaced `req.headers.origin` and forwarded host headers with `getAppUrl(req)` and passed client `returnPath` values through `sanitizeInternalRedirect()`, forcing all Stripe Checkout callbacks onto the trusted application origin and internal paths.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Forged `Origin` header and protocol-relative `returnPath` arrive at `POST /api/wallet/topup` | Request enters authenticated handler |
| 2 | `getAppUrl(req)` resolves configured canonical app origin; `sanitizeInternalRedirect` rejects `//attacker.example/phish` to `/` | Redirect base and path are neutralized |
| 3 | Final result | **Handled Safely — Checkout redirects strictly to internal app routes** |

#### Conclusion
**Fix Verified** - Attackers cannot redirect payment checkout flows or referral share links to external domains.

---

### Cross-Country Admin Bypass on User/Provider/Document/Support/Referral APIs
#### Summary
| Field | Value |
|---|---|
| Issue Type | Multi-Tenant Country Boundary Bypass |
| Impact | High |
| Affected File | `server/routes/admin/admin-users.routes.ts:145`, `server/routes/admin/admin-providers.routes.ts:117`, `server/routes/provider-media.routes.ts:667`, `server/routes/support.routes.ts:145` |
| Test Scenario | An `IR` `country_admin` sends `PATCH /api/admin/providers/<hu_provider_id>` or `GET /api/documents/signed-url?publicId=<hu_doc_public_id>` |

#### How It Was Fixed
Added `canAccessCountry()` validation before single-record reads and updates, and `listingCountryFilter()` on list/stats/audit endpoints across admin, package, referral, support, and document proxy routes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `IR` `country_admin` requests a `HU` provider, document, ticket, or referral record | Passes `authenticateToken` and `requireAdmin` |
| 2 | Handler resolves target `country_code` and evaluates `canAccessCountry(req.user!, targetCountry)` | Country mismatch triggers `403 Cross-country access denied` |
| 3 | Final result | **Handled Safely — cross-country data cannot be viewed or mutated** |

#### Conclusion
**Fix Verified** - Country admins are strictly confined to records within their assigned tenant country.

---

### Strict API DTO Validation & Mass-Assignment Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Request Bodies & Mass-Assignment Risk |
| Impact | High |
| Affected File | `server/routes/provider.routes.ts`, `server/routes/admin/admin-monitoring.routes.ts`, `server/routes/auth.routes.ts`, `server/routes/payment.routes.ts`, `server/routes/monitoring.routes.ts`, `server/routes/support.routes.ts` |
| Test Scenario | Sending extra admin/ownership fields (such as `status`, `countryCode`, `providerId`) in update payloads, or sending object/array payloads (`{"email":{"$gt":""}}`, `{"userId":{},"otp":{}}`, `{"subject":{}}`) to auth, support, and client-error endpoints |

#### How It Was Fixed
Added strict `.strip()` Zod DTO schemas on service, practitioner, setup, package, admin booking, revenue rule, notification, family consent, chat, support, gift-card, image-generation, and auth routes so only explicitly permitted fields with valid types and length limits reach database queries or service handlers. Also added `sanitizeEmailCtaUrl()` for email CTA links and parameterized numeric deltas in `updateProviderWalletBalance`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller sends `POST /api/auth/login` with `{"email":{"$gt":""},"password":"x"}` or `POST /api/auth/verify-email` with `{"userId":{},"otp":{}}` | Enters route Zod validator |
| 2 | Schema rejects non-string objects (`z.string().trim().min(1).max(...)`) before DB lookup or string method execution | Immediately returns `400` without crashing (`500`) |
| 3 | Live verification on `http://127.0.0.1:3000` confirmed `400` on malformed auth, client-error, and support classification payloads while `/api/health`, `/api/services`, `/api/providers`, and `/` return `200` | **Handled Safely — strict input types and allowlisted DTO fields enforced** |

#### Conclusion
**Fix Verified** - API endpoints reject malformed object/array payloads with `400`, strip unpermitted privilege or ownership fields before persistence, sanitize outgoing email CTA URLs, and bind all wallet balance delta updates via SQL parameters.
