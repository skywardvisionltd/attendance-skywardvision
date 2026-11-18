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
"engine not connected" state until authorized weights arrive. **That architecture was superseded later
the same day**, when the owner supplied the two weights and asked for the runtime to be made to work;
see the next section, which is the current state.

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

### Face recognition module — the runtime switched on · done

The owner placed the two weights at `public/models/face_detection.onnx` and
`public/models/face_embedding.onnx` and asked for the module to be made genuinely functional, in
thirteen sections. The screen then read *"Model files found, runtime not installed"*, and §1 of that
brief was right to say the missing package was not necessarily the whole problem: it wasn't. That
message was a constant in `src/components/face/face-engine.ts`, the browser seam, which checked for
`onnxruntime-web` in `package.json`, found none, and stopped. There was no server-side path to fall
back to either — nothing in the repository could run a model at all.

**What was built, on the owner's stated preference for server-side recognition:**

- `onnxruntime-node@1.31.1`, installed from npm — official, no third-party face service, no weights
  fetched by anything in this repo.
- `src/server/face-runtime.ts` loads both sessions once behind a single-flight promise and reuses
  them; readiness is defined as a real inference smoke test, not as two files on disk, and the report
  it hands the client names states rather than paths or packages.
- `src/server/face-pipeline.ts` + `src/server/face-frame.ts` do the actual work, with the formats read
  off the files rather than assumed: YuNet takes a `[1,3,640,640]` NCHW tensor of raw **BGR** 0–255 and
  returns twelve `cls/obj/bbox/kps` heads at three strides whose dynamic lengths are validated on
  every run (score is `sqrt(cls·obj)`, global NMS at 0.3), while SFace takes `[1,3,112,112]` raw
  **RGB** 0–255 with its normalisation already folded into the export and returns a 128-d `fc1` vector.
  Landmarks are mapped onto the ArcFace 112×112 canonical box by a closed-form similarity transform
  and sampled with a bilinear warp. The two models are never fed the same tensor.
- Four routes, `src/app/api/face/{status,scan,enroll,detect}/route.ts`, each answering 401 JSON for a
  non-admin after draining the upload, each `no-store`, and `src/server/face-capture.ts` orchestrating
  one attempt: settings → frame limit → decode → detect → embed → gallery → decision → log row. No
  attendance write exists anywhere in it.
- The client was rewired, not redesigned: `face-engine.ts` became the browser's thin half (poll
  status, POST a JPEG), the scanner and the five-step registration send frames to the server, and the
  stored templates never cross back. CHECK-IN / CHECK-OUT tabs, the approval dialog, admin auth, the
  existing tables, UTC storage with Asia/Karachi display and the QR and manual fallbacks are all as
  they were — §12's scope was respected, and nothing outside the face module changed except
  `next.config.ts`, `tsconfig.json`, `.gitignore` and the QA runner.
- Status states are meaningful now: `loading`, `ready`, `models-missing`, `package-missing` and
  `failed` are reported from what the server actually did, and "Recognition Engine Ready" appears only
  after both sessions loaded and one frame passed through them.

