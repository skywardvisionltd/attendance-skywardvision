# Skyward Vision Attendance Tracker — project plan

Internal Employee Management + QR-based Attendance portal for Skyward Vision. Single-admin tool:
the admin creates and manages everything; employees have no login accounts and exist only as records
with a QR credential.

## What it does

- Admin dashboard: employee records, departments, live attendance, reports and exports.
- Per-employee QR credential behind the scanner's check-in / check-out flow.
- Unlisted public employee profile at `/p/[token]`, with an approved attendance summary the visitor
  can open and download.
- Revocable public employee directory at `/directory/[token]`: cards, search, department filters and
  links through to profiles.
- Branded CR80 employee cards and profile documents, on screen and as PDFs.
- An audit trail of every action that changed a credential, an attendance fact or a publication.
- No marketing landing page: `/` goes to login when signed out, dashboard when signed in.

Explicitly out of scope: leave, payroll, loans, expenses, recruitment, performance, any HRMS
expansion. No email/OTP/verification/magic-link flows — admin auth is password-based with secure
hashing.

## Stack

Next.js (App Router) + TypeScript + Tailwind v4 · Neon PostgreSQL (project `restless-leaf-71259411`,
org `org-twilight-union-36452097`, `aws-us-east-1`) · Drizzle ORM + Drizzle Kit · Lucide icons.
Forbidden: Bolt Cloud, Supabase, Firebase, self-managed Postgres.

Time is stored UTC and rendered in the company timezone (`company_settings.timezone`, default
`Asia/Karachi`).

## Data model

| Table | Purpose |
| --- | --- |
| `admins` | Single-admin login: email + username, scrypt password hash, name, last login, session version. |
| `company_settings` | Singleton row (`id = 1`): company name, timezone, standard check-in/out, late grace, working days. |
| `departments` | Named teams with an active flag; the source of truth for an employee's department. |
| `employees` | Employee record: code, name, department, designation, contact, photo link, hire date, status. No sharing columns — that is the profile's business. |
| `qr_credentials` | Rotable QR credential per employee, sealed (hash + AES-256-GCM); one live row per employee. |
| `attendance_sessions` | One employee per company work date: check-in, check-out, duration, lateness judged at the time, how it was recorded, who corrected it. |
| `attendance_events` | Immutable check-in / check-out history, UTC, linked to the session, credential and admin behind it. |
| `audit_entries` | Who did what to which record, with a reason where one applies. Never contains a secret. |
| `share_tokens` | Issued public links (profile or directory), sealed the same way credentials are; live while unrevoked. |
| `employee_public_profiles` | Approved biography/skills/links, the per-field visibility map, publication state, directory opt-in, card QR choice, optional gate password, active link. |
| `directory_settings` | Singleton: the directory switch, its link, password and description. |

`docs/database-schema.md` documents every column, index and migration.

## Phases

### Phase 1 — Foundation, schema, docs · done

- Next.js + TypeScript + Tailwind scaffold merged with the Neon artifacts from `neon init`.
- Design tokens (white / navy / cyan / ink, Inter) in `src/app/globals.css`.
- Drizzle schema, client, config and migration tooling (`src/db/*`, `drizzle.config.ts`,
  `scripts/migrate.ts`, `drizzle/`).
- Migration applied to the real Neon branch; all five tables verified live and empty.
- `PROJECT_PLAN.md` and `AGENTS.md` written so the plan lives in the repo, not only in chat.

### Phase 2 — Admin UI shell and all pages · done

- Auth layout: login page, HMAC-signed httpOnly session cookie, logout, route protection for
  `/dashboard/*` (`src/lib/session.ts`, `src/lib/auth.ts`). Per-`ip|email` login throttle and
  indistinguishable credential errors (`src/lib/login-throttle.ts`).
- Admin bootstrap via `npm run admin:create` (scrypt-hashed, no UI signup, no seeded credentials).
- App shell: grouped sidebar with collapse and a mobile drawer, company clock, admin footer,
  signed-out redirect at `/`. Supplied brand assets rendered through `components/brand/brand.tsx`.
- Design system: tokens in `src/app/globals.css` and a `src/components/ui/` primitive kit consumed by
  every page — no one-off hex values.
- Pages: overview, employees (list / add / detail / edit with search, filters, sorting, pagination
  and confirm-before-deactivate), attendance, reports, departments and settings. Every figure comes
  from a live query; empty states are real.
