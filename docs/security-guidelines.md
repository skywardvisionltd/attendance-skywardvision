# Security and privacy guidelines

Written for Phase 4 and kept current with the code. Every statement below is either something the
code does, something a harness in `scripts/` proves against the running app, or a limit recorded on
purpose. Nothing here is a certification claim: this portal has had no formal penetration test or
external assessment, and the wording reflects that.

Related: [`audit-logging.md`](audit-logging.md) · [`deployment.md`](deployment.md) ·
[`testing-checklist.md`](testing-checklist.md) · [`architecture.md`](architecture.md)

---

## 1. Threat model

| Question | Answer for this portal |
| --- | --- |
| Who is on the internet? | Nothing but the unlisted share pages. The dashboard is one admin's tool. |
| How many admins? | One account exists today; the schema supports more. There is no self-service signup of any kind. |
| Biggest realistic risk | A leaked share URL, a leaked session cookie, or a weak admin password. |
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
  coarse terms and writes no history row for the blocked attempts (the five failures that caused the
  block are already recorded, and one row per request would make the audit table the victim).
- In-memory, per process. Honest consequences: a second app instance keeps its own counters, and a
  restart clears them. It blunts a scripted guess against one account; it is not a network filter.
  For a public deployment, rate-limit at the proxy or CDN as well.
- Failures are audited under `security / auth.login_failed` with `identifierBucket(email)` — a salted
  bucket, not the address — so repeated guessing stays recognisable without the history collecting
  every email ever tried.

## 5. Authorisation

The rule is that **no sensitive read or write trusts its own entry point**:

| Surface | What runs before data is touched |
| --- | --- |
| `src/app/dashboard/layout.tsx` | `await requireAdmin()` — the whole tree is behind it |
| Every streamed segment (`Overview`, `Roster`, `ReportsArea`, `HistoryArea`, `DailyArea`, …) | its own `await requireAdmin()`, because a Suspense child can render before the parent's check resolves |
| Every server action that mutates | `await requireAdmin()` first, then Zod validation, then the write, then the audit entry |
| `/api/employees/search`, `/api/employees/[id]/qr` | `await requireAdmin()` |
| Every export route under `/dashboard/**` | `await requireAdmin()` |
| `/p/[token]`, `/directory/[token]`, their exports | share-token resolution only — never a session, and never the `employees` table |
| `/`, `/employee/[slug]`, `/employee/[slug]/attendance`, its export | slug/token-free reads through `src/server/public-profile.ts`; the published/listed/active gate is re-evaluated per request |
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

## 6. Tokens: QR credentials and share links

Two kinds of access, deliberately unrelated: different tables, different sealing keys, and neither
flow consults the other.

| | Attendance QR credential | Public share link (profile, directory) |
| --- | --- | --- |
| Secret | 32 random bytes, `base64url` (43 chars) ⇒ 256 bits | same |
| Stored for lookup | SHA-256 hex (`tokenHash`) | SHA-256 hex |
| Stored for re-display | AES-256-GCM seal (`tokenCiphertext`/`tokenIv`/`tokenTag`) under `QR_CREDENTIAL_KEY` | same under `SHARE_TOKEN_KEY` |
| Presented as | `skyward-attendance:v1:<token>` | `APP_URL/p/<token>`, `APP_URL/directory/<token>` |
| Server-side render | `/api/employees/[id]/qr` returns a PNG/SVG. The secret never enters the DOM, a client payload, or a log. | The address is rendered only into the signed-in admin's own page. |
| Legacy | 32-character tokens issued before Phase 4 still resolve; every new issue is 32 bytes | — |

Plaintext never sits in a row: the probes read live credential rows, unseal them, and assert the hash
matches and the ciphertext does not contain the secret.

**Enforcement per request.** A scan resolves the token against `qr_credentials` on every request; a
revoked or regenerated credential stops working immediately, and the old `payload` resolves to
`revoked` rather than `unknown` so the scanner can say why. Share tokens are resolved per request the
same way, so revoke is effective without a cache flush.

**Attendance confirmation.** A scan is a read. `resolveScanAction` resolves the credential and returns
an employee view without writing attendance; the centred dialog then posts the original payload and
the explicitly selected `check_in` or `check_out`. `recordScanAction` calls `requireAdmin()` again,
re-resolves the credential (a revoke between scan and approval wins), rejects any action value outside
that enum, and only then calls the atomic `markCheckIn` / `markCheckOut`. The unique
`(employee_id, work_date)` session index is the final duplicate guard, so two approvals racing on one
card cannot create two check-ins. The mode never changes on its own, and no code path records on scan
alone.

