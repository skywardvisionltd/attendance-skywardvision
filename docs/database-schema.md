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
| `face_recognition_enabled` | boolean NOT NULL | `false` | the switch on **Settings → Face recognition**; off means no comparison is attempted |
| `face_match_threshold` | real NOT NULL | `0.45` | lowest cosine similarity allowed to open the confirmation dialog |
| `face_ambiguity_margin` | real NOT NULL | `0.06` | how far the leader must stand clear of a second employee, or nothing is decided |
| `face_max_image_size` | integer NOT NULL | `640` | longest edge, in pixels, of the frame the scanner sends the server — which is also what YuNet resizes to |
| `face_frame_interval_ms` | integer NOT NULL | `900` | how often an open scanner examines a frame; 500 ms is the floor, because that is the server's own ceiling of 120 frames a minute per session |
| `updated_at` | timestamptz NOT NULL | `now()` | |

The five `face_*` columns arrived additively with `0009`, and
`src/server/actions/faces.ts › saveFaceSettingsAction` writes them alone, so the company form above
and the recognition form never overwrite each other's fields.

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

A department can be deleted, and only the department goes: `employees.department_id` is
`ON DELETE SET NULL`, so every person in it survives the delete and reads as "Untitled" everywhere —
a label the app puts on `department_id IS NULL`, never a row of its own. Re-creating the department
does not put those assignments back.

## `employees`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_code` | text NOT NULL | unique index `employees_code_unique`; validated on every write |
| `full_name` | text NOT NULL | |
| `department` | text | **legacy** free text, kept for record preservation; `department_id` is authoritative |
| `department_id` | uuid → `departments.id` | `ON DELETE SET NULL`, indexed; null renders as "Untitled" |
| `designation` | text | |
| `email` | text | normalised to lowercase, no verification flow |
| `phone` | text | |
| `photo_url` | text | https image link, validated by `profileImageUrl`; rendered by `Avatar` and, when the profile's `photograph` visibility flag is on, on the public page and card |
| `hire_date` | timestamp **without** tz, `mode: "string"` | a calendar date, deliberately not an instant |
| `status` | `employee_status` (`active`\|`inactive`) NOT NULL | the soft state, for someone kept in the roster |
| `created_at` / `updated_at` | timestamptz NOT NULL | |

Deactivating an employee is an `UPDATE` and keeps every fact about them. Deleting one is now
possible too, but only through `deleteEmployeePermanently()` in `src/server/deletion.ts` behind a
re-typed admin password and the person's full name: that one transaction removes their sessions,
events, credentials, public profile, slugs and live share link, then the row here. Nothing else in
the application issues a destructive delete on this table. The counts of what goes are read while the
rows are still there and shown in the confirmation, and the success message names the person — but
since `audit_entries` was dropped by `0008_slow_sprite.sql` nothing in the database records that a
delete happened at all. See §5 of [`security-guidelines.md`](security-guidelines.md).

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

The plaintext token is never stored in a column and never reaches a log line or an export.
`scripts/ensure-qr-key.ts` creates `QR_CREDENTIAL_KEY` if `.env.local` lacks one.

## `employee_face_profiles`

