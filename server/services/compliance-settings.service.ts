import { pool } from "../db";
import {
  sanitizeExternalUrl,
  type ComplianceCountryCode,
  type CookieConsentMode,
} from "../../shared/legal-compliance";

export interface ComplianceCountrySettings {
  country_code: ComplianceCountryCode;
  display_name: string;
  default_language: "hu" | "fa";
  regulatory_framework: string;
  legal_entity_name: string;
  legal_address: string | null;
  registration_number: string | null;
  dpo_name: string | null;
  privacy_email: string | null;
  support_email: string | null;
  contact_phone: string | null;
  supervisory_authority_name: string | null;
  supervisory_authority_url: string | null;
  data_residency_region: string | null;
  cross_border_transfer_note: string | null;
  minimum_legal_age: number;
  cookie_consent_mode: CookieConsentMode;
  cookie_banner_enabled: boolean;
  requires_explicit_health_consent: boolean;
  require_guardian_for_minors: boolean;
  deletion_request_sla_days: number;
  export_request_sla_days: number;
  retain_medical_records_years: number;
  retain_invoices_years: number;
  retain_appointments_years: number;
  retain_audit_logs_days: number;
  retain_notifications_days: number;
  retain_system_events_days: number;
  inactive_account_cleanup_days: number | null;
  deleted_account_grace_days: number;
  additional_notes: string | null;
  updated_by: string | null;
  updated_at: string;
}

const DEFAULT_COUNTRY_SETTINGS: Record<ComplianceCountryCode, Omit<ComplianceCountrySettings, "updated_by" | "updated_at">> = {
  HU: {
    country_code: "HU",
    display_name: "Hungary",
    default_language: "hu",
    regulatory_framework: "EU GDPR (2016/679), Hungarian Act CXII of 2011 (Infotv.), and Act XLVII of 1997 on Health Data",
    legal_entity_name: "Golden Life",
    legal_address: "Hungary, 3060 Pásztó, Semmelweis utca 10",
    registration_number: null,
    dpo_name: null,
    privacy_email: "Info@GoldenLife.Health",
    support_email: "Admin@GoldenLife.Health",
    contact_phone: "+36702370103",
    supervisory_authority_name: "NAIH — Nemzeti Adatvédelmi és Információszabadság Hatóság",
    supervisory_authority_url: "https://naih.hu",
    data_residency_region: "EU / EEA",
    cross_border_transfer_note: "Transfers outside the EEA follow GDPR Chapter V safeguards and Standard Contractual Clauses (SCCs).",
    minimum_legal_age: 18,
    cookie_consent_mode: "opt_in",
    cookie_banner_enabled: true,
    requires_explicit_health_consent: true,
    require_guardian_for_minors: true,
    deletion_request_sla_days: 30,
    export_request_sla_days: 30,
    retain_medical_records_years: 30,
    retain_invoices_years: 8,
    retain_appointments_years: 5,
    retain_audit_logs_days: Number(process.env.RETAIN_AUDIT_LOGS_DAYS || 365),
    retain_notifications_days: Number(process.env.RETAIN_NOTIFICATIONS_DAYS || 90),
    retain_system_events_days: Number(process.env.RETAIN_SYSTEM_EVENTS_DAYS || 90),
    inactive_account_cleanup_days: null,
    deleted_account_grace_days: 30,
    additional_notes: "Healthcare documentation retention aligns with Hungarian statutory medical record archiving rules (30 years general, 50 years discharge summaries where applicable). Tax and accounting records are retained for 8 years.",
  },
  IR: {
    country_code: "IR",
    display_name: "Iran",
    default_language: "fa",
    regulatory_framework: "Iranian Electronic Commerce Act, Computer Crimes Act, and Ministry of Health Patient Privacy & Telemedicine Rules",
    legal_entity_name: "Golden Life Iran",
    legal_address: null,
    registration_number: null,
    dpo_name: null,
    privacy_email: "Info@GoldenLife.Health",
    support_email: "Admin@GoldenLife.Health",
    contact_phone: null,
    supervisory_authority_name: "Ministry of Health and Medical Education (MOHME) / Regulatory Authority",
    supervisory_authority_url: null,
    data_residency_region: "Regional / Compliant Hosting",
    cross_border_transfer_note: "Personal and health data for Iran-registered members is handled strictly in line with applicable local privacy and healthcare confidentiality requirements.",
    minimum_legal_age: 18,
    cookie_consent_mode: "opt_in",
    cookie_banner_enabled: true,
    requires_explicit_health_consent: true,
    require_guardian_for_minors: true,
    deletion_request_sla_days: 30,
    export_request_sla_days: 30,
    retain_medical_records_years: 10,
    retain_invoices_years: 10,
    retain_appointments_years: 5,
    retain_audit_logs_days: Number(process.env.RETAIN_AUDIT_LOGS_DAYS || 365),
    retain_notifications_days: Number(process.env.RETAIN_NOTIFICATIONS_DAYS || 90),
    retain_system_events_days: Number(process.env.RETAIN_SYSTEM_EVENTS_DAYS || 90),
    inactive_account_cleanup_days: null,
    deleted_account_grace_days: 30,
    additional_notes: "Financial and tax records are retained for 10 years. Update local entity registration, address, phone, and supervisory authority details before publishing Iran-specific notices.",
  },
};

