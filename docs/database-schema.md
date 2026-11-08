# Database schema

PostgreSQL on Neon (project `restless-leaf-71259411`, region `aws-us-east-1`, branch from
`neon init`). The Drizzle definition in `src/db/schema.ts` is the source of truth; `drizzle/`
holds the applied SQL. Change the schema by editing `schema.ts` then `npm run db:generate` and
`npm run db:migrate` — never by hand-editing a migration that is already live.

Conventions: `uuid` primary keys (`smallint` for the settings singleton), `text` for names and
codes, `timestamptz` for every instant, snake_case columns mapped to camelCase properties, and
explicit indexes for the columns the dashboard filters on.

## `admins`

The only login surface. One row is normal; nothing in the app creates rows except
`npm run admin:create`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | `gen_random_uuid()` |
| `username` | text NOT NULL | unique index `admins_username_unique`; identifies the account on the admin screen — the login form still asks for the email |
| `email` | text NOT NULL | unique index `admins_email_unique`; the sign-in identifier, matched case-insensitively after trim |
| `password_hash` | text NOT NULL | scrypt, never reversible |
| `full_name` | text NOT NULL | shown in the sidebar footer |
| `session_version` | integer NOT NULL | bumped to sign every device out |
| `last_login_at` | timestamptz | updated on successful sign-in |
| `created_at` / `updated_at` | timestamptz NOT NULL | `now()` |

## `company_settings`

Singleton at `id = 1`, guarded by `company_settings_singleton`. Reads fall back to defaults if the
row is missing; `updateSettingsAction` writes it with `onConflictDoUpdate` so a second row can
never appear.

| Column | Type | Default | Used by |
| --- | --- | --- | --- |
| `id` | smallint PK | `1` | |
| `company_name` | text NOT NULL | | header, login, exports |
| `timezone` | text NOT NULL | `'Asia/Karachi'` | every display formatter; presentation only |
| `standard_check_in` | text NOT NULL | `'09:00'` | lateness + expected-day maths |
| `standard_check_out` | text NOT NULL | `'17:00'` | expected-day maths |
| `late_grace_minutes` | integer NOT NULL | `10` | check-ins after start + grace count as late |
| `working_days` | text[] NOT NULL | `{"mon"…"fri"}` | keys `mon`–`sun`; non-working days still record |
| `updated_at` | timestamptz NOT NULL | `now()` | |

The Phase 4 public-directory columns that once lived here (`public_directory_enabled`,
`public_directory_token`) were dropped by `0005_square_the_professor.sql`; that switch now lives in
`directory_settings`, which can be enabled and revoked independently of attendance preferences.

## `departments`

Added in migration `0001` to replace the free-text label on `employees`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `name` | text NOT NULL | unique index `departments_name_unique` |
| `active` | boolean NOT NULL | default true; inactive departments stay assignable in history |
| `created_at` / `updated_at` | timestamptz NOT NULL | |

## `employees`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_code` | text NOT NULL | unique index `employees_code_unique`; validated on every write |
| `full_name` | text NOT NULL | |
| `department` | text | **legacy** free text, kept for record preservation; `department_id` is authoritative |
| `department_id` | uuid → `departments.id` | `ON DELETE SET NULL`, indexed; null renders as "No department" |
| `designation` | text | |
| `email` | text | normalised to lowercase, no verification flow |
| `phone` | text | |
| `photo_url` | text | https image link, validated by `profileImageUrl`; rendered by `Avatar` and, when the profile's `photograph` visibility flag is on, on the public page and card |
| `hire_date` | timestamp **without** tz, `mode: "string"` | a calendar date, deliberately not an instant |
| `status` | `employee_status` (`active`\|`inactive`) NOT NULL | soft state — never a delete |
| `created_at` / `updated_at` | timestamptz NOT NULL | |

Deactivating an employee is an `UPDATE`. Nothing in the app issues a destructive delete on this
table, which is what keeps historical attendance readable.

The `public_profile_token` / `public_profile_enabled` columns Phase 1 wrote here were dropped by
`0005_square_the_professor.sql`. Public sharing state is a separate concern from the HR record, so
it now lives entirely in `employee_public_profiles` and `share_tokens`.