One registration per employee — `employee_face_profiles_employee_unique` on `employee_id` makes it so,
which is also what lets a re-registration reuse the row instead of leaving two identities beside each
other. The template is the only biometric in the database, and it is never in plain text.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_id` | uuid → `employees.id` NOT NULL | `ON DELETE CASCADE`, unique |
| `template_ciphertext` / `template_iv` / `template_tag` | text | the embeddings sealed with `FACE_TEMPLATE_KEY` (AES-256-GCM); null while an attempt is `pending` or `failed` |
| `embedding_dim` | integer | a model change shows up as a width mismatch and a refused comparison, not as a wrong match |
| `model_id` / `model_version` | text | what produced the template, stamped at enrollment |
| `status` | `face_profile_status` (`pending`\|`registered`\|`failed`\|`disabled`) NOT NULL | an employee with no row at all is simply not registered — the absence of a record is never stored as a status |
| `sample_count` | integer NOT NULL | poses stored; matching takes the best, never an average |
| `quality` | jsonb NOT NULL | capture conditions only — sizes, luminance, the last failure reason. Never an image, never an embedding |
| `consent_confirmed_at` | timestamptz | written **before** any template exists, so the record of the person being told outlives a failed attempt |
| `enrolled_by_admin_id` | uuid → `admins.id` | `ON DELETE SET NULL` |
| `registered_at` / `disabled_at` | timestamptz | |
| `created_at` / `updated_at` | timestamptz NOT NULL | |

Opening a template happens inside `loadMatchableTemplates()` on the server, during a recognition
request, and nowhere else. `docs/face-recognition.md` owns the model-supply and limitation record.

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
| `source` | `attendance_source` (`qr`\|`manual`\|`face`) NOT NULL | how the session was produced; `face` was added by `0009` and means a match an administrator approved, not a frame that merely matched |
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
updates a row here — a correction inserts a new event that points at the one it replaces. Rows leave
the table only through three of the password-gated destructive actions: the delete behind the reports
screen, the employee delete, and the whole-site reset (§5 of
[`security-guidelines.md`](security-guidelines.md)).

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

## `face_recognition_logs`

One row per attempt at the scanner, whether or not anyone was recognised. It is the operator's only
view of what the thresholds are actually doing, and it is what makes "we never stored that face"
answerable — no frame and no embedding is kept here, only a verdict and a number.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `employee_id` | uuid → `employees.id` | `ON DELETE SET NULL`; null for every attempt that found nobody, which is most of them |
| `result` | `face_recognition_result` (`matched`\|`unknown`\|`ambiguous`\|`low_confidence`\|`multiple_faces`\|`quality_rejected`) NOT NULL | |
| `confidence` | real | the best candidate's cosine similarity — a score on an uncalibrated scale, not a probability |
| `margin` | real | how far that candidate stood clear of a second employee, when a second was in range |
| `model_version` | text | which model was holding the camera at the time |
| `scanner_id` | text | an opaque per-tab id, so one run of attempts can be read together |
| `occurred_at` | timestamptz NOT NULL | `now()` |

Indexes: `(occurred_at)`, `(employee_id, occurred_at)`, and a partial index on
`(result, occurred_at) WHERE result <> 'matched'` — the rows worth reading are the ones that did not
match, and matching frames are the overwhelming majority.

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
(`employee_slugs_one_active_per_employee`), plus retired rows kept across renames so a URL that was
already shared forwards to the current address instead of breaking or being handed to someone else.
A rename never reissues a retired slug: an old address cannot be claimed by a second person while it
still forwards. The only thing that removes these rows is the employee delete.

| Column | Type | Notes |
| --- | --- | --- |
| `slug` | text PK | URL-friendly name, unique across active and retired rows |
| `employee_id` | uuid → `employees.id` NOT NULL | `ON DELETE CASCADE`; indexed |
| `created_at` | timestamptz NOT NULL | |
| `retired_at` | timestamptz | null while this is the address the employee answers to |

The slug is not a secret: it grants nothing beyond the published public projection. A profile with a
gate password is served at its slug too — the readable address is a second entrance to the same gate,
not a way around it, so a locked visitor is shown the password dialog and none of the person.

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
| `0006_phase5_audit_history.sql` | Phase 4 close: adds the `audit_event_category` and `audit_event_outcome` enums and the `category` / `outcome` columns to `audit_entries`, backfills them from the `action` prefix each module already used (`success` is the honest backfill — nothing was recorded before unless the change happened), then tightens both to `NOT NULL` with defaults, and adds the three indexes the history screen needed at the time (see `0008` — the table, both enums and the screen are gone). Additive; no row dropped, no column renamed. |
| `0007_cold_galactus.sql` | Improvement pass: creates `employee_slugs` with a partial unique index for one active slug per employee, backfills a unique name-based slug for every existing employee, writes the new visibility keys (`employeeCode`, `email`, `phone`) without overwriting an admin's existing choices, publishes and lists active employees, and enables the directory. Additive and guarded (`IF NOT EXISTS` / `ON CONFLICT`); no employee, attendance or profile row was deleted. |
| `0008_slow_sprite.sql` | Owner-requested removal of the Activity History feature: `DROP TABLE "audit_entries" CASCADE` and `DROP TYPE` for `audit_event_category` and `audit_event_outcome` — the table `0002` created and `0006` extended. `CASCADE` took its one foreign key to `admins` and its five indexes with it. Nothing else was touched: no employee, attendance, credential, profile, slug or share row went, and no other table's shape changed. Whatever `audit_entries` still held on the branch is gone with it, which is the honest cost of the removal — there is no durable record of past administrative actions any more. |
| `0009_shocking_peter_quill.sql` | Face recognition, first cut, and additive only: creates the `face_profile_status` and `face_recognition_result` enums, the `employee_face_profiles` and `face_recognition_logs` tables with their indexes and foreign keys, and the five `face_*` columns on `company_settings` — `face_recognition_enabled` defaulting to `false`, so recognition is off on every existing database until an admin turns it on. Adds `'face'` to `attendance_source`, which gives the existing column a third label without changing what `qr` or `manual` has ever meant; no existing row was rewritten and no existing column or table was dropped or renamed. |

Ten migrations have been applied to the live Neon branch with `npm run db:migrate`, each one read
before it was run. One table has been dropped: `audit_entries`, at the owner's request, in `0008`.
Before that no table had been dropped and no column renamed, and the only other destructive-looking
statements are the two column drops in `0005`, which held data the app had never read. No employee or
attendance row was deleted by any migration. `npm run db:generate` currently produces no pending diff,
and `scripts/_qa_db_integrity.mts` asks 17 read-only questions of the live tables — duration
arithmetic, orphan rows, duplicate links, unique hashes — that a drifted schema would fail.