- Server Actions for writes, Zod validation, duplicate-code and bad-credential errors inline.
- Schema: `0001_next_mauler.sql` adds `departments`, the attendance-preference columns on
  `company_settings`, and `employees.department_id` (FK + index) with a backfill from the legacy
  free-text column. Additive only — no table dropped, no employee deleted.
- Next 16 Cache Components: request-time work wrapped in `<Suspense>`, `await connection()` in
  session reads, `export const instant = false` on auth-gated segments, and `requireAdmin()` inside
  each data-reading segment because it renders concurrently with the layout.
- Docs: `README.md` rewritten plus `docs/architecture.md`, `docs/database-schema.md`,
  `docs/folder-structure.md`, `docs/phase-roadmap.md`.
- Still deliberately omitted: the QR scanner and any flow that writes `attendance_events`, exports,
  public profiles and the audit log. Attendance and reports read the events table today, so they
  show whatever is genuinely recorded.

### Phase 3 — Real QR, attendance, and database wiring · done

- QR generation per employee from `qr_credentials`, rotation and revocation; the scanned secret is
  hashed for lookup and kept sealed, never in the clear.
- `/dashboard/scanner`: camera decode plus manual search, with explicit check-in / check-out that
  writes `attendance_sessions` and the `attendance_events` behind them. Corrections append a
  superseding event rather than rewriting history.
- Day/period attendance calculations from sessions in the company timezone; the attendance, reports
  and overview figures all read that data.
- CSV, XLSX and PDF exports of the reports dataset and of one employee's window.
- `admins.username` + `session_version` (a password change signs every device out), admin account
  screen, and the `audit_entries` trail.
- Schema: `0002_phase3_credentials.sql`, `0003_phase3_qr_secrets.sql`.

### Phase 4 — Public profiles, directory, cards, exports · done

- `/p/[token]` unlisted profile, `/p/[token]/attendance` the approved aggregate summary (plus its
  PDF), and `/directory/[token]` with search and department filters, every surface `noindex` and
  headed by an Admin dashboard button.
- `src/server/public-profile.ts` is the only projection a public page may render, so an unapproved
  or private field cannot reach a visitor by accident.
- Branded CR80 employee cards (`/dashboard/employees/[id]/card` and its PDF) and internal / public
  profile documents.
- Admin controls: per-employee publish, unpublish, generate and revoke the link, gate password,
  visibility map, directory opt-in; roster-wide screens at `/dashboard/public-profiles` and
  `/dashboard/directory`.
- Sharing state moved out of `company_settings` / `employees` into `share_tokens`,
  `employee_public_profiles` and `directory_settings` (`0004`, `0005`).
- Public pages, admin screens, PDF bytes, every screen at eight widths and the click-through all
  verified against the real Neon branch; `docs/phase-roadmap.md` says what each suite asserts.

### Phase 4 close — security, privacy, audit trail, production readiness · done

The completion module for Phase 4, not a fifth product area.

- Every administrative write is recorded in `audit_entries` through one writer, in the same statement
  as the change it describes; the trail is append-only and its metadata is sanitised before it lands.
- `/dashboard/audit-logs` and `/dashboard/audit-logs/[id]` put the trail on screen: outcome stats,
  six filters, table and mobile cards, 25 events a page, and a CSV export of the filtered view that
  records the download itself.
- Authorisation was closed at the one place it raced (the employee attendance-history segment read
  data outside the page's own `requireAdmin()`), and now sits inside every operation that touches
  sensitive data rather than in a layout a streamed child can outrun.
- Tokens, seals, revocation, headers, the shared-password gates and the public-field allowlist are
  asserted against the running app by `scripts/_qa_security_probes.mts`; the record of what was
  proven and what was not is `docs/security-guidelines.md`.
- `src/server/log.ts` separates operational logging from the audit record; no external monitoring
  provider is configured.
- Responsiveness is measured at 360/375/390/430/768/1024/1280/1440 and WCAG 2.2 AA in the browser by
  two headless-Chrome suites; the palette moved where contrast failed rather than the other way
  round. `docs/testing-checklist.md` lists every suite and its latest result.
- `docs/deployment.md` is the procedure, with the build and cold-request numbers measured locally —
  the application is prepared for deployment and has **not** been published.

### Phase 5 — not planned

Object storage for photographs, deployment performed rather than prepared, log retention. Nothing
current blocks on it.

## Working agreement

One phase per implementation prompt, then stop. Close-outs report completed work, affected files,
database changes, tests actually run, unresolved issues, and what the next phase can rely on. No
fake data, no dead buttons, no scope creep.
