# Skyward Vision Attendance Tracker — project plan

Internal Employee Management + QR-based Attendance portal for Skyward Vision. Single-admin tool:
the admin creates and manages everything; employees have no login accounts and exist only as records
with a QR credential.

## What it does

- Admin dashboard: employee records, departments, live attendance, reports and exports.
- Per-employee QR credential behind the scanner's check-in / check-out flow. Check-in and check-out
  are two explicitly selected modes, and a scan opens a confirmation the administrator approves.
- Readable public employee profile at `/employee/[slug]`, with an approved attendance summary the
  visitor can open and download; the unlisted `/p/[token]` address still works alongside it.
- Public employee directory at `/`: cards with photograph, name, employee code, designation and
  department, search and department filters, each card opening the person's readable profile. The
  revocable `/directory/[token]` address remains for private or password-gated sharing.
- Branded CR80 employee cards and profile documents, on screen and as PDFs.
- `/` is the employee directory, not a marketing page; admins reach the dashboard from the header.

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
| `share_tokens` | Issued public links (profile or directory), sealed the same way credentials are; live while unrevoked. |
| `employee_public_profiles` | The per-field visibility map (`displayName`, `photograph`, `employeeCode`, `designation`, `department`, `email`, `phone`, `attendance`), publication state, directory opt-in, card QR choice, optional gate password, active link. The old free-text columns remain in the table, unread and unwritten. |
| `employee_slugs` | Name-based readable address per employee: one active slug, retired slugs kept so an old link redirects to the current one. |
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

### Improvement pass — open directory, scanner confirmation, readable profiles, cards · done

- `/` is the public employee directory; `/employee/[slug]` is the readable profile. Active employees
  are given a unique name-based slug, published and listed when they are created or reactivated; a
  rename rotates the slug and keeps the old address redirecting. Deactivation unpublishes and
  unlists. Password-protected profiles stayed off the open directory, and at the time did not answer
  at the slug route either; the pass below reopened both.
- The public profile shows only approved fields: photograph, name, employee code, designation,
  department, approved email/phone and an optional aggregate attendance summary. The free-text
  biography, skills and links sections were removed from every surface and admin form.
- The scanner has explicit CHECK-IN and CHECK-OUT tabs. A scan never writes anything: it opens a
  centred confirmation with the employee's photograph, details and current state, and only the
  APPROVE button for the selected mode can record. The server validates the QR credential and the
  requested action again, and the schema still refuses a duplicate check-in or an unpaired check-out.
- The digital card and CR80 PDF put a larger, centred logo in the header, drop the employment-status
  pill (it stays in the admin record), centre the code plate, and size the plate from the space the
  name and fields actually leave, so a long name or designation cannot overlap it.
- Schema: `0007_cold_galactus.sql` adds `employee_slugs`, backfills a slug for every existing
  employee, gives active employees a published+listed profile, and opens the directory. Additive;
  no employee, attendance or profile row was deleted.

### Owner-requested pass — destructive actions, gates on open addresses, live charts · done

Nine changes asked for in one pass. In giving them the owner withdrew the standing rule that no
employee, attendance record or database reset may ever be destroyed; `AGENTS.md` carries the
replacement under **Destructive actions**, and `docs/phase-roadmap.md` lists the same nine.

