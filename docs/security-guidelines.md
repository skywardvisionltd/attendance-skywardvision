# Security and privacy guidelines

Written for Phase 4 and kept current with the code. Every statement below is either something the
code does, something a harness in `scripts/` proves against the running app, or a limit recorded on
purpose. Nothing here is a certification claim: this portal has had no formal penetration test or
external assessment, and the wording reflects that.

One thing it reflects is a loss. The Activity History feature — the `audit_entries` table,
`recordAudit()` and `/dashboard/audit-logs` — was removed at the owner's request in November 2026, and
migration `0008_slow_sprite.sql` dropped the table from the live branch. There is therefore no durable
record of who changed what: refusals and downloads survive as lines in the process log
(`src/server/log.ts`, owned by [`architecture.md`](architecture.md)), and successes survive as
nothing at all. Where a claim below used to rest on the trail, it says what happens now instead.

Related: [`deployment.md`](deployment.md) · [`testing-checklist.md`](testing-checklist.md) ·
[`architecture.md`](architecture.md) (which owns `src/server/log.ts`, the only logging left)

---

## 1. Threat model

| Question | Answer for this portal |
| --- | --- |
| Who is on the internet? | Nothing but the unlisted share pages, plus the four files those pages hand out (a profile's QR code and ID card, at each of its two addresses). The dashboard is one admin's tool. |
| How many admins? | One account exists today; the schema supports more. There is no self-service signup of any kind. |
| Biggest realistic risk | A leaked share URL — since 2026-11-17 the profile page serves that person's live attendance QR and printable card to whoever opens it, so a forwarded link is a forwarded check-in code. Then a leaked session cookie, or a weak admin password. |
| Second | An admin who is also the developer leaving `AUTH_SECRET`/`QR_CREDENTIAL_KEY`/`SHARE_TOKEN_KEY` in a repository. |
| Not modelled | Multi-tenant isolation, per-role authorisation, insider threat from a second admin, DDoS, supply-chain compromise of the hosting provider. |
| Assumed honest | The admin. They can see and change every employee record; nothing here defends against them. |

An attacker with the database alone learns no usable secret: see §6.

## 2. Authentication

- Password only, admin only. No email flow, OTP, magic link, or verification exists anywhere in the
  codebase, and adding one is out of scope by project rule.
- `npm run admin:create` (`scripts/create-admin.ts`) is the only path to an account. There is no UI
  signup and no seeded admin.
- Hash: `scrypt`, N=16384, r=8, p=1, 32-byte key, 16-byte random salt per password, stored as
  `scrypt$<saltHex>$<hashHex>` (`src/lib/password.ts`). Verification uses `timingSafeEqual` and
  rejects a stored value whose scheme it does not recognise.
- **Why scrypt and not Argon2id**: Argon2id is the current OWASP first preference. It was not
  adopted because Node's `node:crypto` has no Argon2, so it would mean a native or WASM dependency in
  a project whose rule is "no unnecessary external services", and a memory-tuned KDF is only worth
  its cost against a well-resourced offline attacker. scrypt at these parameters is still an
  accepted OWASP choice and is in the standard library. The hash carries a scheme prefix, so moving
  to Argon2id later is a `verifyPassword` change plus a re-hash on next successful login — no schema
  migration. This is an evaluation, not a claim that scrypt is optimal.
- Password policy is a length rule in `src/server/validation.ts`, not a composition rule: an admin
  password is 10–200 characters (`passwordChangeSchema`), a share gate 8–200
  (`newSharePasswordSchema`) because it gates a casual reader rather than an account. There is no
  breach-list check, because there is no outbound call to make. A deployment that needs more should
  enforce it at the identity layer in front of the app.

## 3. Sessions

`src/lib/session.ts`, cookie `sv_session`:

- Value is `base64url({adminId, expiresAt, ver}).HMAC-SHA256(AUTH_SECRET)`. Stateless by design —
  there is no session table to grow or leak.
- Signature compared with `timingSafeEqual` after a length check; a bad seal returns `null`, which
  reads as "not signed in", never as an error page.
- Attributes: `httpOnly`, `sameSite: "lax"`, `secure` when `NODE_ENV=production`, `path=/`,
  `maxAge` 30 days. Documented from the source because a dev-server session action cannot be invoked
  over plain HTTP from a harness (see §11, testing limits).
- `ver` is `admins.session_version`. Changing the password bumps it, and every cookie sealed before
  that moment stops matching — this is the revocation mechanism, and it is what "changing the
  password signs out every device" means in practice. Signing out deletes the cookie.
- Limit, stated plainly: an individual session cannot be revoked without changing the password,
  because the cookie is stateless. With one admin, that trade is deliberate. A deployment with
  several admins should add a per-session record before it goes multi-user.

## 4. Sign-in throttling

`src/lib/login-throttle.ts`, keyed `x-forwarded-for (first hop) | lower-cased email`:

- 5 failures inside 15 minutes ⇒ that key is blocked for 5 minutes; the response says how long in
  coarse terms, and each request that arrives into the block writes one `auth.login_blocked` line to
  the process log. Nothing is counted per address in the database any more.
- In-memory, per process. Honest consequences: a second app instance keeps its own counters, and a
  restart clears them. It blunts a scripted guess against one account; it is not a network filter.
  For a public deployment, rate-limit at the proxy or CDN as well.
- A failure writes `auth.login_failed` to the process log with **no fields at all** — not the address,
  not the email typed, not a salted bucket of either. `identifierBucket()` went with the audit trail,
  so the log deliberately says less than the history rows used to. The cost: after a restart there is
  no way to see how many guesses were made against which account, only that some were made.

## 5. Authorisation

The rule is that **no sensitive read or write trusts its own entry point**:

| Surface | What runs before data is touched |
| --- | --- |
| `src/app/dashboard/layout.tsx` | `await requireAdmin()` — the whole tree is behind it |
| Every streamed segment (`Overview`, `Roster`, `ReportsArea`, `HistoryArea`, `DailyArea`, …) | its own `await requireAdmin()`, because a Suspense child can render before the parent's check resolves |
| Every server action that mutates | `await requireAdmin()` first, then Zod validation, then the write. Nothing after it: with `audit_entries` gone the change itself is the only record that it happened |
| `/api/employees/search`, `/api/employees/[id]/qr` | `await requireAdmin()` |
| Every export route under `/dashboard/**` | `await requireAdmin()` |
| `/p/[token]`, `/directory/[token]`, their exports | share-token resolution only — never a session, and never the `employees` table |
| `/`, `/employee/[slug]`, `/employee/[slug]/attendance`, its export | slug/token-free reads through `src/server/public-profile.ts`; the published/listed/active gate is re-evaluated per request, and where a password is set the gate runs before any field is projected |
| `/employee/[slug]/qr`, `/employee/[slug]/card`, `/p/[token]/qr`, `/p/[token]/card` | deliberately no session (owner's decision, 2026-11-17). Each re-resolves the visitor's *own* address through `src/server/public-downloads.ts`, serves nothing unless the page it belongs to would render, redirects when the credential is no longer live, and never accepts an employee id as input — so the routes cannot be walked one record at a time |
| `/api/health` | intentionally unauthenticated; returns `{status, database}` and nothing else |

`src/lib/auth.ts` returns `null` for a cookie that names an admin who no longer exists, so deleting a
row cannot leave a live session.

Public pages read exactly one module: `src/server/public-profile.ts`. It is the only code allowed to
turn a profile into something a browser sees, and it selects columns, never rows. A public route has
no path to `address`, `emergency_contact`, `notes`, `password_hash`, or any credential column, because
those columns are not in its `select`. `employee_code`, `email` and `phone` are selected but only
survive the projection when the admin ticked the matching visibility switch; email and phone default
to **off**. The probes assert this on the serialised DTO, not on the file
(`scripts/_qa_security_probes.mts`).

Destructive writes add a third gate on top of `requireAdmin()`: `confirmAdminPassword()`
(`src/server/confirm-password.ts`) re-verifies the admin password against the stored hash, throttled
per action scope exactly like a sign-in (five misses in fifteen minutes locks that action for five),
and refuses with an on-screen message plus one `admin.confirm_failed` line in the process log rather
than a silent no. The deletion itself happens only in `src/server/deletion.ts`, after that check
passes, inside one `runInTransaction()` statement list so a failure part-way leaves the data as it was.

Five writes undo work permanently, and they are the only code in the application that destroys
business rows:

| Action | What it destroys |
| --- | --- |
| Delete one employee — `deleteEmployeePermanently()` | the person, their attendance sessions and events, QR credentials, public profile, every slug they ever held, and the live share-link row. `employee_face_profiles` goes with the person through its own `ON DELETE CASCADE`, so the biometric can never outlive the roster entry it belongs to |
| Delete one department — `deleteDepartment()` | the department only. `employees.department_id` is `ON DELETE SET NULL`, so every person in it survives unassigned and reads as `UNTITLED_DEPARTMENT` (`src/lib/department-label.ts`) — a display label, never a row; recreating the department does not put the assignments back |
| Delete a reports window — `deleteAttendanceBetween()` | the sessions and the events on every calendar day in the inclusive range, for the whole company. The predicate is a pair of dates, not the on-screen filters, so a report narrowed to one person still clears everyone's |
| Delete one face registration — `removeFaceRegistration()` | that person's sealed template and the row holding it. The employee, their attendance history and any face-sourced day they already earned are untouched, and the dialog says so. Disabled is offered as the reversible alternative on the same menu |
| Reset the site — `resetCompanyData()` | every employee, department, attendance session and event, QR credential, face registration, public profile, slug and share link. The admin row, `company_settings` and `directory_settings` sit outside the statement on purpose — without them there is no way back in |

- **The password is asked for at the moment of destruction**, never carried over from sign-in, and the
  rows that are about to go are counted while they still exist: the reset card and the reports control
  print the counts in the dialog, the department dialog names the people who will move to
  `UNTITLED_DEPARTMENT`, and an employee delete re-reads the row so the typed full name can be checked
  against it before anything is removed.
- **What the removal took away.** Until November 2026 each of these destroys also wrote a row to
  `audit_entries` carrying the counts of what went, and that row was the only record afterwards that
  the destruction had happened at all. It no longer exists. A completed delete now leaves a flash
  message on the admin's own screen and nothing else — no name of who pressed it, no timestamp, no
  account of how much attendance went with the person. A refused password leaves that message plus one
  `admin.confirm_failed` log line naming the scope — and even that says only that a password did not
  match, not which record was aimed at. A refusal for any other reason (the wrong typed word, the
  typed name not matching, a range too wide, the throttle already locking the action) leaves a message
  and writes no line at all. This is a real loss and is not compensated for anywhere else in the app.
- **`npm run db:backup` taken beforehand is the only way back**, and the portal offers no undo. The
  snapshot covers ten of the eleven tables (see §6 of [`deployment.md`](deployment.md)), so the real
  recovery path is Neon's own instant restore on the branch.

Covered today:

- `employee.delete` — also requires the person's full name typed out, so the second factor is knowing
  *who* is being removed, not only being signed in.
- `department.delete` — its people survive and become unassigned.
- `attendance.delete_range` — the "Delete this data" control on the reports screen. The window is
  validated (`YYYY-MM-DD`, ordered, at most one calendar year) before the password is checked, and the
  deletion follows the dates rather than the on-screen filters: an employee filter narrows what the
  admin saw, not what goes. The count in the confirmation is a separate company-wide query using the
  same date predicate, so the number quoted is the number removed, and the text says so.
- `site.reset` — the Settings control, which additionally requires the word `RESET` typed exactly and
  empties employees, departments, attendance, QR credentials, face registrations, public profiles,
  addresses and share links in one transaction.
- `face.registration_delete` — the Faces screen, which asks for the password alone (no typed name: the
  registration belongs to a person whose photograph is on the same row) and re-checks the confirmation
  before `removeFaceRegistration()` runs.

`scripts/_test_deletions.mts` runs the first three against the live branch on rows it creates and
destroys, including the rollback of a transaction whose second statement fails.
`scripts/_qa_owner_pass.mts` opens those same dialogs plus the reset in a real browser, reads what each
one promises, checks its password and typed-name gate, then cancels and re-counts the rows afterwards to
prove nothing went. **The reset has never been executed, and no delete has been taken to the end from a
page** — a harness that wiped the branch it is testing could not report its own result — so the reset's
guards and the last button of every destructive control are read rather than proven, and
`npm run db:backup` is the only recovery from any of them.

## 6. Tokens: QR credentials and share links

Two kinds of access, deliberately unrelated: different tables, different sealing keys, and neither
flow consults the other.

| | Attendance QR credential | Public share link (profile, directory) |
| --- | --- | --- |
| Secret | 32 random bytes, `base64url` (43 chars) ⇒ 256 bits | same |
| Stored for lookup | SHA-256 hex (`tokenHash`) | SHA-256 hex |
| Stored for re-display | AES-256-GCM seal (`tokenCiphertext`/`tokenIv`/`tokenTag`) under `QR_CREDENTIAL_KEY` | same under `SHARE_TOKEN_KEY` |
| Presented as | `skyward-attendance:v1:<token>` | `APP_URL/p/<token>`, `APP_URL/directory/<token>` |
| Server-side render | `/api/employees/[id]/qr` draws a PNG/SVG for the admin, and since 2026-11-17 so do the unauthenticated `/employee/[slug]/qr` and `/p/[token]/qr` (with the CR80 PDF at `/card` beside each). Every one of them returns image or PDF bytes only: the secret never enters the DOM, a client payload, or a log. | The address is rendered only into the signed-in admin's own page. |
| Legacy | 32-character tokens issued before Phase 4 still resolve; every new issue is 32 bytes | — |

Plaintext never sits in a row: the probes read live credential rows, unseal them, and assert the hash
matches and the ciphertext does not contain the secret.

**Enforcement per request.** A scan resolves the token against `qr_credentials` on every request; a
revoked or regenerated credential stops working immediately, and the old `payload` resolves to
`revoked` rather than `unknown` so the scanner can say why. Share tokens are resolved per request the
same way, so revoke is effective without a cache flush.

**The public download of a live credential, stated plainly.** A profile page hands out its owner's
check-in code to anyone holding the address, with no gate, no rate limit and no visitor identity — so
a forwarded link is a forwarded credential, and a day can be recorded for a person who was nowhere near
a scanner. What contains it is the same machinery the QR panel already has: regenerate or revoke, and
every file already downloaded stops resolving on its next scan. That remedy is company-wide per person,
not per leak — the employee's own printed card dies with the leaked copy, and they print a new one from
the same public page. The download is one `public.qr_downloaded` / `public.card_downloaded` line in the
process log carrying an employee id and nothing personal; there is no way to see *who* took a file. If
this ever needs narrowing, the two knobs already in the tree are the per-employee switch pattern
(`card_profile_qr`) and `readableProfileGate`, which would put these four routes behind the profile's own
password without touching anything else.

**Attendance confirmation.** A scan is a read. `resolveScanAction` resolves the credential and returns
an employee view without writing attendance; the centred dialog then posts the original payload and
the explicitly selected `check_in` or `check_out`. `recordScanAction` calls `requireAdmin()` again,
re-resolves the credential (a revoke between scan and approval wins), rejects any action value outside
that enum, and only then calls the atomic `markCheckIn` / `markCheckOut`. The unique
`(employee_id, work_date)` session index is the final duplicate guard, so two approvals racing on one
card cannot create two check-ins. The mode never changes on its own, and no code path records on scan
alone.

**Revocation semantics that exist** — each one reported in the dialog that ran it, none of them
recorded anywhere afterwards: `profile.published` reuses a live link,
`profile.unpublished` keeps the link but stops it resolving, `profile.link_revoked` kills the address
and the sealed copy, `profile.link_regenerated` retires the old address and mints a new one
(`lastRetiredAt`), and the directory has the same four.

**A URL is the only secret on a public page**, so the leak paths are closed where they can be:
`Referrer-Policy: same-origin` (no outgoing referrer from a share page), `X-Robots-Tag: noindex,
nofollow` on every response, `no-store` on share HTML and exports, and no share address in a log line.
The closest thing the log carries is `share.unlock_blocked`, which writes the leading 40 characters of
the gate reference — `kind:` plus most of the `share_tokens` row id. That names a row; it is not the
256-bit secret that opens it, and it cannot be turned into one.

> `noindex` is **not** an access-control mechanism. It asks cooperative crawlers to look away; it
> does nothing to a person with the address, and it is not the reason these pages are private. The
> reason is a 256-bit unguessable token plus, optionally, a passphrase. Treat a shared address as a
> password: it can be copied, forwarded, and screenshotted.

## 6b. Readable employee addresses (`/employee/<slug>`)

A slug is a **name, not a secret**. It grants nothing on its own: every request resolves the slug to
an employee and then re-applies the same published and active gate as the token route, plus that
profile's own passphrase. Consequences that are deliberate:

- The open directory (`/`) lists only active, published, listed, password-free profiles. A slug that
  is not listed is still open if the profile is published — the directory is a listing, not the
  authorisation.
- A profile with a gate password asks for it at the readable address too, with the same dialog, the
  same check and the same unlock cookie as `/p/<token>` — the readable path is a second entrance to
  one gate, never a way around it. While the dialog is unanswered nothing of the person is projected:
  `readPublicProfileBySlug` returns the gate reference and stops. A grant is keyed by the token row
  plus the hash epoch, so it opens both entrances and dies with the passphrase, in both cases.
- The readable entrance never receives a share secret. Its reference carries the surface stamp
  `readable`, and the landing address for a passed gate is rebuilt from the stored rows — the
  profile's current slug, or `/` for the directory — so a token URL is never rendered or redirected
  to a visitor who was only ever given the readable address.
- Deactivating an employee unpublishes and unlists the profile; the slug route additionally requires
  `employees.status = 'active'`, so an older published row cannot keep serving a retired person.
- Slugs are unique across active **and retired** rows. A rename retires the old row, inserts the new
  one, and `/employee/<old>` redirects to the current address; the old address is never reissued to a
  different person. The rotate path retires before inserting because the partial unique index allows
  one active slug per employee, and restores the old row if no insert succeeds.
- Slug input is matched with a parameterised equality query; it is never interpolated into SQL or a
  filesystem path. Output is rendered by React, so a crafted name cannot inject markup.

## 6c. Face templates (biometric data at rest)

The one class of data in this portal that cannot be re-issued if it leaks. The module's architecture,
its limits and its hardware test matrix are owned by
[`face-recognition.md`](face-recognition.md); this section records only the security properties.

- **A fourth key, unrelated to the other three.** Templates are sealed with `FACE_TEMPLATE_KEY`
  (AES-256-GCM, a fresh 12-byte IV per write). `QR_CREDENTIAL_KEY`, `SHARE_TOKEN_KEY` and
  `AUTH_SECRET` cannot open a template and neither can this key forge a session — losing or rotating
  one is one incident, not four. Match tickets are HMAC-signed with a *different* key derived from the
  same secret through HKDF with a domain-separated info string, so a template-key leak still does not
  become a way to mint attendance.
- **Rotation is destructive, and says so.** Re-issuing `FACE_TEMPLATE_KEY` leaves every stored
  template in the database unreadable: the rows survive, the people stop matching, and the only fix is
  to re-enroll. `scripts/ensure-face-key.ts` creates a key if none exists and never overwrites one.
- **Nothing biometric reaches a browser.** An embedding is opened inside `loadMatchableTemplates()`
  during a recognition request, compared in that process, and dropped. The client payload for a match
  is a name, a roster photo URL, a similarity figure and an opaque ticket. `/api/employees/search`,
  every export, every public page and every log line are template-free by construction — they never
  select those columns.
- **No image is ever stored.** The scan and enroll requests carry a JPEG of what the camera just saw,
  and the server decodes it, embeds it and drops it: no frame, crop or thumbnail is written to the
  database or to disk, and `src/server/log.ts` never sees one. The review step in enrollment paints
  the `ImageData` into a `<canvas>` in the page rather than encoding a JPEG to show it back, so a
  rejected capture leaves no copy behind. The `quality` jsonb column is constrained by what the code
  writes into it: dimensions, luminance, the last failure reason.
- **Recognition is not attendance.** A match writes a `face_recognition_logs` row and returns a ticket;
  the `attendance_sessions` row appears only when an administrator presses approve, and that call
  re-opens the ticket, re-checks that the registration is still `registered` and the employee still
  `active`, and then goes through the same `markCheckIn` / `markCheckOut` the QR path uses — so the
  unique index on `(employee_id, work_date)` rejects a duplicate rather than a disabled button.
  Expired, forged or re-targeted tickets are refused (`_test_face_flow.mts` does all three).
- **Enrollment cannot happen without a recorded consent moment.** `consent_confirmed_at` is written
  before any template exists, and `finishFaceEnrollment` refuses samples that fail their shape rules —
  so a browser cannot park an arbitrary blob in a column labelled biometric.
- **Inference runs on the server, in this app's own Node process.** `onnxruntime-node` loads the two
  weights once (`src/server/face-runtime.ts`) and does the detection, alignment and embedding behind
  `/api/face/*`. There is no Python process, no separate vision service, and no call to any hosted face
  service; the browser neither loads a model nor runs one, so the client cannot choose what a match
  means. The consequence is the trade this module made on 2026-11-09: a camera frame now crosses the
  network on every scan, which is why the four routes authenticate before they decode anything, why the
  response headers say `no-store`, and why nothing on that path persists the image.
- **Model supply remains an owner decision.** The two `.onnx` files are exported by the owner from
  their own authorised local InsightFace checkout and live at the two paths `src/lib/face-models.ts`
  names. There is no automated download step anywhere in the repository, no mirror, no committed copy
  of the weights, and no link to any third-party model repository — in code, in the UI, or in these
  documents. `onnxruntime-node` is the inference dependency the owner authorised with the architecture
  change; adding a second one, especially a browser runtime, is a fresh authorisation, not an
  implementation detail. An unauthorised substitute must fail as a missing capability, never as a
  silently weaker model.
- **Rate limiting is a brake, not a boundary.** Recognition is capped at 120 attempts a minute per
  admin *per server instance* — set against the fastest interval the scanner is allowed to ask for, so
  a stuck tab gets refused frames instead of saturating the process. What actually protects the gallery
  is `getAdmin()` on all four routes and `requireAdmin()` on the server actions; a limit an attacker
  could not exceed is not a permission check.
- **And the honest limit:** there is no liveness detection, so nothing here distinguishes a person from
  a photograph of a person, and the thresholds have never been calibrated against this company's
  cameras. The approval click is a human control, not a technical one.

## 7. Optional passphrase gates

`src/server/share-access.ts`, cookie `sv_share`, used by profile and directory gates:

- Gate passwords are scrypt hashes — never plaintext — on the profile/directory row.
- The grant cookie carries `{ref, expiresAt}` where `ref` is
  `profile|directory:<token row id>:<tail of the stored hash>`. Ids and a hash tail, never the share
  token and never the password. 8-hour life, same HMAC and `timingSafeEqual` treatment as the admin
  session, `httpOnly`, `sameSite=lax`, `secure` in production.
- Changing or removing the passphrase changes the epoch, so every older grant stops opening the
  link without anything having to be revoked server-side.
- A wrong passphrase writes `share.unlock_failed` at warn with the share's `kind`; an attempt that
  arrives into the throttle writes `share.unlock_blocked`. A correct passphrase writes nothing at all —
  `share.unlocked` went with the audit table, so an opened link leaves no trace in the app. Neither
  line ever carries the secret or the password.
- Limits, stated honestly: guesses are counted per reference by `src/lib/login-throttle.ts` — five
  refusals in fifteen minutes earn a five-minute block — but those counters are per-process and
  in-memory, and a share's two entrances (`/p/<token>` and `/employee/<slug>`) are two references
  with two counters each. A gate is therefore a convenience on a known-audience address, not a
  substitute for keeping it private and not a defence against a determined scripted run. A locked
  profile's PDF export is held to the same per-request check: the download route reads through
  `readPublicProfileBySlug`, and a locked answer redirects to the page where the dialog lives.

## 8. Response headers

Set in `next.config.ts` for `/:path*`, verified by `scripts/_qa_security_probes.mts` against the
running app:

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | see §9 | script/style/image/frame/form policy |
| `X-Robots-Tag` | `noindex, nofollow` | share pages must not be indexed or cached by a proxy |
| `X-Content-Type-Options` | `nosniff` | a mislabelled upload is not reinterpreted as script |
| `Referrer-Policy` | `same-origin` | the share token is the page's only secret; it must not ride out in a `Referer` |
| `X-Frame-Options` | `SAMEORIGIN` | legacy clickjacking defence next to `frame-ancestors` |
| `Permissions-Policy` | `camera=(self)`, everything else `()` | only the scanner needs a device |
| `Cross-Origin-Opener-Policy` | `same-origin` | no foreign window keeps a handle on this one |
| `X-DNS-Prefetch-Control` | `off` | no speculative lookups for addresses the admin pasted |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | only sent when `x-forwarded-proto: https` says the site is on TLS, which a local dev server is not |

No `Cross-Origin-Embedder-Policy`: approved profile photographs are third-party `https` images and
would be blocked unless every host they live on sent CORP headers, which they do not.

## 9. CSP and the `'unsafe-inline'` trade-off

The policy is `default-src 'self'`, `script-src 'self' 'unsafe-inline'` (`'unsafe-eval'` is added
**only** in development, where React's error-stack reconstruction needs it and production never
gets it), `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob: https:`,
`font-src 'self' data:`, `connect-src 'self'`, `worker-src 'self' blob:`, `object-src 'none'`,
`base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'`, `frame-src 'self'`.

What that still buys: nothing loads from a foreign origin except images, no plugin or object content,
forms can only post back to this app, no other site may frame these pages, and no injected script can
talk to a host the team did not ship — `connect-src 'self'` keeps every `fetch`, XHR and WebSocket
inside the app, so stolen values cannot be phoned home. The most injected code could do is call
endpoints this app already exposes, and those are session-gated (§5); a download reached that way
writes an `export.downloaded` line, but a read of a dashboard screen writes nothing, so with the audit
trail gone an abusive call would leave no trace behind it. There is no third-party script, no external
font and no analytics tag to policy; `worker-src` is stated for completeness, because QR decoding runs
`jsqr` on the main thread and no service worker is registered.

Why `'unsafe-inline'` is there: Next streams inline bootstrap and RSC flight payloads, and the
root layout carries one inline script — the collapsed-rail reader in `src/app/layout.tsx`, a fixed
literal string with no interpolation, which must run before paint. The alternative is a per-request
nonce with `strict-dynamic`, and a nonce cannot be cached; adopting it means every route renders
dynamically, which is exactly the Cache Components prerendering this portal relies on. The upgrade
path, if the trade stops being acceptable: keep the rail state in a cookie instead of
`localStorage`, move the payload reader to a `Next-Flight-Script`-free form, add
`Content-Security-Policy: script-src 'nonce-…' 'strict-dynamic'` in middleware, and accept
`dynamic = "force-dynamic"` on the routes that keep inline script.

## 10. Injection, output and file generation

- All reads and writes go through Drizzle expressions, which bind parameters. The handful of raw
  `sql` templates interpolate only `sql.raw` column lists and bound values — never a request string.
  Probes run SQLi and UNION-shaped payloads through search, filter and path parameters and assert the
  page contains no live `<script>`, no `href="javascript:`, and none of the real hashes the payload
  tried to exfiltrate.
- React escapes rendered text. The only `dangerouslySetInnerHTML` in the app is the fixed rail script
  literal in `src/app/layout.tsx`.
- CSV export prefixes a field that begins with `=`, `+`, `-`, `@`, tab or newline, so a name typed by
  an employee cannot become a formula in whoever opens the file.
- PDF (pdfkit + svg-to-pdfkit) and XLSX (exceljs) embed text as data, not markup; brand assets are the
  supplied SVG files, read and embedded as-is.
- **Photograph fetching is the one outbound call the app makes** (`src/server/exports/photo.ts`), and
  it is written as an SSRF-prone surface should be: `https:` only, no userinfo, no explicit port, no
  `localhost`, every DNS answer must be a public unicast address (loopback, RFC1918, link-local,
  unique-local, benchmarking and multicast ranges all refused), `redirect: "manual"` so a public host
  cannot hand the server an internal one, an abort timeout, a declared-length and actual-length cap,
  and an allowlist of returned content types. Any failure returns `null` and the export falls back to
  the initials avatar rather than failing the job the admin asked for.

## 11. Testing: what is proven, and what is not

Proven by a harness that asks the running app over HTTP, not by reading code
(`scripts/_qa_security_probes.mts` and the public-page suites, non-zero exit on any failure): valid,
forged, expired, tampered, ghost-admin and stale-version cookies; every admin read reached
anonymously and with a forged seal; header presence and values including HSTS behind a TLS-signal;
hostile path and query parameters; retired employees absent from directory listings and search;
DTO column privacy (approved fields present, unapproved email/phone absent, employee code only when
approved); the readable slug route applying the same published/active/no-password gate; token
entropy, hash and seal round-trips; 200 freshly issued credentials all unique; a profile token
presented to the attendance resolver; publish/unpublish/republish/revoke round-trips; directory
disable/enable round-trips; gate passphrase behaviour; and the absence of any credential material,
env-var value or password hash in the page output the probes fetch. In a browser rather than over
HTTP, `scripts/_qa_owner_pass.mts` additionally proves that every destructive control described in §5
renders its password gate — and its typed-name or typed-`RESET` confirmation — before any row can go,
and that cancelling it leaves the counts unchanged.

Not proven, recorded here rather than glossed:

- **The process log is not asserted by any harness.** `_qa_security_probes.mts` scans the bodies of
  the pages it fetches; nothing reads the server's stdout. So the redaction in `src/server/log.ts`,
  the field lists in the table in [`architecture.md`](architecture.md) and the claim that no secret
  reaches a log line are read out of the source and reasoned about, not measured against a running
  process.
- **Server actions were not fuzzed over HTTP.** In dev, a server-action POST from a hand-built
  request does not reach the action (multipart returns 500 "Connection closed", urlencoded 404), so
  cookie attributes are read from `src/lib/session.ts` instead of observed on a response, and the
  throttle is exercised in-process. A staging run behind real TLS with a browser session is the fix
  for this gap.
- The throttle is single-process, so its behaviour under a multi-instance deployment is reasoned
  about, not measured.
- Nothing proves that a completed destructive action is attributable to anyone, because nothing in the
  app records it (§5). No test asserts a history that no longer exists.
- No external dependency audit, secret-scanning or malware/SCA pipeline is configured in this repo.
  `npm audit` before a real deployment is a manual step; see [`deployment.md`](deployment.md).
- No formal penetration test or compliance certification has been performed, and nothing here should
  be read as claiming one.
- **Face recognition now runs for real, and its discrimination is still unmeasured.** What is checked on
  the current build: the three `/dashboard/face-scanner` routes appear in `_qa_security_probes`'
  `ADMIN_READS`, so anonymous and forged-cookie reads of each are checked against the rendered body for
  any DB-derived string; `_test_face_flow.mts` exercises sealing, shape rules, thresholds, tickets,
  permissions and the face-sourced attendance write; `_test_face_pipeline.mts` loads both weights and
  reads their actual tensor metadata, then runs detection, alignment and embedding over synthetic
  portraits; and `_test_face_http.mts` drives the four `/api/face` routes over HTTP against a running
  server — an anonymous POST, a forged-cookie POST, a status reply that reached `ready` only by
  inference, an enrollment whose template came from the pixels it was sent, a match that wrote no
  attendance row, and a burst the rate limit refused. What is not measured: the frames are rendered
  portraits rather than this office's cameras and no employee is enrolled, so the discrimination
  claims — that two different people score apart, that the default threshold admits the right person
  and refuses the wrong one — remain untested, and a printed photograph is still expected to pass.
  Nothing above ran on a deployment; §6c's Vercel question is open. And no browser suite has ever
  driven a face dialog, because none of them enrolls: the disable and delete confirmations render only
  on a `registered` row, so their wording is verified at the data level by `_test_face_flow.mts` and
  not in a browser.

## 12. What is deliberately not here

No 2FA, no SSO, no per-role permissions, no IP allowlist, no WAF rules, no per-object storage ACLs
(there is no object storage — photographs are pasted `https` links), no field-level encryption at
rest beyond the three sealing keys, and no key-rotation ceremony. `AUTH_SECRET`, `QR_CREDENTIAL_KEY`,
`SHARE_TOKEN_KEY` and `FACE_TEMPLATE_KEY` are single active values each; rotating one revokes what was
issued under the old value (sessions die, sealed tokens must be re-issued, and a rotated
`FACE_TEMPLATE_KEY` silently invalidates every face registration — §6c), which is why
`docs/deployment.md` treats rotation as a planned operation rather than a config edit.

Face recognition additionally ships with **no liveness detection** (§6c and
[`face-recognition.md`](face-recognition.md)): no blink or head-pose challenge presented as
anti-spoofing, no server-side face service beyond this app's own process, and no hosted recognition
call of any kind. A photograph of a face is expected to be accepted, and the approval click in front of
the attendance row is the control that catches it — a human control, not a technical one.

And, as of the owner's November 2026 request, **no activity history of any kind**: no `audit_entries`
table, no `/dashboard/audit-logs` screen, no export of either, no retention rule and no purge job —
because there is nothing left to retain or purge. Nothing in this portal answers *who changed what,
when, to which record*, and no alerting or after-the-fact reconstruction depends on it. An
investigation into a wrong or hostile change starts from what the database currently holds, the
process log if the host kept stdout, and Neon's own activity features. If a durable trail is wanted
again it has to be designed and built from scratch; nothing here can be switched back on.
