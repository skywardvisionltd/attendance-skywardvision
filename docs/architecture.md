# Architecture

Skyward Vision Attendance Tracker is a single-admin internal tool built on Next.js 16 App Router
with React Server Components, Drizzle ORM and one Neon PostgreSQL branch. There is no client-side
data layer: every number on screen is produced by a server query against Neon at request time.

## Request path

```
browser
  → middleware-free App Router (src/app)
  → segment layout (dashboard/layout.tsx → AuthenticatedShell → requireAdmin)
  → page (server component, `export const instant = false`)
  → <Suspense> boundary with the data component inside it
  → src/server/queries/*  (read)   |   src/server/actions/*  (write)
  → src/db/client.ts (neon-http + drizzle)
  → Neon Postgres
```

A public share page takes the same shape with the auth step replaced by token resolution:

```
visitor → /p/[token] · /p/[token]/attendance · /directory/[token]
  → PublicShell (instant = false, `await connection()`, robots: noindex)
  → src/lib/share-secret.ts   shape-check the address before touching the database
  → src/server/share-links.ts hash the token, find the live share_tokens row
  → src/server/profiles.ts · directory.ts
      unavailable → one "This link no longer opens" panel, status 200
      password set + no grant cookie → ShareGateForm
      granted → src/server/public-profile.ts → the approved-field DTO → the page
```

Writes go through Server Actions only. A successful action either `redirect()`s to the same route
with a flag (`?saved=1`, `?created=1`) that the page turns into a flash message, or returns a typed
`FormState` so the form can render field errors inline. There is no optimistic write and no
component-state storage: if the database did not accept it, the UI does not claim it did.

## Layers

| Layer | Location | Rule |
| --- | --- | --- |
| Routes | `src/app/**/page.tsx` | Server components. Thin: parse params, compose components. |
| Public routes | `src/app/p/[token]`, `src/app/directory/[token]` | No auth, no `employees` reads, `noindex`. Everything they show comes from the approved-field DTO. |
| Layout shell | `src/app/dashboard/layout.tsx` | Session check + `DashboardShell` (sidebar, topbar, clock). |
| Feature components | `src/components/<feature>/` | One folder per feature domain. |
| Primitives | `src/components/ui/` | Presentational only, no queries, no feature knowledge. |
| Reads | `src/server/queries/` | Pure data access + aggregation. `server-only`. |
| Writes | `src/server/actions/` | `"use server"`, `requireAdmin()` first (or no auth at all, for `unlockShareAction`), Zod parse, then Drizzle. |
| Domain services | `src/server/{profiles,directory,attendance,qr,account,share-tokens,share-links}.ts` | The rules that are not data access or HTTP: visibility, publication state, credential life, sealing. |
| Public projection | `src/server/public-profile.ts` | The only module allowed to turn profile rows into what a visitor may see. |
| Printed artefacts | `src/server/exports/` | pdfkit / svg-to-pdfkit / exceljs. Server-side only; a document is assembled from the same queries the screen uses. |
| Validation | `src/server/validation.ts` | Single Zod schema per form; `fieldErrors()` maps issues to inputs. |
| Domain helpers | `src/lib/` | Time, session, auth, password, search params, throttling, token sealing. |
| Data | `src/db/` | `schema.ts` (source of truth) and `client.ts` (lazy connection). |

## Authentication and authorization

- One admin account model. Employees never have logins; they are records with a QR credential.
- Passwords are scrypt hashes (`src/lib/password.ts`); the bootstrap path is
  `npm run admin:create`, never a UI signup and never seeded credentials.
- Sessions are an HMAC-SHA256-sealed, httpOnly, SameSite=Lax cookie (`src/lib/session.ts`) carrying
  `{ adminId, expiresAt, ver }` with a 30-day life. The seal is compared with `timingSafeEqual`, and
  `readSession()` awaits `connection()` so an expired seal can never be prerendered. `ver` is
  `admins.session_version`: changing the password bumps it and every cookie already issued stops
  matching, without needing a server-side session store.