**Two deviations, stated rather than smoothed over.** §3 asked for `export const runtime = "nodejs"`
on the recognition routes. This Next version has Cache Components enabled and its own documentation
says that configuration "uses the default Node.js runtime and does not support the `runtime` route
segment config" (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/02-route-
segment-config/runtime.md`), so adding it would break the build for no gain — Node.js is already what
runs. The second is `public/models/*.onnx` in `.gitignore` (plus `/vibe_images/`, the QA portraits):
biometric weights do not belong in a git host, and the owner's rule is that the reviewed weights are
the ones that run. The cost is that a deployment built from the repository alone gets no models and
will report the engine as not ready, which is §7 of `docs/face-recognition.md` and a decision the owner
has to make before production, not something to be solved by committing the weights.

**Two real defects the HTTP suite found, both fixed.** A 401 written while the request body was still
in flight resets the socket, so a browser reporting an anonymous or expired-session upload saw "the
portal could not be reached" rather than the refusal — all three POST routes now read the upload
before answering. And `RECOGNITIONS_PER_MINUTE = 30` starved a scanner on the default 900 ms interval;
the ceiling is now 120, and the Settings floor for the check interval moved from 250 ms to 500 ms in
`validation.ts` and the form together, because 500 ms is exactly 120 frames a minute — the fastest
interval the portal now allows is the fastest one the server can actually answer, so no company can
configure a scanner that spends half its frames being refused.

**A third defect, found on the hosted deployment rather than in the suite.** Vercel reported
`package-missing` with both model files present, and the local suite could never have said so: this
machine's `node_modules` is whole, so the native binding is always there. The cause is in
`onnxruntime-node/dist/binding.js`, which requires
``../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node`` — an interpolated path
a dependency tracer resolves only for the platform doing the tracing. Two builds of this repository,
differing by one `outputFileTracingIncludes` entry, produced exactly the predicted manifests: without
it the face routes trace the Windows binding and nothing else; with it they also trace the Linux
binding and `libonnxruntime.so.1`. `npm run build` exit 0 and
`scripts/_test_face_http.mts` 55 checks, 0 failures against a server restarted from that build
(`.qa/binding_http.log`), still `ready` with a 128-d embedding. What that does **not** establish is
the hosted outcome: Vercel's own builder honouring the option, and its install step running the
package `postinstall` that downloads those bytes, are both still unmeasured here.

**What was actually run.** `npm run typecheck` 0 errors and `npm run lint` silent. `npm run build`
exit 0, with the four face routes landing as `ƒ` (dynamic). `scripts/_test_face_pipeline.mts` — every
check in it is against a loaded session: tensor names and shapes read from the files, a detected face
in each portrait, the aligned crops written to `.qa/face-fixtures/` for inspection, embeddings of the
same person close and of two different people far apart, and the negatives (flat frame → no
detections, two people → two, undecodable bytes → an error). `scripts/_test_face_flow.mts` still
passes unchanged, which is the point: the sealing, ticket, matcher, lifecycle and delete behaviour
survived the architecture swap. `scripts/_test_face_http.mts` drives the routes over HTTP and covers
anonymous and forged-cookie refusal on all four with no registration left behind, status reaching
`ready`, a template derived from the pixels rather than from the caller's claim, the enrollment
refusals (one frame, thirteen frames, blank frames, two people, unknown employee, no consent, bytes
that are not an image), a match whose ticket opens back to the right person while `count(*)` on
`attendance_sessions` for that employee stays at zero, a second person not matched, and a burst the
rate limit refuses after 106 accepted frames. `node scripts/_qa_regression.mts` on that build: **16
suites run, 16 passed**.

**The regression run is not the same measurement as the suite, and two lessons came out of it.**
First, the frame-ceiling check failed inside the full run (`still no_face after 400 requests`) while
passing on its own, and neither result was about the portal: the burst was made of blank frames, every
one of which ran both models, and the box was serving twelve other suites — 327 s instead of 58 s, so
the traffic never exceeded 120 frames in a minute and the limiter was right not to fire. The check now
sends frames that are not decodable at all, which is honest because `rateLimited()` is consulted
*before* `decodeFrame()` in `face-capture.ts`, so this is the counter being tested rather than the
models: in the next full run it answered 113 of 120 and then throttled in 5.9 s, and that run came
back **16 suites, 16 passed** (`.qa/binding_regression2.log`; the failing one is
`.qa/binding_regression.log`). Second, `_qa_public_pages` and `_qa_phase4_docs`
failed in that same run and passed when re-run on their own — the aborted first attempt at
`_qa_owner_pass` and the long shared-rows run had moved the published profile underneath them. Both
are recorded here because the alternative — quoting only the green standalone numbers — would make the
harness look more reliable than it is.

**What is not proven, and is not claimed.** No real camera and no real employee: the frames are
rendered portraits, so nothing here measures accuracy, false-accept or false-reject rates, and the
0.45 / 0.06 thresholds are still uncalibrated. Vercel was not touched — §10 of the brief asked for an
honest compatibility assessment, and the honest answer is that a persistent Node process works, this
project's `next start` was measured, `npm run dev` was measured reaching the same `ready` state, and a
serverless deployment carrying a 9.9 MB model and a 46 MB native runtime per cold start is an open
question. A hosted `package-missing` report was traced to a real packaging cause and fixed here:
`onnxruntime-node` loads its binding through a path assembled from `process.platform`, which a tracer
resolves only for its own platform, so the function received the JavaScript and not the binary. The
two builds compared in `docs/face-recognition.md` §7 are the evidence; the fix is one more entry in
`outputFileTracingIncludes`, and it is unverified on the host until that project is rebuilt and the
status read again. The four browser
suites were re-run against that same build after this section was first written — viewports, accessibility,
click-through and the owner pass, each on its own, all green — and no browser suite drives a face
dialog.
The provenance table in `docs/face-recognition.md` §3 is still the owner's to complete.

### Face recognition module — the capture path fixed, and a suite that drives a camera · done

The owner's report was specific: the lens turned on at step 2, and step 3 said *"The camera has not
produced a frame yet. Wait a moment and try again."* on a machine whose recording light was lit.

**The cause was a DOM lifetime, not a camera.** The enrollment wizard rendered its `<video>` preview
inside the step-2 branch only. Pressing Continue unmounted it; the `MediaStream` kept running — hence
the light, and hence the honest confusion — but `grabFrame()` reads pixels from whichever element the
hook holds, and by step 3 it held `null`. Every capture after that was a request to a detached node.

**The fix, in `src/components/face/`:**
- `use-face-camera.ts` exposes a **callback ref** (`attachVideo`) instead of a plain ref object, so a
  newly mounted element is handed the stream that is already running, and `grabFrame()` now waits for
  the element to actually paint (`readyState ≥ 2` with a non-zero `videoWidth`, polled for 1.5 s)
  instead of assuming a started stream already has frames.
- `face-enrollment.tsx` lifts the preview out of the step branches: one `<CameraStage>` mounted for
  steps 2–4, so the element step 3 reads is the element step 2 started.
- Per the owner's request, step 2 now takes the **main frame** and step 3 captures the **remaining
  samples** — the burst fills only what is missing (`TARGET_SAMPLES − samples.length`) rather than
  re-shooting six, and the review labels the first frame "main frame". The camera closes when the
  wizard leaves step 4, so no light stays on during the consent screen.
- A second, older defect was in the same path: `canAdvance` gated step 4 on `consent`, a checkbox that
  is only rendered at step 5, so Review could never be left. The gate now reads the sample count.

**What was actually run.** `npm run typecheck` 0 errors, `npm run lint` silent, `npm run build` exit 0.
Because the dev server was serving a stale bundle into the wizard — it re-measured the old "Framing and
lighting" caption back at me — the verification ran against `next start` on port 3119 from that build.
The new `scripts/_qa_face_camera.mts` is the project's first suite to open a lens: headless Chrome with
Chromium's fake video device fed a three-frame `.y4m` rendered from `.qa/face-fixtures/`, an admin
session minted locally, and the wizard clicked from employee to consent. **31 checks, 0 failures.** It
tagged the preview element at step 2 and re-read that same element at steps 3 and 4; six frames went to
the real YuNet session over `/api/face/detect` and came back measured; the no-frame sentence never
appeared; **0 enrollment posts**, and the subject's registration count was 0 before and 0 after
(`.qa/camera_pass.log`).

**What is not proven.** A fake video file is not a camera: it cannot show backlight, motion blur, an
autofocus hunting, or a person who blinks, so the hardware rows of `docs/face-recognition.md` §6 are
still unmeasured and §4 — uncalibrated thresholds, no liveness — is still true. And the suite stops at
consent on purpose, so still no browser flow has written a registration or opened the disable/delete
face dialogs.

### Employees Monthly Record — the paper register, made from the database · done

The owner's month still closes on a spreadsheet: the Skyward lockup centred in a white band, a navy
strip reading `DAILY EMPLOYEES ATTENDANCE RECORD`, one blue column per calendar day with the day
number over its weekday, the people down the left, and a time in the box where a person's row meets
a date's column. `docs/reference/Monthly_Attendance_Records_Template.xlsx` is that sheet — moved out of
`public/` before this was committed, because it names thirteen real employees and anything under `public/`
is served verbatim, unauthenticated, at a guessable URL. Nothing reads it at runtime; the workbook builder
carries the `FF007FDE` blue, the row heights and the column widths measured from it. This pass
reproduces it — on screen, on paper and in a download — from the rows every other report already
reads. No table, column or existing query changed.

**What was added**
- `src/lib/monthly-attendance-record.ts` — the calendar and the matrix. One entry per real date of
  the month, so February gives 28 or 29 columns and April 30; the weekday is read from the date, not
  counted from a starting cell. The matrix buckets a session by its company-local day and keeps the
  earliest check-in and the latest check-out as the two figures, with every other fact a cell needs
  (status, source, late, minutes, corrections, punch counts) carried along for the popover.
- `src/server/reports/monthly-record.ts` — the loader. It deliberately does **not** go through
  `resolveRange`, which clamps a period to today and caps it at 92 days: this report is allowed to
  look ahead, so a future month renders its full grid empty rather than collapsing to one column.
  One bounded `rangeBounds` window, two queries (`listEmployees`, `listAttendanceSessions`), no
  per-employee loop.
- `src/app/dashboard/reports/employees-monthly-record/` — the page, its `?year=&month=&view=`
  controls, and `export/route.ts`. `requireAdmin()` is awaited inside the Suspense child that runs
  the queries and inside the route handler, not only in the dashboard layout.
- `src/components/reports/monthly-record-{grid,tabs,period-picker}.tsx` — the register itself
  (sticky name column, sticky date header, horizontal scroll at 31 columns, `—` in an empty box),
  the IN | OUT tabs over one grid, and the month/year pickers.
- `src/server/exports/monthly-record-workbook.ts` — the download: sheet `IN` then sheet `OUT`, the
  template's blue `#007FDE` header band, its merged title, gridlines off, and the owner's logo
  through the new `logoPng()` in `src/server/exports/brand.ts` (ExcelJS cannot place an SVG; absent
  the PNG, the sheet still builds and the band stays blank).
- `monthly-record-print.css` — see below.
- `src/app/dashboard/reports/page.tsx` — the entry button, labelled exactly **Employees Monthly
  Record**.

**The rules it holds**
- Times come from `attendance_sessions` only. An empty box is an empty box: it prints `—` on screen
  and nothing at all in the file, and is never labelled Absent.
- A day belongs to the company timezone (`company_settings.timezone`), so a session filed for
  2020-02-07 and stamped 01:30 on the 8th in Karachi prints under the 7th — the column the row was
  filed in, not the UTC date of its timestamp.
- Nothing is hardcoded to December 2026, to the template's thirteen names, or to thirty rows.

**What was actually run.** `npm run typecheck` 0 errors, `npm run lint` silent, `npm run build`
exit 0. The whole non-browser chain ran against a server started from that build
(`npx next start -p 3141`): **18 suites, 18 passed** (`.qa/regression_monthly2.log`). The first chain
run was 17 of 18 and the failure was in the new harness, not the portal — `_test_monthly_record_http`
read only `PROBE_BASE_URL`, so inside the chain it fell back to `:3111`, a server from an earlier
build with no such route, and every request 404'd; it now reads `APP_URL` like the other HTTP suites
and refuses to unpack a body that is not a zip. `_qa_accessibility` was re-run with the register added
to its screens: **23 screens × 2 widths, `findings=0` on all 46 rows**, the new screen's worst contrast
5.06:1 on the 9px weekday caption. Three suites, one at a time:
- `scripts/_test_monthly_record.mts` — the calendar (31/28/29/30-day months, Feb 2100 not a leap
  year, an impossible period falling back), then the whole data path against a **fixture month of
  three isolated 2020 days written through `markCheckIn`/`markCheckOut`/`correctSession`** and
  deleted in the teardown: a second punch on an open day returns `already_open` and adds nothing, a
  correction surfaces both superseded times and the cell shows the corrected pair, an open day keeps
  its IN with an empty OUT and a status that is not Absent, and a past-midnight stamp stays in the
  column its row was filed in. All 377 cells of the fixture matrix were cross-walked against their
  rows. The 34-employee case runs through the in-memory matrix and the real workbook builder —
  `the file writes past the template's thirty rows` — because seeding people onto the live roster
  would be fake data.
- `scripts/_test_monthly_record_http.mts` — the same thing over HTTP against the built app: the
  Reports button with its exact label, an anonymous request that streams no date column and no name,
  December 2026 / February 2027 / February 2028 / April 2026 / January 2030 each rendering their own
  column count, a bad `?year=nonsense&month=13` falling back to the month in progress, and the
  download answering as a real `.xlsx` with `IN` then `OUT`, December's thirty-first column and the
  company's name in the footer.
- `scripts/_qa_monthly_print.mts` — **the print pass, in headless Chrome under emulated
  print media at A4 landscape.** Both views measured 29 date columns with a table 1096px wide on a
  1122px page, the scroll box released (`overflow: visible`, `max-height: none`), the sticky header
  un-pinned, the app chrome and every filter/button hidden, the register's own title band still
  there, and only recorded times on the sheet. Screenshots and PDFs land in `.qa/render/`; the PDFs
  came back as **1 page each** once the print stylesheet re-measured the cells.

**What the print stylesheet had to fix.** The grid is built to scroll — 31 columns will not fit a
laptop — so on paper the scroll box is released, the sticky columns are un-pinned (a pinned cell
repeats down the page), and every cell is re-typed: a day column is a seventh of its on-screen width,
so Tailwind's 12px figures crowd and wrap unless the sheet says 7.5px. The screen's breadcrumb and
description paragraph are hidden, because the sheet carries its own title band and month strip.

**What the viewport sweep caught, and it was not the print.** Adding the screen to
`scripts/_qa_viewports.mts` failed all eight widths immediately, and the reason was invisible in the
markup: `documentElement.scrollWidth` was 2575 on a 1440px window, so the *whole page* scrolled
sideways into blank space even though the register had its own `overflow: auto` box. Setting
`overflow-x: hidden`, `overflow: clip` or a fixed width on that box changed nothing — which rules out
"the box is not clipping" as an explanation and pointed at the real rule: **a `position: sticky` cell
is a positioned element, and a positioned element with no positioned ancestor contributes its overflow
to the viewport, not to the scroll box.** The day headers and the two frozen columns are exactly that.
Making the scroll box `relative` gives them a containing block, and the document width dropped to the
window width at every size. The same run then reported 75 failures that were not layout at all: the
harness mints its own admin seal with a 20-minute lifetime, and a 148-measurement sweep on this
machine outlasts it, so every screen after the expiry answered with the login page. The seal now lives
an hour, and the sweep, re-run against a server started from the rebuilt bundle (`npx next start -p 3161`),
came back **148 screen/width measurements, 0 of them failing, browser notices: none**
(`.qa/monthly_viewports6.log`) — with `_test_monthly_record`, `_test_monthly_record_http` and
`_qa_monthly_print` all green again on that same `:3161` build, and `typecheck`/`lint` still silent.

**What is not proven.** The branch holds no attendance for the month in progress, so the live-month
checks report 0 days and say so instead of passing vacuously — the populated-cell assertions belong
to the fixture month. Thirty-four employees are proven in the matrix and the file, not on a screen
with a real roster of 34 people. `_qa_accessibility` walks the register's tab order (14 stops at both
widths) and measures its contrast, but no suite clicks a populated cell to open its detail panel, so
the popover's contents are checked in the matrix and the markup, not in a browser. Contrast for the
new screen is measured, not assumed.

### Owner-requested pass — the public page hands out its own QR and card · done

The owner asked for a downloads section on each employee's public profile, "so the User and Admin
Will be Able to Download the QR … Without Requiring the Admin to Login", and answered three design
questions on 2026-11-17: the file is the **live attendance credential** (not a profile-link code),
**everyone** holding the address may take it (no new opt-in switch, no password requirement beyond the
page's own gate), and the card is the **same CR80 sheet the admin prints**, drawn from the approved
fields only.

- `src/server/public-downloads.ts` is the whole idea in one file: it resolves the person from the
  address in the path (`publicDownloadsBySlug` / `publicDownloadsByToken`, both wrapping the same
  projections the pages use, never `getEmployee()`), reports the credential's **state** to the page
  (`publicDownloadState` — the payload has no route into a component's props), and builds the two
  responses (`publicQrResponse` PNG/SVG, `publicCardResponse` PDF from a `PublicProfileView`-sourced
  `CardDocument`).
- Four route handlers beside the two entrances: `/employee/[slug]/qr`, `/employee/[slug]/card`,
  `/p/[token]/qr`, `/p/[token]/card`. Each answers the page's own rules — moved, locked, unpublished
  or credential-less visitors get a 307 back to the sentence that explains it and no bytes — serves
  `Cache-Control: no-store` so a revoke is immediate, and writes one `public.qr_downloaded` /
  `public.card_downloaded` process line carrying an employee id only.
- `src/components/public/profile-downloads.tsx`, rendered by `PublicProfileCard` on both entrances:
  QR (PNG), QR (SVG), Profile card (PDF). It says out right that the file is a live credential, hides
  the card button when no name or code is approved, and disappears entirely when no credential is
  live. The admin panel, `/api/employees/[id]/qr` and the admin card export are unchanged.
- **No schema change.** Nothing was added to a table, so no migration and no `db:backup` was needed.

**Tested.** `scripts/_qa_public_downloads.mts` (new, 36 checks, in the regression list) runs against
the built server on a probe employee it creates and deletes, so no real person's printed card was
rotated: it proves the served PNG is **byte-identical** to what the encoder makes from the credential
row (and that a different payload would not have matched), the SVG is modules rather than the token in
text, the card is a real `%PDF-`, both entrances serve the same bytes, `no-store` holds, the page
offers the section while leaking no payload and no token, revoke stops all four routes with a redirect
and pulls the buttons off the page, reissue serves a different secret that the scanner refuses the old
one for, and unpublishing or a mistyped address serves nothing. `_qa_db_integrity` afterwards counted
0 rows in `employee_slugs`, `employee_public_profiles`, `qr_credentials` and `share_tokens` for the
probe. `typecheck` and `lint` are silent; `next build` lists the four handlers as dynamic; the full
chain is **19 suites, 19 passed** (`_qa_public_downloads` 39 s in-chain). In a browser, a downloaded
PNG from `/employee/<slug>/qr` was decoded and posted to the real scan endpoint, which resolved the
employee and wrote the check-in — the file is accepted by the same path a card is.

**What this costs, said plainly.** A forwarded profile link is now a forwarded check-in code: anyone
holding it can record attendance for that person, with no liveness and no visitor identity. Containment
is regeneration, which is per person rather than per leak — the employee's own printed card dies with
the leaked copy and gets reprinted from the same page. `docs/security-guidelines.md` §1, §5 and §6 and
the "Public sharing rules" in `AGENTS.md` were rewritten to match, because the old sentence — the
credential renders "only into the admin's own page" — stopped being true.

**Not proven.** No rate limit, no per-download identity and no alert on these routes: the process log
is the only record a file went out. The public card prints `—` for Joined, which has no public field
to come from; if the owner wants that row filled, it needs a slot in the visibility map, which is a
schema-and-UI change rather than this one.

### Phase 5 — not planned

Object storage for photographs, deployment performed rather than prepared, log retention. Nothing
current blocks on it.

## Working agreement

One phase per implementation prompt, then stop. Close-outs report completed work, affected files,
database changes, tests actually run, unresolved issues, and what the next phase can rely on. No
fake data, no dead buttons, no scope creep.