let schemaPromise: Promise<void> | null = null;

export function ensureLegalAndComplianceSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      // 1. Add public_route column to legal_documents for explicit hyperlink/page mapping
      await pool.query(`ALTER TABLE legal_documents ADD COLUMN IF NOT EXISTS public_route TEXT`);

      // 2. Allow same slug per country (GLOBAL vs HU vs IR) instead of single global unique slug
      await pool.query(`DROP INDEX IF EXISTS uq_legal_documents_slug`);
      await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_legal_documents_slug_country
          ON legal_documents (slug, COALESCE(NULLIF(UPPER(country_code), ''), 'GLOBAL'))
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_legal_documents_country
          ON legal_documents (UPPER(COALESCE(country_code, 'GLOBAL')))
      `);

      // 3. Backfill public_route for existing rows where missing
      await pool.query(`
        UPDATE legal_documents
           SET public_route = CASE doc_type
             WHEN 'platform_terms' THEN '/terms'
             WHEN 'terms_of_service' THEN '/terms'
             WHEN 'privacy_policy' THEN '/privacy'
             WHEN 'data_processing_consent' THEN '/privacy'
             WHEN 'cookie_consent' THEN '/cookies'
             WHEN 'patient_agreement' THEN '/consent'
             WHEN 'telehealth_consent' THEN '/consent'
             WHEN 'telemedicine_consent' THEN '/consent'
             WHEN 'clinical_data_consent' THEN '/consent'
             WHEN 'patient_code_of_conduct' THEN '/consent'
             ELSE '/legal/' || slug
           END
         WHERE public_route IS NULL OR BTRIM(public_route) = ''
      `);

      // 4. Create country-specific compliance & data management settings table
      await pool.query(`
        CREATE TABLE IF NOT EXISTS compliance_country_settings (
          country_code                     TEXT PRIMARY KEY,
          display_name                     TEXT NOT NULL,
          default_language                 TEXT NOT NULL DEFAULT 'en',
          regulatory_framework             TEXT NOT NULL,
          legal_entity_name                TEXT NOT NULL,
          legal_address                    TEXT,
          registration_number              TEXT,
          dpo_name                         TEXT,
          privacy_email                    TEXT,
          support_email                    TEXT,
          contact_phone                    TEXT,
          supervisory_authority_name       TEXT,
          supervisory_authority_url        TEXT,
          data_residency_region            TEXT,
          cross_border_transfer_note       TEXT,
          minimum_legal_age                INT NOT NULL DEFAULT 18,
          cookie_consent_mode              TEXT NOT NULL DEFAULT 'opt_in',
          cookie_banner_enabled            BOOLEAN NOT NULL DEFAULT TRUE,
          requires_explicit_health_consent BOOLEAN NOT NULL DEFAULT TRUE,
          require_guardian_for_minors      BOOLEAN NOT NULL DEFAULT TRUE,
          deletion_request_sla_days        INT NOT NULL DEFAULT 30,
          export_request_sla_days          INT NOT NULL DEFAULT 30,
          retain_medical_records_years     INT NOT NULL DEFAULT 10,
          retain_invoices_years            INT NOT NULL DEFAULT 8,
          retain_appointments_years        INT NOT NULL DEFAULT 5,
          retain_audit_logs_days           INT NOT NULL DEFAULT 365,
          retain_notifications_days        INT NOT NULL DEFAULT 90,
          retain_system_events_days        INT NOT NULL DEFAULT 90,
          inactive_account_cleanup_days    INT,
          deleted_account_grace_days       INT NOT NULL DEFAULT 30,
          additional_notes                 TEXT,
          updated_by                       VARCHAR REFERENCES users(id) ON DELETE SET NULL,
          updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      for (const seed of Object.values(DEFAULT_COUNTRY_SETTINGS)) {
        await pool.query(
          `INSERT INTO compliance_country_settings (
            country_code, display_name, default_language, regulatory_framework,
            legal_entity_name, legal_address, registration_number, dpo_name,
            privacy_email, support_email, contact_phone,
            supervisory_authority_name, supervisory_authority_url,
            data_residency_region, cross_border_transfer_note,
            minimum_legal_age, cookie_consent_mode, cookie_banner_enabled,
            requires_explicit_health_consent, require_guardian_for_minors,
            deletion_request_sla_days, export_request_sla_days,
            retain_medical_records_years, retain_invoices_years, retain_appointments_years,
            retain_audit_logs_days, retain_notifications_days, retain_system_events_days,
            inactive_account_cleanup_days, deleted_account_grace_days, additional_notes
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
            $16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31
          )
          ON CONFLICT (country_code) DO NOTHING`,
          [
            seed.country_code,
            seed.display_name,
            seed.default_language,
            seed.regulatory_framework,
            seed.legal_entity_name,
            seed.legal_address,
            seed.registration_number,
            seed.dpo_name,
            seed.privacy_email,
            seed.support_email,
            seed.contact_phone,
            seed.supervisory_authority_name,
            sanitizeExternalUrl(seed.supervisory_authority_url),
            seed.data_residency_region,
            seed.cross_border_transfer_note,
            seed.minimum_legal_age,
            seed.cookie_consent_mode,
            seed.cookie_banner_enabled,
            seed.requires_explicit_health_consent,
            seed.require_guardian_for_minors,
            seed.deletion_request_sla_days,
            seed.export_request_sla_days,
            seed.retain_medical_records_years,
            seed.retain_invoices_years,
            seed.retain_appointments_years,
            seed.retain_audit_logs_days,
            seed.retain_notifications_days,
            seed.retain_system_events_days,
            seed.inactive_account_cleanup_days,
            seed.deleted_account_grace_days,
            seed.additional_notes,
          ]
        );
      }
    })().catch((err) => {
      schemaPromise = null;
      console.error("[compliance-settings] schema init failed:", err.message);
      throw err;
    });
  }
  return schemaPromise;
}

