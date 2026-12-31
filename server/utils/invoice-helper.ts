import { storage } from "../storage";
import { pool } from "../db";
import { generateInvoicePDF } from "./invoice-gen";
import { loadInvoiceTemplate } from "./invoice-template";
import { Resend } from "resend";
import { formatCurrencyAmount, roundCurrencyAmount } from "@shared/currency";
import { formatLocalizedDate, localizeInvoiceMedicalTerm, normalizeLang, t, type Lang } from "../services/i18n";
import { renderEvent } from "../services/email/templates";
import { localizeDisplayName } from "@shared/display-localization";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const FROM_EMAIL = process.env.GOLDENLIFE_FROM_EMAIL || "GoldenLife <no-reply@goldenlife.health>";

export interface CreateInvoiceResult {
  created: boolean;
  invoiceId?: string;
  invoiceNumber?: string;
  platformFeeInvoiceId?: string;
  platformFeeInvoiceNumber?: string;
  commissionInvoiceId?: string;
  commissionInvoiceNumber?: string;
  reason?: string;
}

export async function resolveLocalizedServiceDescription(
  service: { name?: string | null; subServiceId?: string | null } | undefined,
  lang: Lang,
): Promise<string> {
  const rawName = (service?.name || "").trim();
  if (service?.subServiceId) {
    try {
      const { rows } = await pool.query<{
        name_en: string | null;
        name_hu: string | null;
        name_fa: string | null;
        sub_name: string | null;
      }>(
        `SELECT cs.name_en, cs.name_hu, cs.name_fa, ss.name AS sub_name
           FROM sub_services ss
           LEFT JOIN catalog_services cs ON cs.id = ss.catalog_service_id
          WHERE ss.id = $1
          LIMIT 1`,
        [service.subServiceId],
      );
      const row = rows[0];
      if (row) {
        const direct = lang === "hu" ? row.name_hu : lang === "fa" ? row.name_fa : row.name_en;
        if (direct?.trim()) return direct.trim();
        const candidate = rawName || row.sub_name || "";
        if (candidate) return localizeInvoiceMedicalTerm(candidate, lang);
      }
    } catch {
      // Fall back to static/dictionary localization when catalog lookup is unavailable.
    }
  }
  return rawName
    ? localizeInvoiceMedicalTerm(rawName, lang)
    : t("invoice.healthcare_service", lang);
}

export function formatProviderLegalAddress(provider: any): string {
  const perm = [
    provider?.permanentAddressLine1,
    provider?.permanentAddressLine2,
    [provider?.permanentPostalCode, provider?.permanentCity].filter(Boolean).join(" "),
    provider?.permanentStateRegion,
    provider?.permanentCountry,
  ].filter(Boolean);
  if (perm.length) return perm.join(", ");
  return [
    provider?.businessAddress || provider?.clinicFormattedAddress || provider?.address,
    [provider?.zipCode || provider?.clinicPostalCode, provider?.city].filter(Boolean).join(" "),
    provider?.country,
  ].filter(Boolean).join(", ");
}

async function allocateNextProviderServiceInvoiceNumber(providerId: string): Promise<string> {
  const year = new Date().getUTCFullYear();
  const fallbackPrefix = `PROV-${providerId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase()}`;
  try {
    const { rows } = await pool.query<{ invoice_prefix: string | null; invoice_sequence: number }>(
      `UPDATE providers
          SET invoice_sequence = COALESCE(invoice_sequence, 0) + 1
        WHERE id = $1
        RETURNING invoice_prefix, invoice_sequence`,
      [providerId],
    );
    const row = rows[0];
    if (row) {
      const cleanPrefix = (row.invoice_prefix || "")
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, "")
        .slice(0, 12) || fallbackPrefix;
      const seq = String(row.invoice_sequence || 1).padStart(4, "0");
      return `${cleanPrefix}-${year}-${seq}`;
    }
  } catch (err) {
    console.warn("[invoice-helper] provider invoice_sequence allocation fallback:", err);
  }
  return `${fallbackPrefix}-${year}-${String(Date.now()).slice(-6)}`;
}