- `requireAdmin()` redirects to `/login`. It runs in the dashboard layout **and** in every segment
  that reads data, because App Router renders a page segment concurrently with its layout: a layout
  check alone lets the segment's SQL run and stream before the redirect lands. Server Actions call
  it as the first statement.
- Login attempts are throttled per `ip|email` in memory (`src/lib/login-throttle.ts`) and the
  failure message is deliberately indistinguishable between unknown email and wrong password.

## Rendering model

Cache Components are enabled. Consequences the code relies on:

- Anything uncached (`cookies()`, DB reads, `new Date()`) sits inside a `<Suspense>` boundary so the
  route shell can still prerender; `export const instant = false` marks auth-gated segments as
  never-instant.
- Request time is obtained once via `requestTime()` and passed down as an ISO string, so a page has
  a single "now" instead of one per component.
- Filter, sort and pagination state lives entirely in the URL (`src/lib/search-params.ts`). Links
  are plain `<a>` navigations built by `hrefWith()`, which is why every control survives a refresh
  and no client store is needed.

## Performance

Where the time actually goes was measured on a production build (§7 of
[`deployment.md`](deployment.md)): `/api/health` — one settings read and nothing else — answers in
about 265 ms from this machine, and every page sits a small multiple of that above it. Rendering is
not the cost; the round trip to Neon is. A host in the branch's region should move the pages toward
that floor, which is why nothing here chases a render-time micro-optimisation.

What the code does about it:

- **One round trip per read.** A screen issues one query (the attendance screen fetches its
  departments, roster, summary and session rows concurrently with `Promise.all`), and there is no
  `use cache` anywhere: every number on screen is a live read, which is the trade the data-honesty
  rule asks for.
- **One statement per write.** The HTTP driver cannot span statements in a transaction, so a
  check-in is one CTE that writes the session row and its proving event together and returns which
  of the three outcomes happened. That removes a round trip *and* makes a half-recorded write
  impossible. Where one operation genuinely spans tables — the destructive deletes — the statements
  go through `runInTransaction()` in `src/db/client.ts`, which uses the raw driver's transaction
  endpoint: all-or-nothing, and `scripts/_test_deletions.mts` proves the rollback.
- **Every list is bounded.** 12 rows on the roster page, the attendance table clamped between 10 and
  200 rows a page (default 50), 25 rows per reports-breakdown page, the directory capped at 200
  matches with a "showing the first 200" line under it, and the photograph fetch length-capped before
  a single byte is parsed.
- **Indexes match the screen's shape.** `(employee_id, work_date)` unique on `attendance_sessions`
  plus `(work_date)` for the day view, `(employee_id, occurred_at)` and `(occurred_at)` on
  `attendance_events`, the partial unique `qr_credentials_one_live_per_employee`,
  `share_tokens_token_hash_unique`, and the indexes `database-schema.md` lists per table.

What has not been measured: the `EXPLAIN (ANALYZE, BUFFERS)` runs recorded here were made against the
activity-history queries, and that table was dropped with the feature (migration
`0008_slow_sprite.sql`), so the numbers went with it. The access paths above are read from
`src/db/schema.ts` and matched against the queries by hand; nothing re-confirms them against the live
branch, though `scripts/_qa_db_integrity.mts` does check that schema, database and Drizzle agree.

What has not been done, deliberately: no query cache, no read replica, no CDN, no load test, and no
`SELECT *` widened to cover a screen that needs eight columns.

## Time

All instants are stored as `timestamptz` in UTC. `company_settings.timezone` (default
`Asia/Karachi`) is a *presentation* setting only; changing it never rewrites a stored event.
`src/lib/time.ts` owns the conversions: `rangeBounds()` turns a company-local date window into UTC
bounds, `companyDayOf()` groups events into company calendar days, and the formatters render wall
clocks. Date-only values (`employees.hire_date`) use `mode: "string"` so a calendar date is not
shifted through the server timezone.