## `qr_credentials`

Rotable credential behind each employee's QR. A row is live while `revoked_at IS NULL`, and
`qr_credentials_one_live_per_employee` (a partial unique index on `employee_id` where `revoked_at
IS NULL`) makes that a database guarantee, not a UI convention.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_id` | uuid → `employees.id` NOT NULL | `ON DELETE CASCADE`, indexed |
| `token_hash` | text NOT NULL | unique index `qr_credentials_token_hash_unique`; what a scanned token is matched against |
| `token_ciphertext` / `token_iv` / `token_tag` | text NOT NULL | the token sealed under AES-256-GCM with `QR_CREDENTIAL_KEY`, so an admin can redraw the same QR |
| `issued_at` | timestamptz NOT NULL | `now()` |
| `revoked_at` | timestamptz | set to retire a credential |

The plaintext token is never stored in a column and never reaches a log, an export or an audit row.
`scripts/ensure-qr-key.ts` creates `QR_CREDENTIAL_KEY` if `.env.local` lacks one.

## `attendance_sessions`

The current-state projection: one row per employee per company work date. `attendance_events`
remains the append-only history behind it, and `attendance_sessions_employee_day_unique` is what
rejects a second scan for the same day at the database level.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_id` | uuid → `employees.id` NOT NULL | `ON DELETE CASCADE` |
| `work_date` | date NOT NULL | company-timezone calendar date captured at check-in; never re-derived |
| `status` | `attendance_session_status` (`open`\|`complete`) NOT NULL | default `open` |
| `late` | boolean NOT NULL | judged at check-in against then-current `standard_check_in` + grace, so a later settings change cannot rewrite history |
| `source` | `attendance_source` (`qr`\|`manual`) NOT NULL | how the session was produced |
| `check_in_at` | timestamptz NOT NULL | UTC instant |
| `check_out_at` | timestamptz | null while open |
| `duration_seconds` | integer | set at check-out |
| `check_in_credential_id` | uuid → `qr_credentials.id` | `ON DELETE SET NULL` |
| `check_in_admin_id` / `check_out_admin_id` | uuid → `admins.id` | `ON DELETE SET NULL`; who scanned or typed |
| `corrected_at` / `corrected_by_admin_id` | timestamptz / uuid | set by a manual correction |
| `created_at` / `updated_at` | timestamptz NOT NULL | |

Indexes: `(employee_id, work_date)` unique, `(work_date)`, `(employee_id, check_in_at)`, `(status)`.

## `attendance_events`

