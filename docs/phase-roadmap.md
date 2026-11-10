# Phase roadmap

One phase per implementation prompt, then stop. Nothing here is "done" until its data flow has been
exercised end to end against the real Neon branch.

## Phase 1 — Foundation · done

Scaffold, design tokens, Drizzle schema and the first migration applied to Neon.

- Next.js 16 + TypeScript + Tailwind v4 wired to the branch created by `neon init`.
- `src/db/schema.ts` with `admins`, `company_settings`, `employees`, `qr_credentials`,
  `attendance_events` (`0000_hot_alex_wilder.sql`), verified live and empty.
- `src/lib/password.ts` (scrypt), `src/lib/session.ts` (HMAC httpOnly cookie), `src/lib/auth.ts`.
- Login page + `npm run admin:create`, `/dashboard/*` protected, `/` bounce.
- `PROJECT_PLAN.md`, `AGENTS.md`.

## Phase 2 — Admin surface · done

Everything an admin can see and change, on real queries, with no placeholder data.

- **Schema** `0001_next_mauler.sql`: `departments` table, attendance-preference columns on
  `company_settings`, `employees.department_id` FK + index, backfill of department names from the
  legacy free-text column. Additive only — nothing dropped or renamed.
- **Brand**: the supplied `SKYWARD_LOGO.svg` / `SKYWARD_LOGO_ICON.svg` served through
  `components/brand/brand.tsx` and `app/icon.svg`; no generated or redrawn logo.
- **Shell**: grouped sidebar (MAIN / MANAGEMENT), collapse toggle, mobile drawer, sticky topbar with
  the company clock, admin footer with a working sign-out.
- **UI kit**: `components/ui/` — button, card, badge, table, field, dialog, menu, pagination, stat,
  states, filter controls, avatar, page.
- **Overview**: greeting, six database-backed stats, attendance and roster sections, real empty
  states, quick actions that all navigate somewhere.
- **Employees**: list with search / status / department filters / sorting / pagination, mobile cards,
  add + edit forms (Zod, unique-code check, normalised email), detail page with identity header,
  live "today" status from `attendance_events`, history, and activate/deactivate behind a confirm
  dialog. No destructive delete — that arrived with the owner's November 2026 authorisation below.
- **Departments**: create, search, rename, activate/deactivate, live employee counts that link
  through to the filtered roster.
- **Attendance** and **Reports**: date-range presets + custom window, employee / department / status
  filters, totals, session table on desktop and cards on mobile, daily and departmental rollups.
- **Settings**: company name, IANA timezone, standard check-in/out, late grace, working days — one
  submit that upserts the singleton row and only reports success after the write.
- **Auth hardening**: per-`ip|email` login throttle, indistinguishable credential errors, session
  expiry, and `requireAdmin()` inside every data-reading segment (the layout check alone raced the
  segment and streamed rows to signed-out clients).
- **Docs**: `README.md` rewritten plus `docs/architecture.md`, `docs/database-schema.md`,
  `docs/folder-structure.md`, `docs/phase-roadmap.md`.

Deliberately **not** in Phase 2: the QR scanner, any flow that writes `attendance_events`, exports,
public profiles, audit log.

## Phase 3 — QR and real attendance · done

Attendance stopped being a read-only projection and became something the portal records.

- **Schema** `0002_phase3_credentials.sql` + `0003_phase3_qr_secrets.sql`: `attendance_sessions`
  (one employee per company work date, unique on `(employee_id, work_date)`) and `audit_entries`;
  `session_id`, `admin_id`, `corrects_event_id`, `reason` on `attendance_events`; `admins.username`
  and `session_version`; the plaintext `qr_credentials.token` dropped and replaced by a hash plus
  an AES-256-GCM sealed copy, with a partial unique index guaranteeing one live credential per
  employee. Historical events were backfilled into sessions in the same migration, so nobody's
  recorded history moved.
- **Credentials**: `src/lib/qr-secret.ts` (256-bit tokens, hashed for lookup, sealed under
  `QR_CREDENTIAL_KEY` so the same QR can be redrawn), `scripts/ensure-qr-key.ts` / `npm run qr:key`,
  QR payload `skyward-attendance:v1:<token>` rendered as a real QR (`src/lib/qr-art.ts`) and served
  from `/api/employees/[id]/qr`. Rotate and revoke from the employee record, each writing an audit
  row then and a log line now.
