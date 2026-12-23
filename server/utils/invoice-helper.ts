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

export function buildInvoiceEmailPayload(params: {
  lang: Lang;
  invoiceNumber: string;
  appointmentNumber?: string | null;
  patientFirstName?: string | null;
  providerName: string;
  serviceDescription: string;
  issueDate: Date | string;
  dueDate: Date | string;
  formattedTotal: string;
  invoiceStatus: string;
}) {
  const { lang, invoiceNumber, appointmentNumber, patientFirstName, providerName, serviceDescription, issueDate, dueDate, formattedTotal, invoiceStatus } = params;
  const fmtDate = (d: Date | string) => formatLocalizedDate(d, lang, { year: "numeric", month: "short", day: "numeric" });
  const appointmentRef = appointmentNumber ? ` (${appointmentNumber})` : "";
  const greeting = t("email.greeting", lang, { name: patientFirstName || t("label.member", lang) });
  const introBody = t("invoice.email_intro", lang, { appointmentRef, providerName });
  const normalizedStatus = (invoiceStatus || "due").toLowerCase();
  const statusKey =
    normalizedStatus === "paid" || normalizedStatus === "overdue" || normalizedStatus === "refunded" || normalizedStatus === "cancelled" || normalizedStatus === "void"
      ? normalizedStatus
      : "due";
  const statusLine = normalizedStatus === "paid"
    ? t("invoice.payment_received", lang)
    : t("invoice.payment_due_by", lang, { date: fmtDate(dueDate) });

  const subject = `${t("invoice.title", lang)} ${invoiceNumber}${appointmentRef} — GoldenLife`;
  const heading = `${t("invoice.title", lang)} #${invoiceNumber}`;
  const html = renderEvent({
    lang,
    headingKey: "invoice.title",
    heading,
    intro: `${greeting} ${introBody}`,
    details: [
      { label: t("label.invoice_number", lang), value: invoiceNumber },
      ...(appointmentNumber ? [{ label: t("label.appointment_reference", lang), value: appointmentNumber }] : []),
      { label: t("label.provider", lang), value: providerName },
      { label: t("label.service", lang), value: serviceDescription },
      { label: t("label.issue_date", lang), value: fmtDate(issueDate) },
      { label: t("label.due_date", lang), value: fmtDate(dueDate) },
      { label: t("label.total_amount", lang), value: formattedTotal },
      { label: t("label.status", lang), value: t(`invoice.status.${statusKey}`, lang) },
    ],
    notes: [statusLine, t("invoice.view_in_dashboard", lang)],
  });
  const text = [
    greeting,
    "",
    introBody,
    "",
    `${t("label.invoice_number", lang)}: ${invoiceNumber}`,
    ...(appointmentNumber ? [`${t("label.appointment_reference", lang)}: ${appointmentNumber}`] : []),
    `${t("label.provider", lang)}: ${providerName}`,
    `${t("label.service", lang)}: ${serviceDescription}`,
    `${t("label.total_amount", lang)}: ${formattedTotal}`,
    `${t("label.status", lang)}: ${t(`invoice.status.${statusKey}`, lang)}`,
    "",
    statusLine,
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
  if (booking.invoiceGenerated) {
    return { created: false, reason: "already_generated" };
  }

  const appointment = await storage.getAppointmentWithDetails(booking.id);
  if (!appointment) {
    return { created: false, reason: "appointment_details_not_found" };
  }

  const payment = await storage.getPaymentByAppointment(booking.id);
  const invoiceStatus = ["paid", "partially_refunded", "refunded", "disputed"].includes(String(payment?.status))
    ? "paid"
    : "due";

  // Resolve currency from the immutable appointment snapshot, then country/provider
  // fallback so Hungarian/Iranian invoices never default to USD ($).
  const _countryForCurrency = String(
    (booking as any).countryCode
      || (appointment.provider as any)?.countryCode
      || "",
  ).toUpperCase();
  const invoiceCurrency =
    (booking as any).bookingCurrency
    || (booking as any).booking_currency
    || (booking as any).displayCurrency
    || (booking as any).display_currency
    || payment?.displayCurrency
    || payment?.currency
    || (appointment.provider as any)?.currency
    || (_countryForCurrency === "IR" ? "IRR" : _countryForCurrency === "HU" ? "HUF" : "USD");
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

  // `totalAmount`, `taxAmount`, and pricingBreakdown are booking-time values.
  // Never load the current service, tax settings, or pricing rules here.
  const _snapshotDisplayAmt = (booking as any).displayAmount || (booking as any).display_amount;
  const _snapshotRate = (booking as any).exchangeRateUsed || (booking as any).exchange_rate_used;
  const _exchangeRate = _snapshotRate ? Number(_snapshotRate) : 1;

  const invoiceNumber = `INV-${Date.now()}-${booking.id.slice(0, 4)}`.toUpperCase();
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 7);

  const pricingSnapshot = ((booking as any).pricingBreakdown
    || (booking as any).pricing_breakdown
    || {}) as Record<string, any>;
  const roundInvoice = (value: number) => roundCurrencyAmount(value, invoiceCurrency);
  const invoiceDisplayTotal = _snapshotDisplayAmt
    ? String(roundInvoice(Number(_snapshotDisplayAmt)))
    : String(roundInvoice(Number(booking.totalAmount || pricingSnapshot.patientPayable || pricingSnapshot.total || 0)));
  const snapshotTax = Number(
    (booking as any).taxAmount
    ?? (booking as any).tax_amount
    ?? pricingSnapshot.tax
    ?? 0,
  );
  const taxAmount = String(roundInvoice(snapshotTax));
  const subtotal = String(roundInvoice(Math.max(0, Number(invoiceDisplayTotal) - snapshotTax)));

  let invoice;
  try {
    invoice = await storage.createInvoice(
      {
        appointmentId: booking.id,
        patientId: booking.patientId,
        providerId: booking.providerId,
        invoiceNumber,
        dueDate,
        subtotal,
        taxAmount,
        totalAmount: invoiceDisplayTotal,
        status: invoiceStatus,
        currency: invoiceCurrency,
        countryCode: (booking as any).countryCode || "HU",
      } as any,
      [
        {
          invoiceId: "",
          description: localizedServiceDescription,
          quantity: 1,
          unitPrice: invoiceDisplayTotal,
          totalPrice: invoiceDisplayTotal,
          practitionerId: null,
        },
      ],
    );
  } catch (error: any) {
    // invoice.appointment_id is unique, so concurrent completion/payment/admin
    // triggers cannot create two invoices. Treat that race as an idempotent hit.
    const pgCode = error?.code ?? error?.cause?.code;
    if (pgCode === "23505") {
      const existing = await storage.getInvoiceByAppointment(booking.id);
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

  if (resend && appointment.patient?.email) {
    try {
      const lang = invoiceLang;
      const invoiceWithRef = {
        ...invoice,
        appointmentNumber: (booking as any).appointmentNumber || null,
        languagePreference: lang,
      };
      const template = await loadInvoiceTemplate();
      // Convert wallet amount (stored in USD) to the invoice display currency
      // using the same exchange rate snapshotted at booking time.
      const _rawWalletUSD = Number((booking as any).walletAmountUsed ?? 0);
      const _walletDisplay = _rawWalletUSD > 0
        ? String(roundInvoice(_rawWalletUSD * _exchangeRate))
        : String(roundInvoice(0));
      const enrichedInvoiceRef = {
        ...invoiceWithRef,
        serviceSubtotal: (booking as any).serviceSubtotal ?? (booking as any).service_subtotal ?? null,
        platformFee: (booking as any).platformFeeAmount ?? "0.00",
        paymentSurcharge: (booking as any).paymentSurchargeAmount ?? (booking as any).payment_surcharge_amount ?? "0.00",
        serviceTaxRate: (booking as any).serviceTaxRate ?? "0.00",
        serviceTaxAmount: (booking as any).serviceTaxAmount ?? "0.00",
        platformTaxRate: (booking as any).platformTaxRate ?? "0.00",
        platformTaxAmount: (booking as any).platformTaxAmount ?? "0.00",
        promoDiscount: (booking as any).promoDiscount ?? "0.00",
        promoCode: (booking as any).promoCode ?? null,
        packageDiscountAmount: (booking as any).packageDiscountAmount ?? "0.00",
        membershipLabel: (booking as any).packageIdUsed
          ? t("invoice.member_discount", lang)
          : null,
        walletAmountUsed: _walletDisplay,
        appointmentDate: booking.date ?? null,
        visitType: booking.visitType ?? null,
      };
      const pdfBuffer = await generateInvoicePDF(enrichedInvoiceRef, appointment.patient, appointment.provider, [
        {
          description: localizedServiceDescription,
          quantity: 1,
          unitPrice: invoiceDisplayTotal,
          totalPrice: invoiceDisplayTotal,
        },
      ], { template, lang });

      const providerName =
        (appointment.provider as any)?.businessName
        || (appointment.provider as any)?.clinicName
        || [appointment.provider?.user?.firstName, appointment.provider?.user?.lastName].filter(Boolean).join(" ").trim()
        || t("invoice.provider_fallback", lang);

      const emailPayload = buildInvoiceEmailPayload({
        lang,
        invoiceNumber,
        appointmentNumber: (booking as any).appointmentNumber || null,
        patientFirstName: localizeDisplayName(appointment.patient.firstName, lang),
        providerName: localizeDisplayName(providerName, lang),
        serviceDescription: localizedServiceDescription,
        issueDate: invoice.issueDate || new Date(),
        dueDate: invoice.dueDate,
        formattedTotal: formatCurrencyAmount(Number(invoiceDisplayTotal), invoiceCurrency),
        invoiceStatus,
      });

      await resend.emails.send({
        from: FROM_EMAIL,
        to: appointment.patient.email,
        subject: emailPayload.subject,
        html: emailPayload.html,
        text: emailPayload.text,
        attachments: [
          {
            filename: `invoice-${invoiceNumber}.pdf`,
            content: pdfBuffer,
          },
        ],
      });
    } catch (mailErr) {
      console.error("[invoice-helper] failed to send invoice email:", mailErr);
    }
  }

  return { created: true, invoiceId: invoice.id, invoiceNumber };
}
