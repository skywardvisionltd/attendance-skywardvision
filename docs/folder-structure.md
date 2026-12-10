# Folder structure

```
.
├── AGENTS.md                 agent rules handed to every coding session (also rewritten by `next dev`)
├── PROJECT_PLAN.md           scope, phase status, working agreement
├── README.md                 setup, commands, first admin
├── docs/                     this folder
│   └── reference/            the owner's own paper register, kept for its layout and colours — it
│                             names real staff, so it lives here rather than in `public/`
├── drizzle/                  generated SQL migrations + `meta/` journal
├── drizzle.config.ts         schema → dialect `postgresql`, out `./drizzle`
├── neon.ts                   artifact written by `neon init`
├── scripts/
│   ├── migrate.ts            applies ./drizzle to the branch in DATABASE_URL
│   ├── create-admin.ts       interactive-ish admin bootstrap; scrypt hash, no seeding
│   ├── ensure-qr-key.ts      writes QR_CREDENTIAL_KEY into .env.local if it is missing
│   ├── ensure-share-key.ts   same for SHARE_TOKEN_KEY
│   ├── ensure-face-key.ts    same for FACE_TEMPLATE_KEY, the biometric sealing key
│   ├── _test_*.mts           Phase 1–3 suites run against Neon (qr, attendance, exports, daily,
│   │                         reports, employee history, account, departments/settings)
│   ├── _test_deletions.mts   the destructive paths on probe rows only: employee hard delete,
│   │                         department delete, reports-window delete, transaction rollback
│   ├── _test_face_flow.mts   72 checks on the face module with arithmetic fixtures and a self-
│   │                         removing employee: sealing, shape rules, thresholds, tickets,
│   │                         enrollment states, face-sourced attendance, registration deletion
│   ├── _test_face_pipeline.mts  real inference, in process: both ONNX sessions loaded, the tensor
│   │                         metadata read off the files, detection → alignment → embedding over
│   │                         synthetic portraits, and the negatives a detector has to earn
│   ├── _test_face_http.mts   the four /api/face routes over HTTP against `next start`: anonymous
│   │                         and forged-cookie refusal, readiness, enrollment from pixels, a match
│   │                         that writes no attendance row, and a burst the rate limit must stop
│   ├── _face_fixtures.mts    the shared synthetic portraits: PNG sources → JPEG frames, a
│   │                         two-person composite, a blank, and the aligned crops worth looking at
│   ├── _qa_public_pages.mts  Phase 4 HTTP suite: the three share surfaces
│   ├── _qa_admin_screens.mts Phase 4 HTTP suite: the admin share screens
│   ├── _qa_phase4_docs.mts   Phase 4: unpacks the four PDFs and reads their text
│   ├── _qa_security_probes.mts Phase 4: HTTP authorisation, headers, token and leak probes
│   ├── _qa_db_integrity.mts  Phase 4: schema ↔ database ↔ Drizzle reconciliation over SQL
│   ├── _qa_viewports.mts     Phase 4: headless Chrome at eight widths, overflow + screenshots
│   ├── _qa_accessibility.mts Phase 4: headless Chrome WCAG 2.2 AA audit (names, contrast, focus…)
│   ├── _qa_click_through.mts Phase 4: the same flows driven through the real DOM over CDP
│   ├── _qa_owner_pass.mts    destructive controls driven in the browser and cancelled: every
│   │                         delete dialog, the reset card, the charts, the gate and the 404
│   ├── _qa_regression.mts    Phase 4: the sixteen non-browser suites in order, one child process each
│   ├── _measure_cold.mts     Phase 4: one cold and one warm request per surface, for deployment §7
│   ├── _qa_state.ts          shared capture / restore of the live public state for the browser suites
│   ├── _backup_db.mts        `npm run db:backup`: row counts of every table into .qa/backups/
│   └── _probe_*.mts · _audit_db.mts · _verify_db.mts · _ids.mts · _mint_session.mts · _peek_*.mts ·
│       _contrast_calc.mts    ad-hoc inspection
├── public/                   served verbatim, no gate — nothing private ever goes here
│   ├── SKYWARD_LOGO.svg      supplied full lockup — login, expanded sidebar, profile
│   ├── SKYWARD_LOGO.png      the same lockup as a raster, for the monthly-record workbook only
│   └── SKYWARD_LOGO_ICON.svg supplied mark — collapsed sidebar, mobile, browser icon
└── src/
    ├── app/
    │   ├── globals.css       all design tokens; nothing else declares a hex colour
    │   ├── layout.tsx        root html/body, Inter, metadata
    │   ├── page.tsx          `/` — the open employee directory, or the directory password gate
    │   ├── login/page.tsx    admin sign-in
    │   ├── not-found.tsx     the public 404: directory + admin sign-in, no invented figures
    │   ├── error.tsx · global-error.tsx   a failed segment · a failed root layout, as its own document
    │   ├── icon.svg          browser tab icon (the supplied mark)
    │   ├── api/
    │   │   ├── employees/[id]/qr/route.ts   the credential QR as an image, admin session required
    │   │   ├── employees/search/route.ts    name/code lookup for the scanner, admin session required
    │   │   ├── face/status/route.ts         what the server's engine can do, for an admin session only
    │   │   ├── face/scan/route.ts           one frame in, one decision + sealed ticket out
    │   │   ├── face/enroll/route.ts         the frames a registration is made of, decoded and
    │   │   │                                embedded server-side; the browser never picks a template
    │   │   └── face/detect/route.ts         the live preview count, before a person commits to enrolling
    │   │                                    all four drain the upload, then answer 401 to a stranger
    │   ├── p/[token]/
    │   │   ├── page.tsx                     the unlisted profile
    │   │   ├── attendance/page.tsx          approved aggregate summary
    │   │   ├── attendance/export/route.ts   that summary as a PDF
    │   │   ├── qr/route.ts                  the live credential as PNG/SVG, no login needed
    │   │   └── card/route.ts                the same CR80 card as a PDF, approved fields only
    │   ├── employee/[slug]/                 the same person at their readable address: page.tsx,
    │   │                                    attendance/ and that summary's export route, plus the
    │   │                                    qr/ and card/ downloads beside them
    │   ├── directory/[token]/page.tsx       the public directory
    │   └── dashboard/
    │       ├── layout.tsx    AuthenticatedShell: requireAdmin + DashboardShell
    │       ├── page.tsx      Overview: greeting, six DB stats, attendance + roster sections
    │       ├── loading.tsx   shell skeleton
    │       ├── employees/    list · new · [id] · [id]/edit · [id]/card · [id]/card-export · [id]/profile-export
    │       ├── attendance/   range + filters, stat cards, session table / mobile cards,
    │       │                 employees/[employeeId] + export
    │       ├── scanner/      camera QR check-in / check-out, manual search fallback
    │       ├── face-scanner/ camera face check-in / check-out with the approval step, and
    │       │                 faces/ (registrations table, filters, row actions) +
    │       │                 faces/new (the five-step capture flow)
    │       ├── reports/      aggregates: daily, department, per-employee + export, and
    │       │                 employees-monthly-record/ (the paper register as a page: month/year
    │       │                 pickers, IN | OUT, print stylesheet, and its own export route)
    │       ├── departments/  create, search, edit, activate/deactivate, counts
    │       ├── public-profiles/ roster-wide publish / revoke / directory-listing controls
    │       ├── directory/    the public switch, its link and password, live preview
    │       └── settings/     company info + attendance preferences · Face recognition (its own form
    │                         and action) · account (credentials) ·
    │                         the password-gated "reset the site" card
    ├── components/
    │   ├── ui/               primitives, no queries and no feature knowledge
    │   │   ├── avatar.tsx avatar-frame.tsx avatar-photo.tsx badge.tsx button.tsx card.tsx
    │   │   ├── copy-link.tsx dialog.tsx field.tsx filter-controls.tsx form-outcome.tsx
    │   │   ├── menu.tsx page.tsx pagination.tsx stat.tsx states.tsx table.tsx index.ts
    │   ├── brand/brand.tsx   BrandLogo · BrandIcon · BrandHeader over the supplied assets
    │   ├── layout/           dashboard-shell · sidebar-nav · nav-items · admin-footer · company-clock
    │   ├── dashboard/        activity-feed · present-list
    │   ├── employee/         employee-identity · employee-card · employee-filters · employee-form ·
    │   │                     employee-actions (row menu + the delete dialog) · qr-panel ·
    │   │                     qr-actions · print-button
    │   ├── attendance/       session-table · session-status · attendance-filters · range-presets ·
    │   │                     employee-attendance · employee-history · daily-table · day-status ·
    │   │                     date-navigation · attendance-range-bar · correct-session-form
    │   ├── scanner/          qr-scanner (jsqr + camera) · manual-search · scan-confirmation
    │   ├── face/             face-scanner (the recognition loop + approval) · face-confirmation ·
    │   │                     use-face-camera (getUserMedia, mirror, downscale) ·
    │   │                     face-engine (the browser's half: poll /api/face/status, hand a JPEG to
    │   │                     scan/enroll/detect — no model, no inference, no embedding in sight) · engine-notice · face-enrollment (five steps) ·
    │   │                     face-settings-form · face-filters · face-registration-actions (row menu
    │   │                     + the password-confirmed delete) · face-registration-card ·
    │   │                     face-status
    │   ├── reports/          activity-bars · breakdown-bars · chart-tooltip (the shared hover/focus
    │   │                     card both charts open) · delete-range-control (password-confirmed) ·
    │   │                     exception-table · export-links · view-tabs ·
    │   │                     monthly-record-grid (the register: sticky name column and date header,
    │   │                     `—` in an empty box, a cell that opens its own detail) ·
    │   │                     monthly-record-tabs (IN | OUT over that one grid) ·
    │   │                     monthly-record-period-picker (month and year, the month the company is in)
    │   ├── department/       department-actions (create form + row menu, including the delete)
    │   ├── public/           public-shell (header with the Admin dashboard button, print chrome,
    │   │                     ShareUnavailable) · share-gate-form (password gate) ·
    │   │                     public-profile-card · attendance-summary-view · profile-downloads
    │   │                     (the QR / card buttons, given the credential's state and never its payload)
    │   ├── public-profile/   public-profile-section · profile-forms · profile-actions ·
    │   │                     profile-address-form (edit the /employee/<slug> half) ·
    │   │                     share-link-panel
    │   ├── directory/        directory-card · directory-filters · directory-admin-actions
    │   └── settings-form.tsx settings-reset.tsx login-form.tsx account-forms.tsx
    ├── db/
    │   ├── schema.ts         the source of truth for tables, enums and indexes
    │   └── client.ts         lazy `neon()` + drizzle instance, `executeRows()` for one-statement
    │                         CTE writes, and `runInTransaction()` — the raw driver's atomic path
    │                         every multi-table delete uses
    ├── lib/
    │   ├── auth.ts           getAdmin / requireAdmin / signIn / signOut
    │   ├── session.ts        HMAC-sealed httpOnly cookie, carries the admin's session version
    │   ├── password.ts       scrypt hash + constant-time verify
    │   ├── login-throttle.ts in-memory limiter behind both sign-in and share-gate attempts
    │   ├── qr-secret.ts      credential token: generate / hash / AES-256-GCM seal / payload wrap
    │   ├── share-secret.ts   the same shape for share links, under its own key
    │   ├── face-secret.ts    AES-256-GCM seal / open for face templates, under FACE_TEMPLATE_KEY
    │   ├── face-ticket.ts    the HKDF-derived sibling key that signs a 90-second match ticket
    │   ├── face-models.ts    the two authorised model paths the server opens — names only, no URLs
    │   │                     and no download step — plus the model stamp a registration carries
    │   ├── face-types.ts     the shapes both halves share: runtime states, recognition outcomes,
    │   │                     enrollment results, the geometry of a decoded frame
    │   ├── attendance-source.ts  qr / manual / face, and the label each one reads on screen
    │   ├── share-access.ts   the `sv_share` grant cookie a passed password sets
    │   ├── public-url.ts     APP_URL plus the /p, /directory and /employee/<slug> path builders
    │   ├── department-label.ts UNTITLED_DEPARTMENT, what `department_id IS NULL` is called on screen
    │   ├── qr-art.ts         navy-on-white QR as SVG (pages) or PNG (cards), via `qrcode`
    │   ├── time.ts           UTC ↔ company timezone, range bounds, formatters, requestTime()
    │   ├── date-range.ts     presets (today / 7 / 30 / month) and `from`/`to` resolution
    │   ├── monthly-attendance-record.ts  one month's calendar (28/29/30/31 real dates, weekday read
    │   │                     from the date) and the employee × date matrix of earliest IN / latest OUT
    │   ├── week-days.ts      mon–sun keys, labels and ordering
    │   ├── search-params.ts  typed readers for the URL state + `toLinkParams`
    │   ├── like.ts           escaped ILIKE pattern helper
    │   └── plural.ts         "1 employee" / "3 employees"
    └── server/
        ├── validation.ts     Zod schemas + `fieldErrors()`
        ├── queries/          settings · employees · departments · attendance · dashboard · faces
        │                     (barrel: index.ts)
        ├── actions/          auth · employees · departments · settings · account · qr · attendance ·
        │                     reports (the range delete) · profiles · directory · share ·
        │                     faces (recognize / approve / enroll / disable / delete / settings)
        ├── exports/          card · profile-document · document (pdfkit) · report-tables · workbook ·
        │                     monthly-record-workbook (the register as IN and OUT sheets, the template's
        │                     blue band and merged title, gridlines off) ·
        │                     csv · photo (SSRF-guarded fetch of an admin-typed image URL) · builders ·
        │                     brand · download
        ├── reports/          dataset.ts — the one aggregation the reports page and its exports share ·
        │                     monthly-record.ts — one month of the whole company for the grid, the
        │                     print and the workbook; it reads a period without clamping it to today,
        │                     so a future month renders its full grid rather than one column
        ├── profiles.ts       the public-profile domain: visibility map, publish / revoke / password,
        │                     address rename — nothing it does is recorded anywhere afterwards
        ├── slugs.ts          the /employee/<slug> namespace: slugify, resolve (active or retired),
        │                     assign on creation, rename that never reissues a used slug
        ├── faces.ts          the biometric write path: open a registration slot with the consent
        │                     stamp, seal and store the samples, mark an attempt failed, disable
        │                     without destroying — one statement each; deleting is deletion.ts's job
        ├── face-runtime.ts   loads both ONNX sessions once, behind a single-flight promise, and calls
        │                     the engine ready only after a real inference smoke test — files
        │                     present is not readiness, and the report never names a path or package
        ├── face-pipeline.ts  the two models, used the way each one actually asks to be used: YuNet
        │                     detection on a 640×640 BGR tensor with per-head output validation and
        │                     global NMS, landmark → 112×112 affine alignment, SFace embedding on
        │                     raw RGB, L2-normalised
        ├── face-frame.ts     JPEG/PNG decode to RGBA, the colour-order and resize rules both models
        │                     depend on, and the bilinear warp the alignment runs through
        ├── face-capture.ts   one attempt end to end: settings, the per-instance frame limit, decode,
        │                     detect, embed, gallery read, decision, log row — and no attendance write
        │                     anywhere in it, because approval is a separate call
        ├── face-templates.ts encode → seal → open → decode, and the live gallery a match reads
        ├── face-match.ts     cosine similarity, the threshold and the ambiguity margin, with no DB
        │                     or crypto in sight so the rules can be argued with on their own
        ├── deletion.ts       the only code in the app that destroys rows: employee, department,
        │                     one face registration, reports window, whole-site reset. The
        │                     multi-table ones need runInTransaction(); the registration delete is
        │                     one statement, so the driver's implicit transaction already covers it
        ├── confirm-password.ts the shared re-check in front of every destructive action, throttled
        ├── directory.ts      the directory singleton: switch, link, password, listing query
        ├── public-profile.ts the DTO a public page is allowed to see, nothing else
        ├── attendance.ts     check-in / check-out / correction writes over sessions + events
        ├── qr.ts             credential issue, rotate, revoke, resolve a scan
        ├── share-tokens.ts   issue / revoke / reveal share tokens (hash + sealed copy)
        ├── share-links.ts    resolve a visitor's token, the gate on either entrance, and the path a
        │                     visitor who passes belongs at
        ├── log.ts            operational logging: one JSON line per event, credential-shaped keys
        │                     redacted — since the history table went this is the only logging
        └── account.ts        admin profile, password change, session-version bump
```

