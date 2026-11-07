# Audit logging

Two record systems exist and they are not interchangeable. This document covers both and says which
one owns which fact.

| | Business audit trail | Operational log |
| --- | --- | --- |
| Table / sink | `audit_entries` in Neon | the process stdout, one JSON object per line |
| Answers | *who changed what, to which record, with what result* | *is this deployment working, and what just threw* |
| Written by | `src/server/audit.ts` (`recordAudit`, `recordSecurityAudit`) | `src/server/log.ts` (`logDebug` … `logCritical`) |
| Read by | the admin, at `/dashboard/audit-logs`, and by the CSV export | whoever runs the process, or the platform's log collector |
| Kept | for the company, until an operator decides otherwise | as long as the host keeps stdout |
| Contains secrets | never — enforced in `sanitiseDetails` | never — credential-shaped keys are dropped, `Error` reduced to name and message |

Related: [`security-guidelines.md`](security-guidelines.md) · [`database-schema.md`](database-schema.md) ·
[`deployment.md`](deployment.md)

---

## 1. The `audit_entries` row

```
id            uuid pk            admin_id      uuid → admins (on delete: set null)
category      audit_event_category (12 values, default 'system')
action        text               dotted namespace, e.g. `qr.regenerated`
outcome       audit_event_outcome (success | failure | denied | error, default 'success')
entity_type   text               entity_id   text      ← the record the action touched
summary       text               the one sentence the screen shows
details       jsonb              structured, sanitised, capped
created_at    timestamptz (default now, UTC)
```

Indexes: `(entity_type, entity_id)`, `(created_at)`, `(category, created_at)` — the history screen's
default shape — `(admin_id, created_at)`, and a **partial** `(outcome, created_at) WHERE outcome <>
'success'`, because only the non-success rows are ever listed on their own.

`admin_id` is nullable and set-null on deletion, so a security event with no signed-in person can be
recorded, and removing an admin account does not erase what the history says.

## 2. Categories and the actions in them

Every action below was observed in the running database or read out of the code that writes it; the
count column is what the branch held when Phase 4 closed (the table began with migration
`0006_phase5_audit_history`, so the numbers cover this branch's activity, not the app's whole life).

| Category | Actions | Notes |
| --- | --- | --- |
| `authentication` | `auth.login`, `auth.logout` | success paths, with `securityContext()` in details |
| `security` | `auth.login_failed`, `attendance.mark_rejected`, `department.create_rejected`, `department.rename_rejected`, `employee.create_rejected`, `employee.update_rejected`, `qr.scan_rejected`, `share.unlock_failed` | refusals and denials; written through `recordSecurityAudit`, which never throws |
| `admin_account` | `account.updated`, `account.password_changed` | password change bumps `session_version` and is the only global sign-out |
| `employee` | `employee.created`, `employee.updated`, plus status changes | an employee is never hard-deleted, so there is no delete action |
| `department` | `department.created`, `department.renamed`, activation | |
| `qr` | `qr.issued`, `qr.regenerated`, `qr.revoked` | issued inside the same CTE as the credential row |
| `attendance` | `attendance.check_in`, `attendance.check_out`, `attendance.corrected` | the correction entry keeps the reason and supersedes rather than rewrites |
| `public_profile` | `profile.published`, `profile.unpublished`, `profile.updated`, `profile.visibility_changed`, `profile.password_changed`, `profile.link_revoked`, `profile.link_regenerated`, `profile.card_qr_changed`, `profile.hidden_on_deactivation` | |
| `public_directory` | `directory.enabled`, `directory.disabled`, `directory.description_updated`, `directory.password_changed`, `directory.link_revoked`, `directory.link_regenerated`, `directory.listing_enabled`, `directory.listing_disabled` | |
| `export` | `export.<kind>.<format>`, e.g. `export.audit_history.csv`, `export.qr_card.pdf`, `export.employee_profile.pdf` | every route that hands out a file calls `recordExport`, so the reports window, one employee's attendance window, the profile and card PDFs and the history CSV all write their own row. Nothing personal from the file is copied into the entry — the format and the window are enough to see what went out |
| `settings` | `settings.updated` | company name, timezone, clock rules, working days |
| `system` | — | the column default, for a row written without a category; nothing in the app uses it deliberately |

## 3. What is guaranteed about a write

- **Every caller awaits it.** A history write that fails fails the action: an unrecorded change to an
  attendance fact, a credential or a publication is the one outcome this portal will not offer.
- **The exception is security events**, deliberately. `recordSecurityAudit` catches and logs, because
  a broken history row must not become a second failure on top of the one being reported — a
  locked-out admin or a flooded login form is the attacker's win.
- **Atomic where it must be.** The Neon HTTP driver has no cross-statement transaction, so
  `server/qr.ts` and `server/attendance.ts` write the business row *and* its history row in one SQL
  statement through `AUDIT_INSERT_COLUMNS`, using CTEs. Everything else writes the row after the
  change it describes.
- **Correlation.** A single admin action that produces several rows carries a request-scoped id
  through `correlationSuffix`, printed in the summary as `· ref a1b2c3d4`. It identifies the burst,
  not the person or the machine.