- **Scanner**: `/dashboard/scanner` — camera decode with `jsqr`, plus a manual search
  (`/api/employees/search`) for the kiosk-without-a-camera case. Check-in and check-out are explicit
  button presses; a scan alone records nothing. Rejection messages distinguish an unknown code, a
  revoked credential, and a person already checked in.
- **Sessions**: the check-in flow writes one `attendance_sessions` row and the events behind it;
  `late` is judged at check-in against the settings of that moment. Corrections never mutate history
  — they append a superseding event with `corrects_event_id` and a reason, and stamp the session.
- **Attendance pages** now read sessions: day view, per-employee history, exceptions, and the
  overview's live figures all come from that table.
- **Exports**: CSV, XLSX and PDF of the reports dataset and of one employee's window
  (`src/server/exports/`, `src/app/dashboard/reports/export`, `.../attendance/employees/[id]/export`).
- **Auth**: sign-in by email with a `session_version` in the seal, so changing the password signs
  every device out; admin account screen at `/dashboard/settings/account`.
- **Verified against Neon**: `scripts/_test_qr.mts`, `_test_attendance.mts`, `_test_exports.mts`,
  `_test_daily.mts`, `_test_employee_history.mts`, `_test_reports.mts`, `_test_account.mts`,
  `_test_departments_settings.mts`.

## Phase 4 — Sharing, cards, public directory · done

The unlisted, admin-approved public surface, plus the printed artefacts.

- **Schema** `0004_young_blue_blade.sql`: `share_tokens`, `employee_public_profiles`,
  `directory_settings` with the `share_kind` and `public_profile_status` enums.
  `0005_square_the_professor.sql` then dropped the four first-pass sharing columns
  (`company_settings.public_directory_*`, `employees.public_profile_*`) that nothing had ever read
  — sharing state now lives only in the tables designed for it.
- **Share secrets**: `src/lib/share-secret.ts` mirrors the credential design (256-bit token, hash
  for lookup, sealed copy under `SHARE_TOKEN_KEY` so an admin can re-copy an existing link);
  `scripts/ensure-share-key.ts` / `npm run share:key`. A profile token and an attendance QR are two
  different systems with two different keys — neither page consults the other.
- **Server layer**: `src/server/profiles.ts` (profile rows, per-field visibility map, publish /
  unpublish / revoke / regenerate, each writing to the audit trail then in place),
  `src/server/directory.ts` (the singleton switch, its link and password),
  `src/server/public-profile.ts` (the approved-fields DTO a public
  page is allowed to render), `src/server/share-links.ts` (resolve a token, verify a gate password),
  `src/lib/share-access.ts` (the `sv_share` grant cookie, 8 hours, HMAC-sealed, per-link throttle).
- **Public pages**: `/p/[token]` profile, `/p/[token]/attendance` the approved aggregate summary
  (days present, hours worked, periods — no timestamps, no day-by-day log), and
  `/directory/[token]` with search, department filters and cards that link through to profiles.
  Every one of them carries the "Admin dashboard" button in the header, is `noindex`, and answers a
  dead address with one indistinguishable "This link no longer opens" panel at status 200 — under
  Cache Components a streamed not-found shell left a visitor without JavaScript staring at a blank
  page.
- **Admin screens**: `/dashboard/public-profiles` (roster-wide publish / revoke / listing controls)
  and `/dashboard/directory` (the switch, the link, its password, a live preview of what a visitor
  would see), plus the Public Profile section on the employee record: text form, visibility form,
  password, share panel with copy, publish / unpublish / revoke behind confirm sheets.
- **Cards and documents**: `/dashboard/employees/[id]/card` and `card-export` (CR80 54×85.6 mm,
  real PDF geometry, QR either the attendance credential or — when the admin ticks it — the profile
  link), `profile-export?scope=internal|public` and `/p/[token]/attendance/export` — pdfkit +
  svg-to-pdfkit in `src/server/exports/{card,profile-document,document,photo,builders}.ts`. The
  public scope builds only from the approved-fields DTO, so an internal email or employee code
  cannot reach a public document by accident.