Append-only check-in / check-out log, and the record a correction or report is built from. Nothing
updates or deletes a row here — a correction inserts a new event that points at the one it replaces.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_id` | uuid → `employees.id` NOT NULL | `ON DELETE CASCADE` |
| `session_id` | uuid → `attendance_sessions.id` | `ON DELETE SET NULL`, so history outlives a rebuilt session |
| `qr_credential_id` | uuid → `qr_credentials.id` | `ON DELETE SET NULL`, so a rotated credential keeps its history |
| `admin_id` | uuid → `admins.id` | `ON DELETE SET NULL`; set for a manual entry or correction |
| `type` | `attendance_event_type` (`check_in`\|`check_out`) NOT NULL | |
| `occurred_at` | timestamptz NOT NULL | UTC instant |
| `corrects_event_id` | uuid → `attendance_events.id` | self-reference, `ON DELETE SET NULL`; set on a superseding event while the original stays live |
| `reason` | text | the admin's stated reason for a correction |
| `created_at` | timestamptz NOT NULL | |

Indexes: `(employee_id, occurred_at)` for per-employee history, `(occurred_at)` for range scans,
`(session_id)`.

## `audit_entries`

Who did what to which record. Written by credential rotation, attendance corrections, account
changes, and every Phase 4 publish / unpublish / share / revoke action.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `admin_id` | uuid → `admins.id` | `ON DELETE SET NULL`; the actor |
| `category` | `audit_event_category` NOT NULL | one of `authentication`, `admin_account`, `employee`, `department`, `qr`, `attendance`, `public_profile`, `public_directory`, `export`, `settings`, `security`, `system` — what the history screen filters on |
| `action` | text NOT NULL | e.g. `profile.updated`, `profile.visibility_changed`, `share.revoked` |
| `outcome` | `audit_event_outcome` NOT NULL | `success`, `failure`, `denied` or `error`; a denied or failed attempt is a row like any other |
| `entity_type` | text NOT NULL | `employee`, `profile`, `directory`, `credential`, … |
| `entity_id` | text NOT NULL | id of the row acted on — for a profile that is the **profile** row id, not the employee's |
| `summary` | text NOT NULL | one human-readable line, shown in the audit page |
| `details` | jsonb | structured after-state; carries `employeeId` so an employee's trail is findable |
| `created_at` | timestamptz NOT NULL | `now()` |

Indexes: `(entity_type, entity_id)`, `(created_at)`, `(category, created_at)` and `(admin_id,
created_at)` — the history screen's default shape is one category or one actor, newest first — plus a
partial `(outcome, created_at) WHERE outcome <> 'success'`, because only the non-success rows are ever
listed on their own. `details` passes through `sanitiseDetails()` first, so the table never contains a
token, a hash, a ciphertext component or a password.

## `share_tokens`

One issued share link — an employee's public profile or the whole directory. The visitor's token is
never stored in the clear: `token_hash` is what a public request is matched against, and the token
itself is kept only sealed under `SHARE_TOKEN_KEY` so an admin can copy the existing link again
without regenerating it. A row is live while `revoked_at` is null.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `kind` | `share_kind` (`profile`\|`directory`) NOT NULL | which side of the app it opens |
| `token_hash` | text NOT NULL | unique index `share_tokens_token_hash_unique` |
| `token_ciphertext` / `token_iv` / `token_tag` | text NOT NULL | token sealed with `SHARE_TOKEN_KEY` |
| `created_at` | timestamptz NOT NULL | `now()` |
| `revoked_at` | timestamptz | set when the link is revoked or regenerated |

Owning rows point at their live token (`employee_public_profiles.active_token_id`,
`directory_settings.active_token_id`), so a token can be replaced without touching the profile.
Profile tokens and attendance QR credentials are separate tables with separate encryption keys;
neither page consults the other.

## `employee_public_profiles`

What an employee's public profile is allowed to say, kept apart from the employee row so no private
field can reach a public page by accident.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_id` | uuid → `employees.id` NOT NULL | unique index, `ON DELETE CASCADE` |
| `biography`, `skills`, `links` | text / text[] / jsonb | Legacy free-text columns. No longer read or written by the app; left in place so removing the feature did not rewrite existing rows. |
| `visibility` | jsonb NOT NULL | the per-field approval map the admin sets (`displayName`, `photograph`, `employeeCode`, `designation`, `department`, `email`, `phone`, `attendance`); default `{}` |
| `status` | `public_profile_status` (`draft`\|`published`\|`revoked`) NOT NULL | default `draft`; `draft` covers both never-published and deliberately unpublished |
| `directory_listing` | boolean NOT NULL | default false; opt in per employee |
| `card_profile_qr` | boolean NOT NULL | default false; when on, the printed card's QR opens the profile instead of the attendance credential |
| `active_token_id` | uuid → `share_tokens.id` | `ON DELETE SET NULL`; the only thing that decides whether a link resolves |
| `password_hash` | text | optional gate on the profile, scrypt |
| `created_at` / `updated_at` / `published_at` / `unpublished_at` / `revoked_at` | timestamptz | |

## `employee_slugs`

The readable `/employee/<slug>` address for each person. One active row per employee
(`employee_slugs_one_active_per_employee`), plus retired rows kept forever so a URL that was already
shared forwards to the current address instead of breaking or being handed to someone else.

| Column | Type | Notes |
| --- | --- | --- |
| `slug` | text PK | URL-friendly name, unique across active and retired rows |
| `employee_id` | uuid → `employees.id` NOT NULL | `ON DELETE CASCADE`; indexed |
| `created_at` | timestamptz NOT NULL | |
| `retired_at` | timestamptz | null while this is the address the employee answers to |

The slug is not a secret: it grants nothing beyond the published public projection. A password-gated
profile is not served at a slug at all; its gate is bound to the private share token.