**Revocation semantics that exist** (each audited): `profile.published` reuses a live link,
`profile.unpublished` keeps the link but stops it resolving, `profile.link_revoked` kills the address
and the sealed copy, `profile.link_regenerated` retires the old address and mints a new one
(`lastRetiredAt`), and the directory has the same four.

**A URL is the only secret on a public page**, so the leak paths are closed where they can be:
`Referrer-Policy: same-origin` (no outgoing referrer from a share page), `X-Robots-Tag: noindex,
nofollow` on every response, `no-store` on share HTML and exports, and no share address in any log
line or audit detail.

> `noindex` is **not** an access-control mechanism. It asks cooperative crawlers to look away; it
> does nothing to a person with the address, and it is not the reason these pages are private. The
> reason is a 256-bit unguessable token plus, optionally, a passphrase. Treat a shared address as a
> password: it can be copied, forwarded, and screenshotted.

## 6b. Readable employee addresses (`/employee/<slug>`)

A slug is a **name, not a secret**. It grants nothing on its own: every request resolves the slug to
an employee and then re-applies the same published, active and not-password-protected gate as the
token route. Consequences that are deliberate:

- The open directory (`/`) lists only active, published, listed, password-free profiles. A slug that
  is not listed is still open if the profile is published — the directory is a listing, not the
  authorisation.
- A profile with a gate password is never served at a slug; its only entrance is `/p/<token>` plus the
  passphrase cookie, so the readable path cannot become a way around the gate.
- Deactivating an employee unpublishes and unlists the profile; the slug route additionally requires
  `employees.status = 'active'`, so an older published row cannot keep serving a retired person.
- Slugs are unique across active **and retired** rows. A rename retires the old row, inserts the new
  one, and `/employee/<old>` redirects to the current address; the old address is never reissued to a
  different person. The rotate path retires before inserting because the partial unique index allows
  one active slug per employee, and restores the old row if no insert succeeds.
- Slug input is matched with a parameterised equality query; it is never interpolated into SQL or a
  filesystem path. Output is rendered by React, so a crafted name cannot inject markup.

## 7. Optional passphrase gates

`src/server/share-access.ts`, cookie `sv_share`, used by profile and directory gates:

- Gate passwords are scrypt hashes — never plaintext — on the profile/directory row.
- The grant cookie carries `{ref, expiresAt}` where `ref` is
  `profile|directory:<token row id>:<tail of the stored hash>`. Ids and a hash tail, never the share
  token and never the password. 8-hour life, same HMAC and `timingSafeEqual` treatment as the admin
  session, `httpOnly`, `sameSite=lax`, `secure` in production.
- Changing or removing the passphrase changes the epoch, so every older grant stops opening the
  link without anything having to be revoked server-side.
- Wrong passphrases are audited (`share.unlock_failed`) and correct ones (`share.unlocked`); both
  write only the share's identity, never the secret or the password.
- Limits, stated honestly: the gate has no separate throttle — a share URL behind a passphrase is
  guessable at whatever rate the host allows, which is why a gate is a convenience on a known-audience
  link and not a substitute for keeping the address private. It also does not protect the PDF/CSV
  export of an attendance summary beyond the same per-request check.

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
endpoints this app already exposes, and those are session-gated (§5) and written to the audit trail
(§11 of `audit-logging.md`). There is no third-party script, no external font and no analytics tag to
policy; `worker-src` is stated for completeness, because QR decoding runs `jsqr` on the main thread
and no service worker is registered.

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
env-var value or password hash in page output or `audit_entries.details`.

Not proven, recorded here rather than glossed:

- **Server actions were not fuzzed over HTTP.** In dev, a server-action POST from a hand-built
  request does not reach the action (multipart returns 500 "Connection closed", urlencoded 404), so
  cookie attributes are read from `src/lib/session.ts` instead of observed on a response, and the
  throttle is exercised in-process. A staging run behind real TLS with a browser session is the fix
  for this gap.
- The throttle is single-process, so its behaviour under a multi-instance deployment is reasoned
  about, not measured.
- No external dependency audit, secret-scanning or malware/SCA pipeline is configured in this repo.
  `npm audit` before a real deployment is a manual step; see [`deployment.md`](deployment.md).
- No formal penetration test or compliance certification has been performed, and nothing here should
  be read as claiming one.

## 12. What is deliberately not here

No 2FA, no SSO, no per-role permissions, no IP allowlist, no WAF rules, no per-object storage ACLs
(there is no object storage — photographs are pasted `https` links), no field-level encryption at
rest beyond the two sealing keys, and no key-rotation ceremony. `AUTH_SECRET`, `QR_CREDENTIAL_KEY`
and `SHARE_TOKEN_KEY` are single active values each; rotating one revokes what was issued under the
old value (sessions die, sealed tokens must be re-issued), which is why `docs/deployment.md` treats
rotation as a planned operation rather than a config edit.