async function allocateNextPlatformInvoiceNumber(kind: "platform_fee_invoice" | "commission_invoice"): Promise<string> {
  const year = new Date().getUTCFullYear();
  const prefix = kind === "platform_fee_invoice" ? "GL-FEE" : "GL-COM";
  const seqName = kind === "platform_fee_invoice" ? "gl_fee_invoice_seq" : "gl_commission_invoice_seq";
  try {
    const { rows } = await pool.query<{ next_val: string }>(`SELECT nextval('${seqName}')::text AS next_val`);
    const n = String(rows[0]?.next_val || "1").padStart(5, "0");
    return `${prefix}-${year}-${n}`;
  } catch {
    return `${prefix}-${year}-${String(Date.now()).slice(-6)}`;
  }
}

export async function syncInvoiceStatusForAppointmentRefund(
  appointmentId: string,
  targetStatus: "refunded" | "cancelled",
  reason?: string,
): Promise<number> {
  try {
    const res = await pool.query(
      `UPDATE invoices
          SET status = $1,
              void_reason = COALESCE($2, void_reason),
              updated_at = NOW()
        WHERE appointment_id = $3
          AND COALESCE(invoice_type, 'service_invoice') <> 'commission_invoice'
          AND status NOT IN ('refunded', 'cancelled', 'void')`,
      [targetStatus, reason ? String(reason).slice(0, 300) : null, appointmentId],
    );
    return res.rowCount ?? 0;
  } catch (err) {
    console.warn("[invoice-helper] syncInvoiceStatusForAppointmentRefund failed:", (err as Error).message);
    return 0;
  }
}

export function buildInvoiceEmailPayload(params: {
  lang: Lang;
  invoiceNumber: string;
  platformFeeInvoiceNumber?: string | null;
  appointmentNumber?: string | null;
  patientFirstName?: string | null;
  providerName: string;
  serviceDescription: string;
  issueDate: Date | string;
  dueDate: Date | string;
  formattedTotal: string;
  invoiceStatus: string;
}) {
  const {
    lang,
    invoiceNumber,
    platformFeeInvoiceNumber,
    appointmentNumber,
    patientFirstName,
    providerName,
    serviceDescription,
    issueDate,
    dueDate,
    formattedTotal,
    invoiceStatus,
  } = params;
  const fmtDate = (d: Date | string) => formatLocalizedDate(d, lang, { year: "numeric", month: "short", day: "numeric" });
  const appointmentRef = appointmentNumber ? ` (${appointmentNumber})` : "";
  const greeting = t("email.greeting", lang, { name: patientFirstName || t("label.member", lang) });
  const introBody = t("invoice.email_intro_split", lang, { appointmentRef, providerName });
  const normalizedStatus = (invoiceStatus || "due").toLowerCase();
  const statusKey =
    normalizedStatus === "paid" || normalizedStatus === "overdue" || normalizedStatus === "refunded" || normalizedStatus === "cancelled" || normalizedStatus === "void"
      ? normalizedStatus
      : "due";
  const statusLine = normalizedStatus === "paid"
    ? t("invoice.payment_received", lang)
    : t("invoice.payment_due_by", lang, { date: fmtDate(dueDate) });

  const subject = `${t("invoice.title_service", lang)} ${invoiceNumber}${appointmentRef} — GoldenLife`;
  const heading = `${t("invoice.title_service", lang)} #${invoiceNumber}`;
  const html = renderEvent({
    lang,
    headingKey: "invoice.title_service",
    heading,
    intro: `${greeting} ${introBody}`,
    details: [
      { label: t("invoice.linked_service_invoice", lang), value: invoiceNumber },
      ...(platformFeeInvoiceNumber ? [{ label: t("invoice.linked_platform_invoice", lang), value: platformFeeInvoiceNumber }] : []),
      ...(appointmentNumber ? [{ label: t("label.appointment_reference", lang), value: appointmentNumber }] : []),
      { label: t("label.provider", lang), value: providerName },
      { label: t("label.service", lang), value: serviceDescription },
      { label: t("label.issue_date", lang), value: fmtDate(issueDate) },
      { label: t("label.due_date", lang), value: fmtDate(dueDate) },
      { label: t("label.total_amount", lang), value: formattedTotal },
      { label: t("label.status", lang), value: t(`invoice.status.${statusKey}`, lang) },
    ],
    notes: [
      statusLine,
      t("invoice.intermediary_note", lang, { platformName: "GoldenLife" }),
      t("invoice.view_in_dashboard", lang),
    ],
  });
  const text = [
    greeting,
    "",
    introBody,
    "",
    `${t("invoice.linked_service_invoice", lang)}: ${invoiceNumber}`,
    ...(platformFeeInvoiceNumber ? [`${t("invoice.linked_platform_invoice", lang)}: ${platformFeeInvoiceNumber}`] : []),
    ...(appointmentNumber ? [`${t("label.appointment_reference", lang)}: ${appointmentNumber}`] : []),
    `${t("label.provider", lang)}: ${providerName}`,
    `${t("label.service", lang)}: ${serviceDescription}`,
    `${t("label.total_amount", lang)}: ${formattedTotal}`,
    `${t("label.status", lang)}: ${t(`invoice.status.${statusKey}`, lang)}`,
    "",
    statusLine,
    t("invoice.intermediary_note", lang, { platformName: "GoldenLife" }),
    t("invoice.view_in_dashboard", lang),
    "",
    t("footer.signature", lang),
  ].join("\n");

  return { subject, html, text };
}

