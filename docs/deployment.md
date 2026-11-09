# Deployment preparation

**Status: prepared, not published.** Nothing in Phase 4 deployed this application, changed a DNS
record, or touched live infrastructure. What follows is the procedure for whoever does, plus the
measurements taken locally. The Neon branch this repository is linked to is the only database it has
ever written to; the app has never been served from a public origin.

Related: [`security-guidelines.md`](security-guidelines.md) · [`architecture.md`](architecture.md) ·
[`testing-checklist.md`](testing-checklist.md) · [`database-schema.md`](database-schema.md)

---

## 1. What has to exist before the first request

| Requirement | Where it comes from |
| --- | --- |
| Node ≥ 20 (the build was measured on the version in §7) | `package.json` has no engines field yet — state it in the host |
| A Neon project and branch | `neon init` writes `.neon` and `.env.local`; both are git-ignored |
| The thirteen tables, in migration order | `drizzle/0000…0009`, applied by `npm run db:migrate` — `0008` drops `audit_entries`, `0009` adds the two face tables additively and widens `attendance_source` |
| Seven environment variables | §2 |
| Two ONNX model files, **only if face recognition is to run** | `public/models/`, read from disk by the server. They are git-ignored in this working tree and the owner has committed them to the GitHub remote, so a build pulled from that repository receives them; a build from any other source needs them placed by hand. Nothing downloads them — see [`face-recognition.md`](face-recognition.md) §3 and §7. |
| TLS in front of the process | §5; HSTS is only sent when the proxy says `x-forwarded-proto: https` |
| One admin account | `npm run admin:create` — there is no signup, no seed, and no default password anywhere |

## 2. Environment

`.env.local` in development, the host's secret store in production. Never commit, never paste into
chat or an issue, never echo into a log — `src/server/log.ts` redacts credential-shaped keys before a
line is written, and the probes assert no env-var value appears in any page they fetch. Nothing
scans the process log itself: that guarantee is the redaction in `log.ts`, plus the fact that no
module reads these variables into a response.

| Variable | Required | What it does | If missing |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | pooled Neon connection string, used by `src/db/client.ts` | the app throws on the first query |
| `DATABASE_URL_UNPOOLED` | for tooling | direct connection, used by Drizzle Kit | `db:studio` / `db:generate` fail |
| `NEON_BRANCH` | for tooling | the branch migrations and backups name | the backup file is labelled `branch` |
| `AUTH_SECRET` | yes | signs `sv_session` and `sv_share`, and salts the address/identifier buckets | `session.ts` and `share-access.ts` throw with a message naming the variable |
| `QR_CREDENTIAL_KEY` | yes | AES-256-GCM key sealing QR credential tokens; `npm run qr:key` writes one | a credential cannot be re-displayed or opened |
| `SHARE_TOKEN_KEY` | yes | AES-256-GCM key sealing share tokens; `npm run share:key` writes one | an existing link cannot be opened for copying |
| `FACE_TEMPLATE_KEY` | yes, to use face recognition | AES-256-GCM key sealing face templates at rest, plus the HKDF secret match tickets are signed with; `npm run face:key` writes one | enrollment and recognition both refuse to run. Rotating it orphans every stored template — the people must re-register |
| `APP_URL` | **yes in production** | absolute origin every share address is built on | links fall back to the request origin, which behind a proxy can be an internal host |
| `LOG_LEVEL` | no | `debug`…`critical`, default `info` | defaults to `info` |
| `LOG_ENABLED` | no | `0` silences the operational log | logging is on |
| `NODE_ENV` | set by the runtime | switches cookies to `secure` and drops `'unsafe-eval'` from the CSP | development behaviour |

`APP_URL` matters more than it looks: a public profile address is minted once and printed on cards.
If it is built on the wrong origin, every published link points at the wrong host until it is
regenerated, and regeneration retires the old address.

## 3. Build and run

```bash
npm ci
npm run typecheck && npm run lint && npm run build
npm run start            # serves the production build
```

`next.config.ts` sets `cacheComponents: true` and `partialPrefetching: true`; the build output below
is what those produce. No `output: "standalone"` is configured, so the host runs `next start` inside
the repository rather than a self-contained server bundle — worth adding if the platform prefers a
single artifact.

Health check for an orchestrator or uptime probe:

```
GET /api/health   →  200 {"status":"ok","database":"ok"}
                     503 {"status":"degraded","database":"unreachable"}   (Cache-Control: no-store)
```

It is the one route reachable without a session. It reports liveness and database reachability and
nothing else — no version, no counts, no hostnames — and the driver's error text stays in the process
log as `health.database_unreachable`.