export async function getAllComplianceCountrySettings(filterCountry?: ComplianceCountryCode | null): Promise<ComplianceCountrySettings[]> {
  await ensureLegalAndComplianceSchema();
  if (filterCountry) {
    const { rows } = await pool.query(
      `SELECT * FROM compliance_country_settings WHERE country_code = $1 ORDER BY country_code`,
      [filterCountry]
    );
    return rows as ComplianceCountrySettings[];
  }
  const { rows } = await pool.query(
    `SELECT * FROM compliance_country_settings ORDER BY CASE country_code WHEN 'HU' THEN 0 WHEN 'IR' THEN 1 ELSE 2 END, country_code`
  );
  return rows as ComplianceCountrySettings[];
}

export async function getComplianceCountrySettings(countryCode: ComplianceCountryCode): Promise<ComplianceCountrySettings> {
  await ensureLegalAndComplianceSchema();
  const { rows } = await pool.query(
    `SELECT * FROM compliance_country_settings WHERE country_code = $1 LIMIT 1`,
    [countryCode]
  );
  if (rows[0]) return rows[0] as ComplianceCountrySettings;
  return {
    ...DEFAULT_COUNTRY_SETTINGS[countryCode],
    updated_by: null,
    updated_at: new Date().toISOString(),
  };
}

export function toPublicCompliancePayload(row: ComplianceCountrySettings) {
  return {
    country_code: row.country_code,
    display_name: row.display_name,
    default_language: row.default_language,
    regulatory_framework: row.regulatory_framework,
    legal_entity_name: row.legal_entity_name,
    legal_address: row.legal_address,
    registration_number: row.registration_number,
    dpo_name: row.dpo_name,
    privacy_email: row.privacy_email,
    support_email: row.support_email,
    contact_phone: row.contact_phone,
    supervisory_authority_name: row.supervisory_authority_name,
    supervisory_authority_url: sanitizeExternalUrl(row.supervisory_authority_url),
    data_residency_region: row.data_residency_region,
    cross_border_transfer_note: row.cross_border_transfer_note,
    minimum_legal_age: row.minimum_legal_age,
    cookie_consent_mode: row.cookie_consent_mode,
    cookie_banner_enabled: row.cookie_banner_enabled,
    requires_explicit_health_consent: row.requires_explicit_health_consent,
    require_guardian_for_minors: row.require_guardian_for_minors,
    deletion_request_sla_days: row.deletion_request_sla_days,
    export_request_sla_days: row.export_request_sla_days,
    retention_summary: {
      medical_records_years: row.retain_medical_records_years,
      invoices_years: row.retain_invoices_years,
      appointments_years: row.retain_appointments_years,
      audit_logs_days: row.retain_audit_logs_days,
      notifications_days: row.retain_notifications_days,
      system_events_days: row.retain_system_events_days,
      deleted_account_grace_days: row.deleted_account_grace_days,
    },
    updated_at: row.updated_at,
  };
}