export async function createInvoiceForAppointment(appointmentId: string): Promise<CreateInvoiceResult> {
  const booking = await storage.getAppointment(appointmentId);
  if (!booking) {
    return { created: false, reason: "appointment_not_found" };
  }

  const existingServiceInv = await storage
    .getInvoiceByAppointmentAndType(booking.id, "service_invoice")
    .catch(() => undefined);
  if (existingServiceInv) {
    return {
      created: false,
      invoiceId: existingServiceInv.id,
      invoiceNumber: existingServiceInv.invoiceNumber,
      reason: "already_generated",
    };
  }
  if (booking.invoiceGenerated) {
    const legacy = await storage.getInvoiceByAppointment(booking.id).catch(() => undefined);
    if (legacy) {
      return {
        created: false,
        invoiceId: legacy.id,
        invoiceNumber: legacy.invoiceNumber,
        reason: "already_generated",
      };
    }
  }

  const appointment = await storage.getAppointmentWithDetails(booking.id);
  if (!appointment) {
    return { created: false, reason: "appointment_details_not_found" };
  }

  const payment = await storage.getPaymentByAppointment(booking.id);
  const invoiceStatus = ["paid", "partially_refunded", "refunded", "disputed"].includes(String(payment?.status))
    ? "paid"
    : "due";

  const countryCode = String(
    (booking as any).countryCode
      || (appointment.provider as any)?.countryCode
      || "HU",
  ).toUpperCase();

  // Several booking snapshot columns are added via startup migrations and are not
  // mapped on Drizzle's appointments schema; read them directly when available.
  const rawExtras = await pool
    .query<{
      appointment_number: string | null;
      booking_currency: string | null;
      payment_surcharge_amount: string | null;
      package_id_used: string | null;
      package_discount_amount: string | null;
    }>(
      `SELECT appointment_number, booking_currency, payment_surcharge_amount, package_id_used, package_discount_amount
         FROM appointments
        WHERE id = $1
        LIMIT 1`,
      [booking.id],
    )
    .then((r) => r.rows[0] ?? null)
    .catch(() => null);

  const pricingSnapshot = ((booking as any).pricingBreakdown || (booking as any).pricing_breakdown || {}) as Record<string, any>;
  const resolvedAppointmentNumber =
    (booking as any).appointmentNumber
    || (booking as any).appointment_number
    || rawExtras?.appointment_number
    || null;
  const resolvedPackageIdUsed =
    (booking as any).packageIdUsed
    || (booking as any).package_id_used
    || rawExtras?.package_id_used
    || null;

  const invoiceCurrency =
    rawExtras?.booking_currency
    || (booking as any).bookingCurrency
    || (booking as any).booking_currency
    || pricingSnapshot.bookingCurrency
    || pricingSnapshot.currency
    || (booking as any).displayCurrency
    || (booking as any).display_currency
    || payment?.displayCurrency
    || payment?.currency
    || (appointment.provider as any)?.currency
    || (countryCode === "IR" ? "IRR" : countryCode === "HU" ? "HUF" : "USD");

  const patientProfile = await storage.getUser(booking.patientId).catch(() => undefined);
  const invoiceLang = normalizeLang(
    patientProfile?.languagePreference
      || appointment.patient?.languagePreference
      || (appointment.patient as any)?.language_preference,
  );
  const localizedServiceDescription = await resolveLocalizedServiceDescription(
    appointment.service as any,
    invoiceLang,
  );

  const template = await loadInvoiceTemplate(countryCode);
  const serviceDateSnapshot = booking.date ? String(booking.date).slice(0, 10) : null;
  const paymentMethodSnapshot = payment?.paymentMethod ? String(payment.paymentMethod).slice(0, 40) : null;
  const roundInv = (v: number) => roundCurrencyAmount(v, invoiceCurrency);
  const _snapshotDisplayAmt = (booking as any).displayAmount || (booking as any).display_amount;
  const _snapshotRate = (booking as any).exchangeRateUsed || (booking as any).exchange_rate_used;
  const _snapshotUsdTotal = Number((booking as any).finalTotalUsd ?? (booking as any).final_total_usd ?? 0);
  const _snapshotLocalTotal = Number(_snapshotDisplayAmt ?? booking.totalAmount ?? 0);
  const _localPerUsd = (() => {
    if (invoiceCurrency === "USD") return 1;
    if (Number.isFinite(_snapshotUsdTotal) && _snapshotUsdTotal > 0 && Number.isFinite(_snapshotLocalTotal) && _snapshotLocalTotal > 0) {
      return _snapshotLocalTotal / _snapshotUsdTotal;
    }
    const raw = Number(_snapshotRate ?? 0);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    // Guard against inverse USD-per-local rates (e.g. 0.00274 for HUF or 0.000000488 for IRR)
    if (["HUF", "IRR", "JPY", "KRW"].includes(String(invoiceCurrency).toUpperCase()) && raw < 1) {
      return 1 / raw;
    }
    return raw;
  })();
  const _exchangeRate = _localPerUsd > 0 ? _localPerUsd : 1;

  // Compute component amounts strictly from the immutable booking-time snapshot.
  const checkoutTotal = _snapshotDisplayAmt
    ? Number(roundInv(Number(_snapshotDisplayAmt)))
    : Number(roundInv(Number(booking.totalAmount || pricingSnapshot.patientPayable || pricingSnapshot.total || 0)));

  const platformFee = Number(roundInv(Number((booking as any).platformFeeAmount ?? pricingSnapshot.platformFee ?? 0)));
  const paymentSurcharge = Number(roundInv(Number(
    rawExtras?.payment_surcharge_amount
      ?? (booking as any).paymentSurchargeAmount
      ?? (booking as any).payment_surcharge_amount
      ?? pricingSnapshot.paymentSurcharge
      ?? 0,
  )));
  const serviceTaxRate = Number((booking as any).serviceTaxRate ?? 0);
  const serviceTax = Number(roundInv(Number((booking as any).serviceTaxAmount ?? 0)));
  const platformTaxRate = Number((booking as any).platformTaxRate ?? 0);
  const platformTax = Number(roundInv(Number((booking as any).platformTaxAmount ?? 0)));
  const promoDiscount = Number(roundInv(Number((booking as any).promoDiscount ?? 0)));
  const packageDiscount = Number(roundInv(Number(
    rawExtras?.package_discount_amount
      ?? (booking as any).packageDiscountAmount
      ?? (booking as any).package_discount_amount
      ?? pricingSnapshot.membershipDiscount
      ?? 0,
  )));
  const rawTotalTax = Number((booking as any).taxAmount ?? (booking as any).tax_amount ?? pricingSnapshot.tax ?? 0);

  // Determine the Provider's Service Invoice net/tax/total.
  // Surcharges are fixed by the provider and belong on the Provider Service Invoice.
  // GoldenLife's Platform Fee Invoice carries ONLY platform fee + tax on platform fee.
  const explicitServiceSub = Number((booking as any).serviceSubtotal ?? (booking as any).service_subtotal ?? 0);
  const positiveSurcharge = Math.max(0, paymentSurcharge);
  const hasSplitPlatformCharges = (platformFee + platformTax) > 0;
  const effectiveServiceTax = serviceTax > 0 ? serviceTax : (hasSplitPlatformCharges ? 0 : Math.max(0, rawTotalTax - platformTax));

  const derivedServiceSubtotal = Number(roundInv(Math.max(
    0,
    checkoutTotal - platformFee - platformTax - effectiveServiceTax,
  )));
  const serviceInvoiceSubtotal =
    explicitServiceSub > 0 && Math.abs((explicitServiceSub + effectiveServiceTax) - (checkoutTotal - platformFee - platformTax)) <= 1
      ? Number(roundInv(explicitServiceSub))
      : derivedServiceSubtotal;
  const serviceNetBase = Number(roundInv(Math.max(0, serviceInvoiceSubtotal + promoDiscount + packageDiscount)));
  const serviceCoreItemAmount = Number(roundInv(Math.max(0, serviceNetBase - positiveSurcharge)));
  const serviceInvoiceTotal = Number(roundInv(Math.max(0, serviceInvoiceSubtotal + effectiveServiceTax)));

  // Snapshot seller details for immutable legal record-keeping
  const providerSellerName =
    (appointment.provider as any)?.clinicName
    || (appointment.provider as any)?.businessName
    || [appointment.provider?.user?.firstName, appointment.provider?.user?.lastName].filter(Boolean).join(" ").trim()
    || "Provider";
  const providerSellerTaxId = String((appointment.provider as any)?.taxId || (appointment.provider as any)?.tax_id || "").trim() || null;
  const providerSellerAddress = formatProviderLegalAddress(appointment.provider) || null;

  const platformSellerName = (template.companyName || "Golden Life").trim();
  const platformSellerTaxId = (template.taxId || "").trim() || null;
  const platformSellerAddress = [template.addressLine1, template.addressLine2, template.city, template.state, template.postalCode, template.country].filter(Boolean).join(", ") || null;

  const year = new Date().getUTCFullYear();
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 7);
  const serviceInvoiceNumber = await allocateNextProviderServiceInvoiceNumber(booking.providerId);

  // 1. Create PROVIDER → PATIENT Service Invoice (service + provider-fixed surcharge + service tax)
  const serviceItems: Array<{
    invoiceId: string;
    description: string;
    quantity: number;
    unitPrice: string;
    totalPrice: string;
    practitionerId: null;
  }> = [
    {
      invoiceId: "",
      description: localizedServiceDescription,
      quantity: 1,
      unitPrice: String(roundInv(serviceCoreItemAmount)),
      totalPrice: String(roundInv(serviceCoreItemAmount)),
      practitionerId: null,
    },
  ];
  if (positiveSurcharge > 0) {
    serviceItems.push({
      invoiceId: "",
      description: t("invoice.payment_surcharge_line_desc", invoiceLang),
      quantity: 1,
      unitPrice: String(roundInv(positiveSurcharge)),
      totalPrice: String(roundInv(positiveSurcharge)),
      practitionerId: null,
    });
  }

  let serviceInvoice;
  try {
    serviceInvoice = await storage.createInvoice(
      {
        appointmentId: booking.id,
        patientId: booking.patientId,
        providerId: booking.providerId,
        invoiceNumber: serviceInvoiceNumber,
        dueDate,
        subtotal: String(roundInv(serviceInvoiceSubtotal)),
        taxAmount: String(roundInv(effectiveServiceTax)),
        totalAmount: String(roundInv(serviceInvoiceTotal)),
        status: invoiceStatus,
        currency: invoiceCurrency,
        countryCode,
        invoiceType: "service_invoice",
        issuerType: "provider",
        recipientType: "patient",
        sellerName: providerSellerName,
        sellerTaxId: providerSellerTaxId,
        sellerAddress: providerSellerAddress,
        serviceDate: serviceDateSnapshot,
        paymentMethod: paymentMethodSnapshot,
      } as any,
      serviceItems,
    );
  } catch (error: any) {
    const pgCode = error?.code ?? error?.cause?.code;
    if (pgCode === "23505") {
      const existing = await storage.getInvoiceByAppointmentAndType(booking.id, "service_invoice")
        || await storage.getInvoiceByAppointment(booking.id);
      if (existing) {
        return {
          created: false,
          invoiceId: existing.id,
          invoiceNumber: existing.invoiceNumber,
          reason: "already_generated",
        };
      }
    }
    throw error;
  }

  // 2. Create GOLDENLIFE → PATIENT Platform Fee Invoice (ONLY platform fee + tax on platform fee)
  let platformFeeInvoice: any = null;
  const platformFeeSubtotal = Number(roundInv(platformFee));
  const platformFeeTotal = Number(roundInv(platformFeeSubtotal + platformTax));
  if (platformFeeTotal > 0) {
    const apptRef = String(resolvedAppointmentNumber || booking.id.slice(0, 6)).toUpperCase();
    const platformFeeInvoiceNumber = await allocateNextPlatformInvoiceNumber("platform_fee_invoice");
    const feeItems = [
      {
        invoiceId: "",
        description: t("invoice.platform_fee_line_desc", invoiceLang, { appointmentRef: apptRef }),
        quantity: 1,
        unitPrice: String(roundInv(platformFeeSubtotal)),
        totalPrice: String(roundInv(platformFeeSubtotal)),
        practitionerId: null,
      },
    ];
    try {
      platformFeeInvoice = await storage.createInvoice(
        {
          appointmentId: booking.id,
          patientId: booking.patientId,
          providerId: booking.providerId,
          invoiceNumber: platformFeeInvoiceNumber,
          dueDate,
          subtotal: String(roundInv(platformFeeSubtotal)),
          taxAmount: String(roundInv(platformTax)),
          totalAmount: String(roundInv(platformFeeTotal)),
          status: invoiceStatus,
          currency: invoiceCurrency,
          countryCode,
          invoiceType: "platform_fee_invoice",
          issuerType: "platform",
          recipientType: "patient",
          sellerName: platformSellerName,
          sellerTaxId: platformSellerTaxId,
          sellerAddress: platformSellerAddress,
          serviceDate: serviceDateSnapshot,
          paymentMethod: paymentMethodSnapshot,
        } as any,
        feeItems,
      );
    } catch (err: any) {
      if ((err?.code ?? err?.cause?.code) !== "23505") {
        console.warn("[invoice-helper] platform_fee_invoice creation failed:", err?.message || err);
      }
    }
  }

  // 3. Create GOLDENLIFE → PROVIDER B2B Commission Invoice (when provider earnings record a platform commission)
  let commissionInvoice: any = null;
  try {
    const { rows: earnRows } = await pool.query<{ platform_fee: string | null; exchange_rate_used: string | null }>(
      `SELECT platform_fee, exchange_rate_used FROM provider_earnings WHERE appointment_id = $1 LIMIT 1`,
      [booking.id],
    );
    const rawCommissionUSD = Number(earnRows[0]?.platform_fee ?? 0);
    const earnRateRaw = Number(earnRows[0]?.exchange_rate_used ?? 0);
    let commLocalPerUsd = _localPerUsd;
    if (commLocalPerUsd <= 0 && invoiceCurrency !== "USD" && earnRateRaw > 0) {
      commLocalPerUsd = earnRateRaw < 1 ? 1 / earnRateRaw : earnRateRaw;
    }
    if (commLocalPerUsd <= 0 && invoiceCurrency !== "USD") {
      const { getRates } = await import("../services/currency");
      const liveRates = await getRates().catch(() => ({} as Record<string, number>));
      const liveRate = Number(liveRates[invoiceCurrency]);
      commLocalPerUsd = Number.isFinite(liveRate) && liveRate > 0 ? liveRate : 0;
    }
    const commissionDisplay = rawCommissionUSD > 0 && (invoiceCurrency === "USD" || commLocalPerUsd > 0)
      ? Number(roundInv(rawCommissionUSD * (invoiceCurrency === "USD" ? 1 : commLocalPerUsd)))
      : 0;
    if (rawCommissionUSD > 0 && invoiceCurrency !== "USD" && commLocalPerUsd <= 0) {
      console.warn(`[invoice-helper] skipping commission invoice for ${booking.id}: missing FX rate for ${invoiceCurrency}`);
    }
    if (commissionDisplay > 0) {
      const apptRef = String(resolvedAppointmentNumber || booking.id.slice(0, 6)).toUpperCase();
      const commissionInvoiceNumber = await allocateNextPlatformInvoiceNumber("commission_invoice");
      commissionInvoice = await storage.createInvoice(
        {
          appointmentId: booking.id,
          patientId: booking.patientId,
          providerId: booking.providerId,
          invoiceNumber: commissionInvoiceNumber,
          dueDate: new Date(),
          subtotal: String(roundInv(commissionDisplay)),
          taxAmount: "0.00",
          totalAmount: String(roundInv(commissionDisplay)),
          status: "paid",
          currency: invoiceCurrency,
          countryCode,
          invoiceType: "commission_invoice",
          issuerType: "platform",
          recipientType: "provider",
          sellerName: platformSellerName,
          sellerTaxId: platformSellerTaxId,
          sellerAddress: platformSellerAddress,
          serviceDate: serviceDateSnapshot,
          paymentMethod: paymentMethodSnapshot,
        } as any,
        [
          {
            invoiceId: "",
            description: t("invoice.commission_line_desc", invoiceLang, { appointmentRef: apptRef }),
            quantity: 1,
            unitPrice: String(roundInv(commissionDisplay)),
            totalPrice: String(roundInv(commissionDisplay)),
            practitionerId: null,
          },
        ],
      );
    }
  } catch (err: any) {
    if ((err?.code ?? err?.cause?.code) !== "23505") {
      console.warn("[invoice-helper] commission_invoice creation failed:", err?.message || err);
    }
  }

  // 4. Send email to patient with Service Invoice (+ Platform Fee Invoice if created)
  if (resend && appointment.patient?.email) {
    try {
      const lang = invoiceLang;
      const attachments: Array<{ filename: string; content: Buffer }> = [];

      const servicePdf = await generateInvoicePDF(
        {
          ...serviceInvoice,
          languagePreference: lang,
          appointmentNumber: resolvedAppointmentNumber,
          appointmentDate: booking.date ?? null,
          serviceDate: serviceDateSnapshot,
          paymentMethod: paymentMethodSnapshot,
          visitType: booking.visitType ?? null,
          serviceSubtotal: String(roundInv(serviceInvoiceSubtotal)),
          serviceTaxRate: String(serviceTaxRate),
          serviceTaxAmount: String(roundInv(effectiveServiceTax)),
          promoDiscount: String(roundInv(promoDiscount)),
          promoCode: (booking as any).promoCode ?? null,
          packageDiscountAmount: String(roundInv(packageDiscount)),
          membershipLabel: resolvedPackageIdUsed ? t("invoice.member_discount", lang) : null,
        },
        appointment.patient,
        appointment.provider,
        serviceItems,
        { template, lang, documentKind: "service_invoice" },
      );
      attachments.push({ filename: `service-invoice-${serviceInvoiceNumber}.pdf`, content: servicePdf });

      if (platformFeeInvoice) {
        const feeDbItems = await storage.getInvoiceItems(platformFeeInvoice.id).catch(() => []);
        const feePdf = await generateInvoicePDF(
          {
            ...platformFeeInvoice,
            languagePreference: lang,
            appointmentNumber: resolvedAppointmentNumber,
            appointmentDate: booking.date ?? null,
            serviceDate: serviceDateSnapshot,
            paymentMethod: paymentMethodSnapshot,
            visitType: booking.visitType ?? null,
            platformTaxRate: String(platformTaxRate),
            platformTaxAmount: String(roundInv(platformTax)),
          },
          appointment.patient,
          appointment.provider,
          feeDbItems,
          { template, lang, documentKind: "platform_fee_invoice" },
        );
        attachments.push({ filename: `platform-fee-invoice-${platformFeeInvoice.invoiceNumber}.pdf`, content: feePdf });
      }

      const emailPayload = buildInvoiceEmailPayload({
        lang,
        invoiceNumber: serviceInvoiceNumber,
        platformFeeInvoiceNumber: platformFeeInvoice?.invoiceNumber || null,
        appointmentNumber: resolvedAppointmentNumber,
        patientFirstName: localizeDisplayName(appointment.patient.firstName, lang),
        providerName: localizeDisplayName(providerSellerName, lang),
        serviceDescription: localizedServiceDescription,
        issueDate: serviceInvoice.issueDate || new Date(),
        dueDate: serviceInvoice.dueDate,
        formattedTotal: formatCurrencyAmount(checkoutTotal, invoiceCurrency),
        invoiceStatus,
      });

      await resend.emails.send({
        from: FROM_EMAIL,
        to: appointment.patient.email,
        subject: emailPayload.subject,
        html: emailPayload.html,
        text: emailPayload.text,
        attachments,
      });
    } catch (mailErr) {
      console.error("[invoice-helper] failed to send split invoice email:", mailErr);
    }
  }

  return {
    created: true,
    invoiceId: serviceInvoice.id,
    invoiceNumber: serviceInvoice.invoiceNumber,
    platformFeeInvoiceId: platformFeeInvoice?.id,
    platformFeeInvoiceNumber: platformFeeInvoice?.invoiceNumber,
    commissionInvoiceId: commissionInvoice?.id,
    commissionInvoiceNumber: commissionInvoice?.invoiceNumber,
  };
}