- **Audit trail**: `profile.*`, `directory.*`, `account.*`, `qr.*` and `attendance.*` rows —
  including `profile.hidden_on_deactivation`, so deactivating an employee also closes their public
  page. No token, hash, ciphertext or biography in any of them.
- **Verified against Neon**: `scripts/_qa_public_pages.mts` (HTTP: visibility matrix, gates,
  revocation, robots, header), `scripts/_qa_admin_screens.mts` (the admin HTML),
  `scripts/_qa_phase4_docs.mts` (assertions on the uncompressed text and geometry of the four
  PDFs), `scripts/_qa_viewports.mts` (headless Chrome at the eight widths the brief names, overflow
  measured, screenshots in `.qa/render`) and `scripts/_qa_click_through.mts` (checks driven through
  the real DOM over CDP: typed text, ticked boxes, confirm sheets, the badge, then what Neon and the
  audit trail recorded).

Gaps Phase 4 leaves, stated plainly: photo uploads still go through `employees.photo_url` as an https
link rather than object storage, and a closed share link answers 200 instead of 404 by design. The
third gap it names — no admin page over `audit_entries` — was closed in the phase close-out below,
and that page was removed again in November 2026 with the whole feature (§ "Activity History removed").

## Phase 4 close — security, privacy, the audit screen, production readiness · done

The completion module: the trail became a screen, the assumptions became measurements, and the
deployment became a procedure. The two bullets below describe what that phase built; the trail and the
screen were removed in November 2026 (§ "Activity History removed"), and the text stays because it is
the record of what happened, not a description of what runs.

- **Audit trail**: `audit_entries` gained `category` and `outcome` as two enum types in
  `0006_phase5_audit_history.sql`, alongside the `entity_type`, `entity_id`, `summary`, `details` and
  `created_at` it already had, plus the three indexes the screen then queried through; every
  administrative write in `src/server/actions/*` and `src/server/*` recorded one row through the single
  writer `recordAudit()`, in one CTE with the business write it described because the Neon HTTP driver
  cannot span statements in a transaction.
- **The screen**: `/dashboard/audit-logs` — outcome stats, six filters, the six-column table with
  mobile cards beneath `sm`, 25 events a page, a detail page per event with its sanitised metadata,
  and a CSV export of exactly the filtered view (capped at 5000 rows) that wrote an audit row about
  itself. `npm run db:studio` stopped being the only way to read the trail — until the trail and the
  screen were both removed, and it stopped being possible to read it at all.
- **Authorisation**: the last gap in the surface was the employee attendance-history segment, whose
  data read sat outside the page's own `requireAdmin()`; every sensitive operation now checks in the
  code that touches the data, not in a layout that a `<Suspense>` child can outrun.
- **Tokens and gates**: share links and QR credentials are 256-bit, hashed for lookup and sealed
  with AES-256-GCM under two different keys; a gate passphrase change invalidates the grant cookies
  that were minted under the old one, because the reference inside the seal carries the hash tail.
- **Headers and operational logging**: the header set ships from `next.config.ts` and is asserted
  against the running server by `_qa_security_probes.mts`; `src/server/log.ts` writes one JSON line
  per operational event with credential-shaped keys dropped before serialisation, and it is the only
  logging surface — no external monitoring provider is configured.
- **Measured, not claimed**: `scripts/_qa_viewports.mts` walks 16 screens plus the gate and the dead
  link at 360/375/390/430/768/1024/1280/1440; the new `scripts/_qa_accessibility.mts` audits the
  same screens for WCAG 2.2 AA in the browser (contrast from computed colours resolved through a
  canvas, names, targets, focus, Tab walks); `scripts/_qa_db_integrity.mts` answered 19 integrity
  questions in SQL against the live branch, and `scripts/_qa_regression.mts` ran the fourteen
  non-browser suites then in order — 305 assertions, 0 failures on that pass. Both counts are lower
  now: thirteen suites and 17 questions, because `scripts/_qa_phase5_audit.mts` and the two audit
  aggregates went with the feature. The face module has since added `scripts/_test_face_flow.mts`, so
  the runner is back to fourteen. `scripts/_measure_cold.mts` took the cold/warm numbers in
  `docs/deployment.md` §7 from a production build, where the same probe suite re-ran at 159 passes and
  1 skip.