## 4. Migrations

- Generate from a schema edit only: `npm run db:generate` → a numbered `.sql` in `drizzle/`.
- **Read the generated SQL before applying it.** `scripts/_qa_db_integrity.mts` checks the shape of
  what is already applied; nothing reviews a migration for you. Drizzle Kit's interactive commands are
  not used here, and the project rule is that destructive migrations are never run automatically.
- Apply with `npm run db:migrate` (`scripts/migrate.ts`, which reads `DATABASE_URL` and runs the
  folder through Drizzle's migrator). It is forward-only: there is no `down` script, because
  undoing a schema change is done by applying a new one, not by pretending the old one did not happen.
- Prefer a Neon branch: migrate and exercise the branch, then promote. `neon` CLI:
  `neon branches create --project <id> --name <name>`, point `DATABASE_URL` at it, run the suite, then
  apply the same migrations to `main`.
- Then: snapshot (§6), restart the app (new tables need a fresh process for the prepared statements),
  and confirm `/api/health`.

## 5. TLS, proxy and headers

The app sets its own headers (§8 of `security-guidelines.md`), but three things only exist at the
edge:

1. **TLS termination.** Terminate it at the proxy or the platform, forward
   `x-forwarded-proto: https` so HSTS is emitted, and redirect plain HTTP to HTTPS at the edge —
   `next.config.ts` does not redirect, because a redirect to a host it cannot see is worse than none.
2. **`x-forwarded-for`.** The login throttle keys on the first value of that header. A proxy that
   does not set it makes every attempt share the key `"unknown"`; a client that can spoof it can
   reset its own bucket. Configure the proxy to overwrite it, and put the platform's own
   rate limiter in front of `/login` as well — see §4 of `security-guidelines.md`.
3. **`APP_URL`** must be the public HTTPS origin so share addresses resolve from outside.

Set `NODE_ENV=production` so session and grant cookies carry `Secure`.

## 6. Backup and restore

| Need | How |
| --- | --- |
| Before a migration or a bulk change | `npm run db:backup` → `.qa/backups/<branch>-<timestamp>.json`, counts printed and no values in the console. It snapshots the ten tables listed in `scripts/_backup_db.mts`, which is **not** all eleven: `employee_slugs` is missing from that list, so a snapshot is not a complete copy of the branch |
| Point-in-time recovery | Neon's own instant restore on the branch — the supported way to go back, and the reason a restore is not a script in this repository |
| Recovery to a new branch | Neon branch restore / `neon branches restore`, then repoint `DATABASE_URL` and restart |
| Verifying a restore | `npm run db:backup` against the restored branch and compare the per-table counts the first backup printed |
| Before an in-app destructive action (§5 of `security-guidelines.md`) | `npm run db:backup` first — the portal has no undo, and Neon instant restore is the only way back |

Rules that survive any restore: the four password-gated destructive actions are the only code that
destroys business rows (§5 of `security-guidelines.md`), and a restore that rolls attendance back is a
business decision, not an operations shortcut. Since `audit_entries` was dropped by `0008` there is no
row anywhere saying a delete happened, who made it or when — so the snapshot taken beforehand, or
Neon's own restore window, is the only account of what is being undone.

## 7. Measured locally

`npm run build` and `npm run start` against this branch on 9 November 2026, production mode, Node
v26.12.1, Next 16.4.5 (Turbopack), Windows, the linked Neon branch, one client on loopback. This is
the measurement of the build that carries the face module; the numbers in the previous release note
were taken before it.

**Checks before the build.** `npm run typecheck` — 0 errors. `npm run lint` — silent, 0 warnings.

**The build** (`.qa/build-face.log`): Turbopack compiled in 9.8 s and 31 static generations finished in
2.0 s. The route table prints 36 entries — 24 partial-prerendered shells that stream their data from
Neon (`◐`), 10 handlers rendered on demand (`ƒ`: `/`, which awaits `connection()` so the directory gate
is answered per request, the two API routes, `/api/health` and the six export/download routes), 2 fully
static (`○`: `/icon.svg`, `/_not-found`). The three new `◐` rows are `/dashboard/face-scanner`,
`/dashboard/face-scanner/faces` and `/dashboard/face-scanner/faces/new`.
On disk the deployable parts are `.next/server` 55 MB and `.next/static` 1.8 MB; the 2.2 GB
`.next/dev` directory is Turbopack's development cache and never ships.

**The server**: `npx next start -p 3212` reported `Ready in 544ms`.

**One cold request per surface, then a warm one** (`scripts/_measure_cold.mts`, `.qa/cold-face.log`).
Share addresses are opened by the script for the run and closed again afterwards, so the table names
the routes rather than the links. The branch holds no attendance at the moment of the run, so the
summary, PDF and CSV rows measure the shape of an empty result rather than a working day's worth of
rows:

| surface | cold | warm | status | body |
| --- | --- | --- | --- | --- |
| `/login` | 1666 ms | 382 ms | 200 | 28 KB |
| `/api/health` | 338 ms | 340 ms | 200 | 0 KB |
| `/p/<address that does not resolve>` | 40 ms | 33 ms | 200 | 26 KB |
| `/p/<published profile>` | 2569 ms | 1113 ms | 200 | 35 KB |
| `/p/<profile>/attendance` | 2052 ms | 1920 ms | 200 | 43 KB |
| `/directory/<token>` | 1093 ms | 1237 ms | 200 | 78 KB |
| `/dashboard` | 1562 ms | 1518 ms | 200 | 138 KB |
| `/dashboard/employees` | 1229 ms | 1085 ms | 200 | 385 KB |
| `/dashboard/face-scanner` | 832 ms | 797 ms | 200 | 81 KB |
| `/dashboard/face-scanner/faces` | 1318 ms | 1336 ms | 200 | 489 KB |
| `/dashboard/face-scanner/faces/new` | 968 ms | 998 ms | 200 | 75 KB |
| employee card PDF | 3448 ms | 2141 ms | 200 | 38 KB |
| public profile PDF | 3139 ms | 3355 ms | 200 | 30 KB |
| attendance history CSV | 1431 ms | 1602 ms | 200 | 0 KB |
| report CSV | 11491 ms | 1187 ms | 200 | 0 KB |
| public attendance PDF | 2601 ms | 2214 ms | 200 | 30 KB |

What the numbers say: the three face routes land inside the same band as the rest of the admin side —
the scanner at 832 ms and the registration flow at 968 ms are among the quicker pages here, and neither
reads more than it has to. `/dashboard/face-scanner/faces` is the largest body on the portal at 489 KB,
because one request carries the four counts, the filter controls and every registration row; it answers
in 1.3 s on a branch with nothing enrolled, and that is the figure to re-read once people are enrolled.
`report CSV` produced this run's outlier: 11.5 s cold against 1.2 s warm, where the same row measured
1023 ms cold in the pre-face run. Nothing in the face module touches the report export, and the warm
figure is unchanged, so this is being recorded as an unexplained first-touch spike rather than a
property of the export — re-measure it before quoting either number. Read the cold column as the shape of each
surface and treat individual figures as indicative only; the floor of roughly a quarter of a second per
Neon round trip still holds, and the closed-link page remains the fastest thing here at 33 ms. Deployed
in the same region as the branch, the pages should fall towards that floor.

What these numbers are not: a load test (one client, one request each, no concurrency), a TLS
measurement (loopback HTTP, so HSTS and the proxy path in §5 stay unverified locally), or a CDN
measurement (there is no CDN). The PDF rows include document assembly and the photograph fetch, so
they are the honest cost of a download rather than of a page view.

**The security probes re-run against this production server** answered 198 pass and 1 skip out of the
199 assertions (`.qa/probes-face.log`); the skip is the retired-employee check, which the suite
declines when no retired person is on the branch. `ADMIN_READS` gained the three face routes, so each
of them is now checked anonymously and with a forged cookie for anything in the body that could only
come from a query.

## 8. Going live — the short version

1. Provision the host, set all of §2 including `APP_URL`, `NODE_ENV=production`.
2. `npm ci && npm run typecheck && npm run lint && npm run build`.
3. `npm run db:migrate` on the target branch, after reading the SQL and taking `npm run db:backup`.
4. `npm run admin:create` with a long password; sign in once, confirm the dashboard, the scanner
   camera prompt, and one published profile link.
5. TLS + `x-forwarded-proto` + `x-forwarded-for` at the edge; confirm with
   `curl -I https://<host>/dashboard` that the header set in §8 of `security-guidelines.md` arrives,
   including HSTS.
6. Point the uptime probe at `/api/health`.
7. Publish nothing employee-facing until the profile and directory links have been generated *after*
   `APP_URL` was correct — an address minted on the wrong origin has to be retired and reissued.
8. Keep `docs/testing-checklist.md` next to the deploy: it is the list to re-run after any change that
   touches auth, tokens, attendance or exports.

## 9. What is not prepared

No CI pipeline, no container definition, no infrastructure-as-code, no blue/green or canary story, no
log or metric shipping target, no key-rotation runbook beyond the note in §12 of
`security-guidelines.md`, and no staging environment exists yet. The application is deployable; the
deployment itself has not been built.