## Design system

Tokens are declared once in `src/app/globals.css` as CSS variables and exposed as Tailwind utilities
(`bg-surface`, `text-navy`, `text-cyan-deep`, `border-line`, `divide-line-soft`, …). The palette is
white `#FFFFFF`, navy `#101727`, cyan `#0196C8`, dark grey `#333333` in roughly 50/20/20/10, with
derived tints for state (positive/caution/negative) and Inter + Lucide throughout. Components use
the tokens; one-off hex values are not permitted.

## Two kinds of bearer secret

The portal hands out two unguessable strings and keeps neither in the clear.

| | attendance QR credential | public share link |
| --- | --- | --- |
| Generator | `src/lib/qr-secret.ts` | `src/lib/share-secret.ts` |
| Entropy | 192 bits, 24 bytes | 256 bits, 32 bytes |
| Stored as | `token_hash` + AES-256-GCM (`token_ciphertext/iv/tag`) | the same shape |
| Key | `QR_CREDENTIAL_KEY` | `SHARE_TOKEN_KEY` |
| Opens | the check-in flow on `/dashboard/scanner` | `/p/[token]`, `/directory/[token]` |
| Lifetime | one live row per employee (partial unique index), rotation revokes the old | revoked or regenerated, then permanently dead |

Different keys, different tables, different code paths: a profile link never authenticates a scan
and a scanned credential never resolves a page. The plaintext exists in exactly two places — inside
the sealed columns, and in the HTML of the admin's own screen so it can be copied — never in a
query string the server logs, an export, a process-log line, or a console line in any harness. The
process log does carry row ids — `employee_id`, `admin_id`, the share link's `share_tokens` row id —
because an id names a record without disclosing a secret.

A share link is a bearer token, so the shape is checked before the database is touched
(`isShareToken`), and the row is looked up by hash — a leaked `share_tokens` table still would not
hand anyone a usable link. An optional password in front of a link sets the `sv_share` grant cookie
(`src/lib/share-access.ts`, 8 hours, HMAC-sealed, carrying the token row id plus a fingerprint of
the gate, so changing or removing a password retires older cookies). Attempts are throttled per
link, not per IP, so one visitor guessing a password cannot lock the office out.

## Printed artefacts

Cards, profile documents and the public attendance PDF are assembled server-side in
`src/server/exports/` with pdfkit + svg-to-pdfkit; reports also go out as CSV and XLSX through
exceljs. Nothing in a PDF is fetched or rendered by the browser, so a card is the same file whatever
prints it. Two rules keep the artefacts honest:

- **Scope is structural.** A document built for `scope=public` is assembled from the same
  `PublicProfileView` the public page uses, not from a filtered copy of the internal record — a
  private column cannot slip into a handed-out PDF.
- **A download is an authorisation.** Each export route re-resolves the viewer (admin session, or a
  live token plus its gate) before writing a byte. `/p/[token]/attendance/export` on a closed or
  gated link returns the gate, not a file.
- **One export keeps a paper layout.** The Employees Monthly Record workbook
  (`src/server/exports/monthly-record-workbook.ts`) is the exception to the tabular `sendReport` path:
  the owner's register has a merged title band, a floating lockup and two identically laid out `IN` /
  `OUT` sheets, so it is built directly with exceljs. It still re-checks the admin, re-queries the
  month and logs the download like every other file, and it writes only what
  `attendance_sessions` holds — an empty day is an empty cell.

## Operational logging (`src/server/log.ts`)

Since the activity history was removed at the owner's request, the process log is the only record this
application keeps of anything. It answers *is this deployment working, and what just refused* — not
*who changed what*, which nothing answers any more (see §5 of
[`security-guidelines.md`](security-guidelines.md)).

