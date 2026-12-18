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
- All onboarding pages (registration, verify-email, login, forgot-password) are fully covered for en/hu/fa; user confirmed translation work is acceptable.
- Consent records save the language the user was actually viewing during registration (previously hardcoded to `"en"`); change implemented and confirmed.

## Open questions & assumptions

- Assumption: translation audit coverage is complete across all onboarding pages; no unresolved translation issues flagged.