- **What that testing changed in the design**: white text on the brand cyan measures 3.39:1 and the
  old `ink-faint` 3.03:1, both under the AA floor, so filled buttons, quiet helper copy and link
  text moved to darker tokens (`cyan-deep`, `cyan-press`, `ink-faint`) while cyan keeps its role as
  the accent for graphics and indicators. `docs/security-guidelines.md`, `docs/deployment.md` and
  `docs/testing-checklist.md` are the written record; `docs/audit-logging.md`, which was part of it
  then, has since been deleted and what stayed true of it moved into
  `docs/architecture.md` and `docs/security-guidelines.md`.

Gaps this close-out leaves, stated plainly: no object storage for photographs, one admin role with no
per-person permissions, no 2FA, a login throttle that lives in one process, and a deployment that is
prepared rather than performed. The gap it also names — no automatic audit retention — stopped being a
gap when the audit trail itself was removed; see below. Each remaining item is written up where it
belongs rather than glossed over.

## Owner-requested changes after Phase 4 (November 2026)

Nine changes, asked for in one pass. One of them withdrew a standing rule: the owner explicitly
authorised destructive actions that `AGENTS.md` had forbidden, so the rule was rewritten rather than
quietly ignored.

- **Delete an employee** — the roster menu → `deleteEmployeeAction` → `deleteEmployeePermanently()`.
  One transaction removes their attendance sessions and events, QR credentials, public profile,
  every slug they ever held and the live share-link row. It asks for the administrator password
  *and* the person's typed full name.
- **Delete a department** — `deleteDepartmentAction`. Only the department goes; the
  `ON DELETE SET NULL` key leaves every person alive and unassigned, which each screen now labels
  "Untitled" (`src/lib/department-label.ts`) instead of inventing a row to hold that.
- **Delete a reports window** — a "Delete this data" control beside the export links runs
  `deleteAttendanceBetween()` over the filtered dates: password-confirmed, capped at one year, and
  explicit that it clears the window company-wide rather than only the filtered people.
- **Reset the site** — a danger card on `/dashboard/settings` behind the password and the word
  `RESET`. `resetCompanyData()` empties the business tables and leaves `admins`, `company_settings`
  and `directory_settings` so there is still a way back in. When this was written it also left
  `audit_entries`, and that was the record of the call; the table was dropped in the pass below, so
  nothing records a reset any more. No harness runs it; that would empty the branch it is testing.
- **Charts that read themselves** — `activity-bars` and `breakdown-bars` are client components now.
  Hovering, focusing or tapping a bar opens that day's or group's own figures, every line taken from
  the rollup the query already returned.
- **The readable address is now *the* public URL** — `/employee/<slug>` is what the profile screen,
  the roster and the copy buttons offer first; `/p/<token>` stays valid underneath as the
  unguessable fallback.
- **A slug editor in place of "Generate new link"** — `/employee/` is fixed on the form and only the
  last segment is typed. A rename retires the old slug, which keeps forwarding, and a slug that has
  been used is never handed to someone else.
- **Password gates on the open addresses** — `/` and `/employee/<slug>` answer a set password with
  the same dialog the private link shows, backed by the same token row, the same hash and the same
  unlock cookie. One pass opens either entrance for eight hours; a locked entrance projects none of
  the person.
- **A 404 that explains itself** — `src/app/not-found.tsx` rewritten for both audiences (directory
  and admin sign-in), plus a new `src/app/global-error.tsx` for a failure inside the root layout,
  which no `error.tsx` can catch.

### Activity History removed (November 2026)

Also asked for by the owner, after the four deletes above. The feature was not broken; it was unwanted.
What went, and what is left:

- **Out of `src/`** — `/dashboard/audit-logs` with its `[id]` detail page and its `export` route,
  `src/components/audit/audit-filter-bar.tsx`, `src/lib/audit-filter-keys.ts`,
  `src/server/queries/audit.ts`, `src/server/audit.ts` and every `recordAudit(...)` call site, plus the
  sidebar entry that pointed at the page.
- **Out of the database** — `drizzle/0008_slow_sprite.sql`: `DROP TABLE "audit_entries" CASCADE` and
  the `audit_event_category` / `audit_event_outcome` types. Applied to the linked Neon branch with
  `npm run db:migrate`. Eleven tables remain; whatever rows the trail held are gone with it, and the
  honest record of that removal is the migration file and the `0008` row in
  [`database-schema.md`](database-schema.md).
- **Out of QA** — `scripts/_qa_phase5_audit.mts` and `scripts/_peek_audit.mts` deleted, and two audit
  aggregates dropped from `scripts/_qa_db_integrity.mts`: seventeen questions, not nineteen.
  `scripts/_qa_regression.mts` therefore runs thirteen non-browser suites, not fourteen — a count the
  face module restored when it added `scripts/_test_face_flow.mts`.
- **What is left is `src/server/log.ts` alone.** The security-shaped events that used to be rows are
  log lines now — `auth.login_failed`, `auth.login_blocked`, `qr.scan_rejected`, `share.unlock_failed`,
  `share.unlock_blocked`, `admin.confirm_failed` at warn; `qr.credential_issued`,
  `qr.credential_revoked` and `export.downloaded` at info. "Operational logging" in
  [`architecture.md`](architecture.md) lists what each carries and is the one place a log collector
  would be attached.
- **What was lost with it.** Nothing records a success any more: not a sign-in, an employee created, a
  profile published, a settings change, or a completed destructive action. After a delete there is no
  answer to who did it, when, or how much went. §5 and §12 of
  [`security-guidelines.md`](security-guidelines.md) say what that means in operational terms. This was
  a removal, not a switch — the writer, the table and the screen are gone, and nothing can be turned
  back on.

### Employees Monthly Record (November 2026)

The owner's paper register — `Monthly_Attendance_Records_Template.xlsx`, kept in `docs/reference/` — became a
report. It is deliberately not in `public/`: that sheet names thirteen real employees, and everything under
`public/` is served verbatim with no gate, so a copy there would put the roster at one guessable URL on the
deployed site. Nothing reads it at runtime — the workbook builder carries the colours and metrics it was
measured from. Reports now offers **Employees Monthly Record**, a page whose grid is the template's layout
(logo band, navy title strip, one column per real calendar date with the weekday under the number, the
people down the left) with IN | OUT tabs over it, month/year pickers that read the company timezone, a
detail panel per populated cell, a print stylesheet that puts the whole month on one landscape sheet,
and an `.xlsx` download whose two worksheets are named `IN` and `OUT`.

- It reads `employees` and `attendance_sessions` through the existing queries — earliest check-in and
  latest check-out per person per company day, bucketed by the stored `work_date`, never by a UTC
  date. An empty box stays empty; it is never labelled Absent. No table, column or shared query
  changed, and the report writes nothing.
- `src/lib/monthly-attendance-record.ts`, `src/server/reports/monthly-record.ts`,
  `src/server/exports/monthly-record-workbook.ts`, `src/components/reports/monthly-record-*`,
  `src/app/dashboard/reports/employees-monthly-record/`.
- QA: `_test_monthly_record`, `_test_monthly_record_http` and the sixth browser suite
  `_qa_monthly_print`, plus the register added to `_qa_accessibility`. The full list, with the numbers
  each run measured, is in [`testing-checklist.md`](testing-checklist.md).

## Phase 5 — if it ever happens

Object storage for photographs instead of pasted https links, deployment *performed* rather than
prepared (`APP_URL` behind a real domain, a backup cadence someone runs, log retention), and anything
the business asks for beyond attendance. Nothing in the current app blocks on it.

## Out of scope for all phases

Leave, payroll, loans, expenses, recruitment, performance, any HRMS expansion. Email, OTP,
verification and magic-link flows. Employee login accounts of any kind. Bolt Cloud, Supabase,
Firebase and self-managed Postgres.