- Four password-gated deletes: one employee (which also requires the person's typed full name), one
  department (its people become "Untitled"), the attendance inside a reports window, and a whole-site
  reset from settings. All destructive SQL sits in `src/server/deletion.ts` and runs through
  `runInTransaction()` in `src/db/client.ts` — the only atomic multi-table write path in the app —
  and each states in its confirmation how many rows it is about to remove.
- `/employee/<slug>` is the address the admin copies first; `/p/<token>` still resolves underneath as
  the unguessable fallback. The slug is edited on the profile screen — `/employee/` fixed, the last
  segment typed — in place of "Generate new link", which survives as the repair path for a profile
  that has lost its link.
- A password set on the directory or on one profile now gates the open address as well: `/` and
  `/employee/<slug>` render the same dialog, answered by the same token row, the same hash and the
  same unlock cookie, and passing either entrance opens both.
- The two Reports charts answer a hover, a tap or a keyboard focus with that day's or group's own
  figures, taken from the rollups the query already returned.
- A rewritten `not-found.tsx` for both audiences, and a new `global-error.tsx` for a failure inside
  the root layout that no `error.tsx` can catch.
- Schema: nothing. No table, column or migration — the deletes ride the existing foreign keys, and
  "Untitled" is a label for `department_id IS NULL`, not a row to hold it.

### Follow-up pass — directory listings, code order, the history removed · done

Four more asks on the same work, all small.

- A profile's own password is no longer a reason to hide it. `/` lists every published, listed,
  active employee, and the page behind the card asks for the password exactly as it does for a
  visitor who arrives at the address directly, so the two entrances behave the same way again. The
  company-wide directory password still gates the whole listing — that behaviour was kept as it was.
- Public profiles are ordered by employee code, not name: `length(employee_code), employee_code`, so
  `SV-2` does not file after `SV-10`. The same order drives the admin roster and the public
  directory, and the roster screen gained a Code column (on a phone it sits under the name).
- `BreakdownBars` keyed its list rows after spreading the hover handlers, so React saw no key and
  warned on the dashboard. The key now comes first, as `ActivityBars` already did.
- **The activity history is gone**, at the owner's request: `/dashboard/audit-logs` and its detail
  page and CSV export, the nav entry, `src/server/audit.ts` as the writer of record, every
  `recordAudit()` call, and the `audit_entries` table with its two enums. `src/server/log.ts` is now
  the only logging, and it carries the refusals worth an operator's attention — a bad sign-in, a
  refused scan, a failed password confirmation, a file handed out. Nothing else remembers who changed
  what: a delete reports its counts on screen and leaves no trace afterwards. This is the honest cost
  of the request, and `docs/security-guidelines.md` says so rather than implying the guarantee
  survived.
- Schema: `0008_slow_sprite.sql` drops `audit_entries` CASCADE and the
  `audit_event_category` / `audit_event_outcome` enums. Applied to the live branch after
  `npm run db:backup` snapshotted its 2 399 rows to `.qa/backups/`. Nothing else was touched.

- **Two console errors cleared.** The download links on the reports screen, the employee record and
  the public attendance summary point at route handlers, and the router prefetched them as segments:
  every one of those requests was refused with a `400 (Bad Request)` before anyone clicked, and a
  workbook would have been built for a link nobody wanted. They carry `prefetch={false}` now. The
  second finding was the employee page's two share-link panels both using one input id, which left
  the second field without an accessible name; the id is a prop now.
- Verification after the removal, on 9 November: typecheck and lint clean, the production build prints
  33 route entries, the thirteen non-browser suites pass in one run and the four browser suites pass
  one at a time. Three of them had been assuming the branch holds attendance — with none recorded
  they either aborted or measured an empty page — so `_qa_viewports`, `_qa_click_through` and
  `_qa_owner_pass` now write one probe session for their own run and delete it again, and
  `docs/deployment.md` §7 carries fresh cold/warm numbers.

### Face recognition module — engine-independent parts done, recognition pending the owner's model

The brief asked for a production face module extending the existing portal, on top of a local
InsightFace checkout. Two premises in it did not survive contact with this machine, and both were
reported before anything was built rather than papered over:

- **No local InsightFace repository exists here.** The working tree, the Downloads folder and the
  common clone locations were searched; there is no checkout, no Python environment holding
  `insightface`, and no `.onnx` weights. The brief's own instruction was to report the exact missing
  dependency rather than silently substitute another implementation, so nothing was swapped in: no
  hosted vision API, no paid service, no model downloaded during this work.
- **Employees have no username.** The requested Faces table column cannot exist — `employees` has a
  code, a name, and optional email/phone, and admins are the only accounts with usernames. The column
  was left out rather than filled with the email or invented.

The owner then chose the architecture — inference in the browser, in this same app, so a camera frame
never leaves the device — and the scope for this pass: *"Schema + pages now"*, accepting a visibly
"engine not connected" state until authorized weights arrive.

What that produced, all of it live against the real branch and none of it simulated:

- **Schema, additive only.** `0009_shocking_peter_quill.sql` creates `employee_face_profiles` and
  `face_recognition_logs`, the `face_profile_status` and `face_recognition_result` enums, five
  `face_*` columns on `company_settings` (with `face_recognition_enabled` defaulting to **false**), and
  adds `'face'` to `attendance_source`. No existing column, row or meaning was changed.
- **Biometrics at rest.** `FACE_TEMPLATE_KEY` (a fourth secret, `npm run face:key`) seals templates
  with AES-256-GCM; match tickets are signed with an HKDF-derived sibling key. An embedding is opened
  only inside a recognition request on the server and never reaches a client payload, an export, a
  public page or a log line. No image is ever stored — the enrollment review step repaints captured
  frames into a `<canvas>` rather than encoding a JPEG that would survive the rejection.
- **Recognition and approval stay two operations.** `recognizeFaceAction` compares, refuses to guess
  when two employees are within the ambiguity margin, and returns a sealed ticket; only
  `approveFaceAttendanceAction` writes attendance, through the same `markCheckIn` / `markCheckOut` the
  QR scanner uses, so the unique index on `(employee_id, work_date)` does the duplicate handling. A
  match never marks anyone.
- **Faces screen** (`/dashboard/face-scanner/faces`): four summary cards counted by the database,
  name/code/department/registration/roster-status filters, a sortable paginated table with the
  registration state, sample count and dates, and per-row view, re-register, disable-or-enable and
  delete. The delete is the portal's fifth irreversible action: it counts, it asks for the password,
  and `removeFaceRegistration()` destroys the template only.
- **Five-step registration flow** (`/dashboard/face-scanner/faces/new`): pick the employee, open the
  camera, capture several samples with real quality measurements taken off the pixel data (luminance,
  contrast, frame size) and a hard refusal of 0-face or multi-face frames, review them, then save —
  gated on an in-person consent tick that is stored before any template exists.
- **Face Scanner** (`/dashboard/face-scanner`): camera and engine status, the company clock, CHECK-IN
  and CHECK-OUT tabs that never auto-switch, a confirmation dialog that shows who the template thinks
  it found and what today's attendance already says, and a recent-face-activity list reading
  `attendance_sessions` where `source = 'face'` — the same table a QR scan writes to, so the dashboard,
  reports, CSV, XLSX and PDF all pick face days up without a single change to their queries.
- **Settings → Face recognition** (`/dashboard/settings#face-recognition`): its own form and its own
  action, so the company preferences and the biometric ones never overwrite each other; threshold,
  ambiguity margin, frame size, interval and the on-switch, with the two lists of file paths and of
  what the feature does not do printed beside them.
- **`docs/face-recognition.md`** owns the architecture, the model-supply policy (the owner's own
  authorized checkout is the only source; nothing in this repository downloads a model, links to a
  weight repository, or bundles a copy), the uncalibrated-threshold and no-liveness limitations, the
  provenance table to complete, the hardware test matrix, and the Vercel record: Python InsightFace
  cannot run on the platform, which is exactly why inference was moved to the browser.
- No liveness detection exists and none was invented: no blink prompt, no head-pose "challenge", no
  timing check presented as anti-spoofing. The UI and the docs both say the portal cannot tell a
  person from a photograph, and that the approval click is the mitigation.

**What was actually run after it was built**, on 9 November against one production build served on
`:3212` — `npm run typecheck` 0 errors, `npm run lint` silent, `npm run build` exit 0 with 36 route
entries (the three new face routes prerender as `◐`), the fourteen non-browser suites green in one
chain (`.qa/regression-face.log`) and the four browser suites green one at a time.
`_qa_security_probes` re-ran with the three face routes added to its `ADMIN_READS` list — 198
assertions, 1 skip, 0 problems — so anonymous and forged-cookie reads of each new admin page are now
measured against the rendered body, not reasoned about. Two things that ran produced were investigated
rather than rerolled: a viewport pass that reported 50 of 140 measurements failing was a stale
`next start` process serving chunks from underneath a newer build, and three failures in
`_qa_phase4_docs` inside one chain run did not reproduce alone or in the next chain run, with no
evidence captured for the cause. `_qa_owner_pass` exercises no face control, and cannot until
a model exists, so the password gate in front of the face delete has never been driven in a browser.
`removeFaceRegistration()` was moved from `faces.ts` into `deletion.ts` while keeping it one statement,
so the rule that destructive SQL lives in one file is true without an exception written beside it.

### Phase 5 — not planned

Object storage for photographs, deployment performed rather than prepared, log retention. Nothing
current blocks on it.

## Working agreement

One phase per implementation prompt, then stop. Close-outs report completed work, affected files,
database changes, tests actually run, unresolved issues, and what the next phase can rely on. No
fake data, no dead buttons, no scope creep.
