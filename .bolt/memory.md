# Project memory

## Product intent & audience

- Onboarding/registration flow (sign-up, verify-email, login, forgot-password) is a core focus; multilingual support (English, Hungarian, Persian) is an explicit requirement — every visible word must translate.
- App involves roles: "Member" and "Healthcare Provider"; providers get a workspace panel with onboarding checklist items.
- Registration includes referral badges with wallet bonuses and consent collection; appointment-related features exist (wallet bonus on first appointment).

## Brand personality & voice

- Not yet inferred beyond standard product UI tone.

## Visual design & UX direction

- Registration UI includes role selection buttons, a provider workspace panel with checklist items, show/hide password toggles, referral badge, and consent error messaging.

## Decisions, constraints & rationale

- Translation structure: per-language locale files with an `auth` block; keys shared across en/hu/fa. Email-format placeholders (e.g., `@`) are intentionally left untranslated.
- Fix pattern established: audit pages for hardcoded strings → replace with translation keys → add keys to all locale files in matching placement → validate with build.
- All onboarding pages (registration, verify-email) are currently fully covered for en/hu/fa; verify-email needed no changes.

## Open questions & assumptions

- Consent records are saved with `language: "en"` regardless of the locale the user actually viewed; flagged to user, awaiting decision on whether to record the actual consent-text language/version.
- Possible remaining untranslated strings on login/forgot-password pages were checked and none found; assumption is audit coverage is complete.