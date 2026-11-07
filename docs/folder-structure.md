# Folder structure

```
.
├── AGENTS.md                 agent rules handed to every coding session (also rewritten by `next dev`)
├── PROJECT_PLAN.md           scope, phase status, working agreement
├── README.md                 setup, commands, first admin
├── docs/                     this folder
├── drizzle/                  generated SQL migrations + `meta/` journal
├── drizzle.config.ts         schema → dialect `postgresql`, out `./drizzle`
├── neon.ts                   artifact written by `neon init`
├── scripts/
│   ├── migrate.ts            applies ./drizzle to the branch in DATABASE_URL
│   ├── create-admin.ts       interactive-ish admin bootstrap; scrypt hash, no seeding
│   ├── ensure-qr-key.ts      writes QR_CREDENTIAL_KEY into .env.local if it is missing
│   ├── ensure-share-key.ts   same for SHARE_TOKEN_KEY
│   ├── _test_*.mts           Phase 1–3 suites run against Neon (qr, attendance, exports, daily,
│   │                         reports, employee history, account, departments/settings)
│   ├── _qa_public_pages.mts  Phase 4 HTTP suite: the three share surfaces
│   ├── _qa_admin_screens.mts Phase 4 HTTP suite: the admin share screens
│   ├── _qa_phase4_docs.mts   Phase 4: unpacks the four PDFs and reads their text
│   ├── _qa_security_probes.mts Phase 4: HTTP authorisation, headers, token and leak probes
│   ├── _qa_db_integrity.mts  Phase 4: schema ↔ database ↔ Drizzle reconciliation over SQL
│   ├── _qa_phase5_audit.mts  Phase 4: the audit trail — writes, read screen, filters, CSV export
│   ├── _qa_viewports.mts     Phase 4: headless Chrome at eight widths, overflow + screenshots
│   ├── _qa_accessibility.mts Phase 4: headless Chrome WCAG 2.2 AA audit (names, contrast, focus…)
│   ├── _qa_click_through.mts Phase 4: the same flows driven through the real DOM over CDP
│   ├── _qa_regression.mts    Phase 4: the thirteen non-browser suites in order, one child process each
│   ├── _measure_cold.mts     Phase 4: one cold and one warm request per surface, for deployment §7
│   ├── _qa_state.ts          shared capture / restore of the live public state for the browser suites
│   ├── _backup_db.mts        `npm run db:backup`: row counts of every table into .qa/backups/
│   └── _probe_*.mts · _audit_db.mts · _verify_db.mts · _ids.mts · _mint_session.mts · _peek_*.mts ·
│       _contrast_calc.mts    ad-hoc inspection
├── public/
│   ├── SKYWARD_LOGO.svg      supplied full lockup — login, expanded sidebar, profile
│   └── SKYWARD_LOGO_ICON.svg supplied mark — collapsed sidebar, mobile, browser icon
└── src/
    ├── app/
    │   ├── globals.css       all design tokens; nothing else declares a hex colour
    │   ├── layout.tsx        root html/body, Inter, metadata
    │   ├── page.tsx          `/` — bounces to /dashboard or /login
    │   ├── login/page.tsx    admin sign-in
    │   ├── not-found.tsx · error.tsx
    │   ├── icon.svg          browser tab icon (the supplied mark)
    │   ├── api/
    │   │   ├── employees/[id]/qr/route.ts   the credential QR as an image, admin session required
    │   │   └── employees/search/route.ts    name/code lookup for the scanner, admin session required
    │   ├── p/[token]/
    │   │   ├── page.tsx                     the unlisted profile
    │   │   ├── attendance/page.tsx          approved aggregate summary
    │   │   └── attendance/export/route.ts   that summary as a PDF
    │   ├── directory/[token]/page.tsx       the public directory
    │   └── dashboard/
    │       ├── layout.tsx    AuthenticatedShell: requireAdmin + DashboardShell
    │       ├── page.tsx      Overview: greeting, six DB stats, attendance + roster sections
    │       ├── loading.tsx   shell skeleton
    │       ├── employees/    list · new · [id] · [id]/edit · [id]/card · [id]/card-export · [id]/profile-export
    │       ├── attendance/   range + filters, stat cards, session table / mobile cards,
    │       │                 employees/[employeeId] + export
    │       ├── scanner/      camera QR check-in / check-out, manual search fallback
    │       ├── reports/      aggregates: daily, department, per-employee + export
    │       ├── departments/  create, search, edit, activate/deactivate, counts
    │       ├── audit-logs/   the activity history: stats, filters, table + mobile cards, 25/page
    │       │                 and CSV export · [id]/ one event with its sanitised detail
    │       ├── public-profiles/ roster-wide publish / revoke / directory-listing controls
    │       ├── directory/    the public switch, its link and password, live preview
    │       └── settings/     company info + attendance preferences · account (credentials)
    ├── components/
    │   ├── ui/               primitives, no queries and no feature knowledge
    │   │   ├── avatar.tsx avatar-frame.tsx avatar-photo.tsx badge.tsx button.tsx card.tsx
    │   │   ├── copy-link.tsx dialog.tsx field.tsx filter-controls.tsx form-outcome.tsx
    │   │   ├── menu.tsx page.tsx pagination.tsx stat.tsx states.tsx table.tsx index.ts
    │   ├── brand/brand.tsx   BrandLogo · BrandIcon · BrandHeader over the supplied assets
    │   ├── layout/           dashboard-shell · sidebar-nav · nav-items · admin-footer · company-clock
    │   ├── dashboard/        activity-feed · present-list
    │   ├── employee/         employee-identity · employee-card · employee-filters · employee-form ·
    │   │                     employee-actions · qr-panel · qr-actions · print-button
    │   ├── attendance/       session-table · session-status · attendance-filters · range-presets ·
    │   │                     employee-attendance · employee-history · daily-table · day-status ·
    │   │                     date-navigation · attendance-range-bar · correct-session-form
    │   ├── scanner/          qr-scanner (jsqr + camera) · manual-search · scan-confirmation
    │   ├── reports/          activity-bars · breakdown-bars · exception-table · export-links · view-tabs
    │   ├── audit/            audit-filter-bar (the eight URL-state history filters)
    │   ├── department/       department-actions (create form + row menu)
    │   ├── public/           public-shell (header with the Admin dashboard button, print chrome,
    │   │                     ShareUnavailable) · share-gate-form (password gate)
    │   ├── public-profile/   public-profile-section · profile-forms · profile-actions ·
    │   │                     share-link-panel
    │   ├── directory/        directory-card · directory-filters · directory-admin-actions
    │   └── settings-form.tsx login-form.tsx account-forms.tsx
    ├── db/
    │   ├── schema.ts         the source of truth for tables, enums and indexes
    │   └── client.ts         lazy `neon()` + drizzle instance, reads DATABASE_URL
    ├── lib/
    │   ├── auth.ts           getAdmin / requireAdmin / signIn / signOut
    │   ├── session.ts        HMAC-sealed httpOnly cookie, carries the admin's session version
    │   ├── password.ts       scrypt hash + constant-time verify
    │   ├── login-throttle.ts in-memory limiter behind both sign-in and share-gate attempts
    │   ├── qr-secret.ts      credential token: generate / hash / AES-256-GCM seal / payload wrap
    │   ├── share-secret.ts   the same shape for share links, under its own key
    │   ├── share-access.ts   the `sv_share` grant cookie a passed password sets
    │   ├── public-url.ts     APP_URL plus the /p and /directory path builders
    │   ├── qr-art.ts         navy-on-white QR as SVG (pages) or PNG (cards), via `qrcode`
    │   ├── time.ts           UTC ↔ company timezone, range bounds, formatters, requestTime()
    │   ├── date-range.ts     presets (today / 7 / 30 / month) and `from`/`to` resolution
    │   ├── week-days.ts      mon–sun keys, labels and ordering
    │   ├── search-params.ts  typed readers for the URL state + `toLinkParams`
    │   ├── audit-filter-keys.ts the eight query-string keys the history screen reads and writes
    │   ├── like.ts           escaped ILIKE pattern helper
    │   └── plural.ts         "1 employee" / "3 employees"
    └── server/
        ├── validation.ts     Zod schemas + `fieldErrors()`
        ├── queries/          settings · employees · departments · attendance · dashboard (barrel: index.ts)
        ├── actions/          auth · employees · departments · settings · account · qr · attendance ·
        │                     profiles · directory · share
        ├── exports/          card · profile-document · document (pdfkit) · report-tables · workbook ·
        │                     csv · photo (SSRF-guarded fetch of an admin-typed image URL) · builders ·
        │                     brand · download
        ├── reports/          dataset.ts — the one aggregation the reports page and its exports share
        ├── profiles.ts       the public-profile domain: visibility map, publish / revoke / password, audited
        ├── directory.ts      the directory singleton: switch, link, password, listing query
        ├── public-profile.ts the DTO a public page is allowed to see, nothing else
        ├── attendance.ts     check-in / check-out / correction writes over sessions + events
        ├── qr.ts             credential issue, rotate, revoke, resolve a scan
        ├── share-tokens.ts   issue / revoke / reveal share tokens (hash + sealed copy)
        ├── share-links.ts    resolve a visitor's token and verify a gate password
        ├── audit.ts          recordAudit() — the only writer of audit_entries
        ├── log.ts            operational logging: one JSON line per event, secrets stripped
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
- **A new nav entry** → `components/layout/nav-items.ts`; the sidebar, mobile drawer and active
  state all read from that one list.
- **A new public-facing field** → add it to `employee_public_profiles` (or the visibility map), then
  to the DTO in `server/public-profile.ts`. Never read `employees` directly in a public page: the
  DTO is the only reason a private column cannot leak onto a share link by accident.

## Excluded from version control

`.env*` (holds `DATABASE_URL`, `AUTH_SECRET`), `.neon` (branch link), `.next/`, `node_modules/`,
`.qa/` (throwaway browser screenshots) and `.qa-admin.json` (the temporary test admin's password).
Never echo those values into chat, logs or committed files.