## 4. What may never land in `details`

`sanitiseDetails` enforces the shape instead of trusting the caller:

- any key matching
  `password|passwd|secret|token|credential|cookie|authorization|api_key|hash|ciphertext|cipher|iv|tag|otp|magic|connection`
  is **dropped**, at the top level and one level down;
- values are scalars, dates become ISO strings, arrays keep at most 12 scalar items, objects nest one
  level and stop at 24 keys, strings are control-character-stripped, whitespace-collapsed and capped
  at 160 characters;
- `identifierBucket` / `addressBucket` put a salted HMAC-SHA256 prefix of an email or IP in place of
  the value, so "this source tried that account eleven times" stays recognisable without the history
  becoming a log of every address ever typed. Rotating `AUTH_SECRET` changes the buckets.

The probes assert all of this from outside: they scan `audit_entries.details` for the app's own
env-var values, for password hashes, and for token material after exercising every flow, and they
assert the serialised public DTO carries no private column.

## 5. Append-only, in practice

No screen, server action or route updates or deletes an `audit_entries` row — there is no such code
path in `src/`. The only deletions in the repository sit in `scripts/` QA harnesses, and they delete
**only the rows their own probe fixtures created**, matched by the fixture id. That is stated here
rather than hidden: the guarantee is about the application, and a database operator with Neon access
can still edit the table, which is why §7 treats retention as an operator decision.

## 6. The history screen — `/dashboard/audit-logs`

- **Stat cards**: total events, distinct administrators, and the non-success outcomes in the last 30
  days, computed in SQL against the real table (no figure is counted from the current page).
- **Filters** (`src/lib/audit-filter-keys.ts`, validated in `filters.ts`): category, outcome,
  administrator, free-text search over summary and action, and a company-local calendar date range.
  Anything unrecognised in the query string falls back to the default rather than reaching SQL.
- **Table**: 25 rows a page (`AUDIT_PAGE_SIZE`), six columns — timestamp in company time,
  administrator, action + summary, category badge, target (`entity_type · id prefix`), result badge.
  Colour is never the only signal: each outcome also says its name.
- **Detail page** `/dashboard/audit-logs/<id>`: the full row — summary, who, category, action,
  outcome, both timestamp forms, the target, and the sanitised `details` rendered as a readable
  list — with a link back to the filtered history.
- **Mobile**: below `sm`, the table is replaced by cards that lead with timestamp and summary.
- **CSV**: `/dashboard/audit-logs/export` applies the *same* validated filters, caps at
  `AUDIT_EXPORT_CAP` = 5000 rows rather than dumping the table, writes both company-local and UTC
  timestamps, and records the download itself as `export.audit_history.csv`.

## 7. Retention and volume — the honest position

There is **no automatic retention, archival or purge job** in this application. Nothing deletes old
history, and no setting controls it. Consequences and the operator's options:

- The table grows with every administrative action, so on a busy deployment it is the fastest-growing
  table after attendance. The partial outcome index keeps the "what went wrong" queries cheap, but the
  screen's default window is what protects it in practice.
- A retention rule needs a decision the code should not make alone (legal hold, who authorises a
  purge, whether a purge itself is audited). Until that decision exists, an operator who wants one
  runs it outside the app — e.g. a scheduled Neon-side job that copies rows older than N months to
  storage and then deletes them — and records the purge in the same table it is purging, or in the
  deployment's own log.
- `npm run db:backup` (`scripts/_backup_db.mts`) snapshots all eleven tables, `audit_entries`
  included, to a timestamped JSON file under `.qa/backups/` (git-ignored). Run it before
  `npm run db:migrate` and before anything bulk. The file holds what the database holds — hashes and
  sealed credentials too — so it is treated like a connection string, never committed and never
  pasted anywhere. Restore is a Neon branch/point-in-time operation, described in
  [`deployment.md`](deployment.md); the snapshot is for comparison and forensics, not replay.

Related design rule, from `AGENTS.md`: never reset the Neon database, and never delete an employee or
attendance record — the history table is the reason those rules can be trusted afterwards.

## 8. Operational logging (`src/server/log.ts`)

- One JSON object per line to stdout: `{ level, event, message, at, ...context }`, levels
  `debug|info|warn|error|critical`.
- `LOG_LEVEL` raises the threshold (default `info`); `LOG_ENABLED=0` silences it entirely for a
  deployment that wants a clean process log — audit entries keep working either way.
- The same credential-shaped-key filter as the audit trail drops secrets from context; arrays and
  objects are reduced to a count; an `Error` becomes `Name: message` (truncated) because a stack
  trace repeats file paths and a driver's message can quote the connection string it failed to open.
- Event names follow `module.thing` (`auth.login_blocked`, `health.database_unreachable`,
  `audit.security_write_failed`) so a log collector can filter on them.
- **No external monitoring provider is configured.** `emit` in `log.ts` is the single place one would
  attach; adding a vendor is a deliberate decision, not a default, and the project rule says not to
  introduce unnecessary external services.