## Where to put a change

- **A new figure on a page** → a query in `src/server/queries/`, rendered by the page. Never in a
  component and never hardcoded.
- **A new form** → schema in `validation.ts`, action in `server/actions/` starting with
  `requireAdmin()`, presentational fields from `ui/field.tsx`.
- **A new column** → `db/schema.ts`, then `npm run db:generate` and review the SQL before
  `npm run db:migrate`.
- **A new visual style** → a token in `globals.css`, then a utility. Adding a hex value inside a
  component is a defect.
- **A new nav entry** → `components/layout/nav-items.ts`; the sidebar, the phone tab bar's More
  sheet and active state all read from that one list. An entry for one of the four everyday
  destinations (Employees, Reports, QR scanner, Face scanner) can also be promoted to a tab by
  adding it to `mobileTabs` in the same file.
- **A new public-facing field** → add it to `employee_public_profiles` (or the visibility map), then
  to the DTO in `server/public-profile.ts`. Never read `employees` directly in a public page: the
  DTO is the only reason a private column cannot leak onto a share link by accident.
- **A new destructive write** → the SQL goes in `server/deletion.ts`, behind `runInTransaction()` as
  soon as it spans more than one statement, and
  the action calls `confirmAdminPassword()` before a row is touched. Neither belongs anywhere else:
  one file is what makes the deletion order reviewable, and the password check is what makes an
  irreversible mistake need an intentional click.

## Excluded from version control

`.env*` (holds `DATABASE_URL`, `AUTH_SECRET`), `.neon` (branch link), `.next/`, `node_modules/`,
`.qa/` (throwaway browser screenshots) and `.qa-admin.json` (the temporary test admin's password).
Never echo those values into chat, logs or committed files.