## `directory_settings`

The public directory as a whole: one row, off until the admin turns it on.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | smallint PK | `1`, guarded by `directory_settings_singleton` |
| `enabled` | boolean NOT NULL | default false |
| `description` | text | shown on the directory header |
| `active_token_id` | uuid → `share_tokens.id` | `ON DELETE SET NULL` |
| `password_hash` | text | optional gate on the directory |
| `created_at` / `updated_at` | timestamptz NOT NULL | |
| `enabled_at` / `disabled_at` | timestamptz | when the switch last moved |

Disabling stops every visitor immediately even while the share token is still valid, which is why
`enabled` and `active_token_id` are checked independently on every request.

## Migration history

| File | What it does |
| --- | --- |
| `0000_hot_alex_wilder.sql` | Phase 1 baseline: enums, `admins`, `attendance_events`, `company_settings`, `employees`, `qr_credentials` and their indexes. |
| `0001_next_mauler.sql` | Phase 2: creates `departments`; adds `standard_check_in`, `standard_check_out`, `late_grace_minutes`, `working_days` to `company_settings`; adds `employees.department_id` + FK + index; backfills departments from the legacy `employees.department` text and links existing employees. Additive and data-preserving. |
| `0002_phase3_credentials.sql` | Phase 3: creates `attendance_sessions` and `audit_entries` with their indexes and FKs; adds `session_id`, `admin_id`, `corrects_event_id`, `reason` to `attendance_events`; adds `admins.username` (backfilled from the local part of each email) and `session_version`; drops the plaintext `qr_credentials.token` and its unique index, adds the partial unique `qr_credentials_one_live_per_employee`; backfills one session per historical employee-day from the existing events. |
| `0003_phase3_qr_secrets.sql` | Phase 3: adds the sealed credential columns `token_hash`, `token_ciphertext`, `token_iv`, `token_tag` to `qr_credentials` plus `qr_credentials_token_hash_unique`. The four columns arrive `NOT NULL` with no default, which only holds on an empty table — and it was empty: after `0002` dropped the plaintext `token`, no credential could be issued until `npm run qr:key` put `QR_CREDENTIAL_KEY` in `.env.local`, so every credential in the database has been sealed from its first moment. |
| `0004_young_blue_blade.sql` | Phase 4: creates `share_tokens`, `employee_public_profiles` and `directory_settings` with the `share_kind` and `public_profile_status` enums. Purely additive. |
| `0005_square_the_professor.sql` | Phase 4: drops the first-pass sharing columns that the Phase 1 and 2 schema guessed at — `company_settings.public_directory_enabled`, `company_settings.public_directory_token`, `employees.public_profile_token`, `employees.public_profile_enabled` — and their indexes. Nothing else lived in them: no profile was published before `0004` existed, so no link was ever handed out from those columns. |
| `0006_phase5_audit_history.sql` | Phase 4 close: adds the `audit_event_category` and `audit_event_outcome` enums and the `category` / `outcome` columns to `audit_entries`, backfills them from the `action` prefix each module already used (`success` is the honest backfill — nothing was recorded before unless the change happened), then tightens both to `NOT NULL` with defaults, and adds the three indexes the history screen needs. Additive; no row dropped, no column renamed. |
| `0007_cold_galactus.sql` | Improvement pass: creates `employee_slugs` with a partial unique index for one active slug per employee, backfills a unique name-based slug for every existing employee, writes the new visibility keys (`employeeCode`, `email`, `phone`) without overwriting an admin's existing choices, publishes and lists active employees, and enables the directory. Additive and guarded (`IF NOT EXISTS` / `ON CONFLICT`); no employee, attendance or profile row was deleted. |

All eight were applied to the live Neon branch with `npm run db:migrate`, each one read before it was
run. No table has been dropped, no column renamed, and no employee or attendance row was deleted; the
only destructive-looking statements are the two column drops in `0005`, which held data the app had
never read. `npm run db:generate` currently produces no pending diff, and
`scripts/_qa_db_integrity.mts` asks 19 read-only questions of the live tables — duration arithmetic,
orphan rows, duplicate links, unique hashes — that a drifted schema would fail.