- One JSON object per line: `{ ts, level, msg, ...context }`, levels `debug|info|warn|error|critical`.
  `warn` and above go to stderr, the rest to stdout, so a drain can split them by stream.
- `LOG_LEVEL` raises the threshold (default `info`); `LOG_ENABLED=0` silences it entirely.
- A context key matching
  `password|passwd|secret|token|credential|cookie|authorization|api_key|hash|ciphertext|cipher|otp|connection|database_url`
  is written as `"[redacted]"` rather than dropped, so the shape of the call survives; arrays and
  plain objects become a count, an `Error` becomes `Name: message` truncated at 300 characters
  because a stack trace repeats file paths and a driver's message can quote the connection string it
  failed to open, and one line carries at most 12 context keys.
- The event names that exist today, each read out of the source that writes it:

| Event | Level | Fields | Written by |
| --- | --- | --- | --- |
| `auth.login_failed`, `auth.login_blocked` | warn | none — neither the address nor the typed email is kept | `src/server/actions/auth.ts` |
| `admin.confirm_failed` | warn | `action` = the scope being confirmed (`employee.delete`, `department.delete`, `attendance.delete_range`, `site.reset`) | `src/server/confirm-password.ts` |
| `qr.scan_rejected` | warn | `reason` (`unreadable`, `unknown`, `revoked`, `inactive`, `missing_employee`), `stage` (`confirm` when the dialog was posted) | `src/server/actions/attendance.ts` |
| `qr.credential_issued`, `qr.credential_revoked` | info | `employee_id`, `admin_id`, and for a revoke the count retired | `src/server/qr.ts` |
| `share.unlock_failed`, `share.unlock_blocked` | warn | `kind` of the share, or the first 40 characters of the gate reference | `src/server/actions/share.ts` |
| `share.token_unreadable` | warn | `link_id` | `src/server/share-tokens.ts` |
| `export.downloaded` | info | `action` = `export.<kind>.<format>` (`report`, `employee_attendance`, `employee_profile`, `qr_card`), `entity_id`, `admin_id`, plus what the caller added: row count and window for a report or an attendance export, `scope` for a profile PDF. The admin's name and the human-readable summary the dialog shows are deliberately not logged | `src/server/exports/download.ts` |
| `public.summary_downloaded`, `public.slug_summary_downloaded` | info | `profileId` or `employeeId`, and the period asked for | the two public attendance export routes |
| `health.database_unreachable` | critical | `probe` | `src/app/api/health/route.ts` |

- A successful sign-in, an employee created, a profile published, a settings change and a completed
  destructive action write **no** log line at all. Those are the facts the removed history table used
  to hold, and they are gone; `qr.ts` is the one place that still names its actor in the log, and only
  because a credential issue has no other record.
- **No external monitoring provider is configured.** `emit` in `log.ts` is the single place one would
  attach; adding a vendor is a deliberate decision, not a default, and the project rule says not to
  introduce unnecessary external services. No log shipping target exists — see §9 of
  [`deployment.md`](deployment.md).

## Deliberate limits

- A profile must be published before its public documents are offered: an unpublished profile
  answers those requests with 409 rather than a file.
- A closed share link answers status 200 with the "This link no longer opens" panel, deliberately —
  a 404 would confirm which addresses once existed, and under Cache Components a streamed not-found
  render leaves a visitor without JavaScript staring at a blank page.
- There is no history table and no history screen. Who changed what is answered by nobody: the
  process log carries refusals and downloads, not successes. `npm run db:studio` shows the current
  rows, which is the closest thing left to an account of the past.
- Photographs are an https URL an admin pastes (`employees.photo_url`), fetched for PDFs through the
  SSRF-guarded `exports/photo.ts`. There is no upload path — that needs object storage.
- Attendance is only ever recorded through the explicit check-in / check-out flow on the scanner (or
  a typed correction). Reading a QR image on screen records nothing.
