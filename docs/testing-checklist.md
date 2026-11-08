# Testing checklist

Every suite the project has, what it actually proves, and the last real result measured against the
linked Neon branch. Results are copied from the logs in `.qa/`, not asserted from the code — if a
suite has not been re-run since a change, the date in this file is the honest answer to "is it green
for that change?".

**Last full pass: 8 November 2026**, dev server on `:3111` for the HTTP and browser suites, and a
production build on `:3112` for the timings in §7 of [`deployment.md`](deployment.md) and a repeat of
the security probes. Nothing was published to any public origin.

The improvement pass on the same day re-ran every suite below and all passed. Those reruns were
watched in the terminal rather than archived, so the times and counts quoted here come from the last
saved run earlier the same day, and the linked `.qa/` log is that saved copy.

Related: [`security-guidelines.md`](security-guidelines.md) · [`audit-logging.md`](audit-logging.md) ·
[`deployment.md`](deployment.md) · [`phase-roadmap.md`](phase-roadmap.md)

---

## 1. How to run them

| What | Command |
| --- | --- |
| All 13 non-browser suites in order | `node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| One suite | `NODE_OPTIONS="--conditions=react-server" node ./node_modules/tsx/dist/cli.mjs scripts/<name>.mts` |
| A subset | `QA_SUITES=_test_qr,_qa_db_integrity node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| The three browser suites | the same command, one at a time — they each open a Chrome debug port |

Two rules that exist because breaking them produced false failures, not real ones:

- **one regression run at a time**, and **one browser suite at a time**. The suites share the live
  rows, so an overlapping process can set a gate password the other one is still asserting against.
- **the dev server has to be up on `:3111`** for anything that reads HTML. A suite that cannot reach
  it fails loudly rather than skipping.

## 2. Data and flow suites (no browser, no HTML)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_test_qr` | 256-bit credentials, their hash+seal round trip, one live credential per employee, re-display, rotation retiring the old row | PASS 11 s |
| `_test_attendance` | check-in/check-out through the real flow: one session per employee per company day, late flags, durations, corrections keeping the proving event | PASS 11 s |
| `_test_daily` | the day boundary is the company-timezone day, never UTC and never a stored wall time | PASS 9 s |
| `_test_employee_history` | one employee's history, totals and the filters the screen offers | PASS 5 s |
| `_test_reports` | the company dataset: ranges, statuses, department and search filters agree with the row queries | PASS 3 s |
| `_test_exports` | CSV/XLSX/PDF builders over a real dataset, and that a filter cannot widen an export past what the screen showed | PASS 7 s |
| `_test_account` | admin credential rules on throwaway fixtures: scrypt hashing, session-version bump signing everyone else out, no dummy admin | PASS 13 s |
| `_test_departments_settings` | department CRUD constraints and the singleton company settings row, both through the same statements the actions run | PASS 13 s |
| `_qa_db_integrity` | 19 read-only questions against the live data — duration arithmetic, orphan rows, duplicate links, unique hashes, audit categories | PASS 8 s, 19/19 zero problems |

## 3. Screens and documents (HTML the server streamed)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_public_pages` | visibility matrix, the allowlist DTO, gates, revocation, `noindex`, the summary periods, the readable `/employee/<slug>` address and its gate, and that an employee code, email or phone cannot reach a public page without approval | PASS 70 s |
| `_qa_admin_screens` | the admin side: roster, profile editor, directory controls, the addresses only ever rendered into the admin's own page, and a teardown that hands the borrowed profile and directory back | PASS 51 s |
| `_qa_phase4_docs` | the four printed artefacts, unpacked from the PDF bytes: text, geometry, and that no internal identifier is printed | PASS 39 s |
| `_qa_phase5_audit` | `/dashboard/audit-logs`: stats, table, detail, every filter, pagination, the audited CSV export and the mobile cards | PASS 24 s |

## 4. Browser suites (headless Chrome over CDP)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_viewports` | every screen at 360/375/390/430/768/1024/1280/1440 measured from clipped boxes, plus screenshots in `.qa/render` | PASS — 132 screen/width measurements, 0 failing, no browser console notices (`.qa/viewport-final.log`) |
| `_qa_accessibility` | WCAG 2.2 AA measured in the rendered page: names, contrast against composited backgrounds, focus order and rings, target sizes, heading structure | PASS — 21 screens × 2 widths, 0 findings, worst text contrast 4.75:1 (`.qa/a11y-r7.log`) |
| `_qa_click_through` | the profile panel driven by real DOM events: typed text, ticked boxes, confirm sheet, publish/revoke badge — each write checked in the page, in the server's own read and in the audit trail | PASS — 27 checks, 0 failures (`.qa/click-final.log`) |

## 5. Security probes

`_qa_security_probes` asks the running app, over HTTP and against the real branch: header set and
values, valid/forged/expired/tampered/ghost/stale cookies, every admin read reached anonymously,
token entropy and seal round trips, revocation enforced per request, hidden records absent from the
directory, injection in paths and query strings, and no credential material in any page or audit row.

| Run | Result |
| --- | --- |
| dev server `:3111` | PASS — 160 assertions, 0 problems (`.qa/probes-2.log`) |
| production build `:3112` | PASS — 159 assertions, 1 skip, 0 problems (`.qa/probes-prod.log`); the skip is the directory round-trip, which needs a live directory link to exist when the suite starts |

## 6. Build gates

| Gate | Command | Last result |
| --- | --- | --- |
| Types | `npm run typecheck` | 0 errors |
| Lint | `npm run lint` | silent, 0 warnings |
| Production build | `npm run build` | succeeds, 36 route entries (improvement pass) |
| Boots in production mode | `npm run start -- -p 3112` | `Ready in 594ms`; the security probes pass against the production build |

## 7. Re-run keyed to what changed

| If you touched | Minimum honest check |
| --- | --- |
| `src/server/**` queries or actions | the matching `_test_*` suite + `_qa_db_integrity` |
| a public route or `public-profile.ts` | `_qa_public_pages` + `_qa_security_probes` |
| an admin screen's markup | `_qa_admin_screens`, then `_qa_viewports` and `_qa_accessibility` for that screen |
| `globals.css` tokens or a button variant | `_qa_accessibility` — contrast is measured, not assumed |
| `middleware.ts` / headers / session code | `_qa_security_probes` |
| anything that writes a row | `_qa_phase5_audit` + `_qa_db_integrity` |
| a migration | read the SQL, `npm run db:backup`, then `_qa_db_integrity` against the branch |

## 8. What no suite covers, stated plainly

- **TLS and the proxy.** HSTS and the `x-forwarded-proto` branch are reasoned about in
  `security-guidelines.md` §5 and unmeasured here: everything above ran on loopback HTTP.
- **Server actions from a hand-built request.** A forged action POST does not reach the action in dev,
  so cookie attributes are read from `src/lib/session.ts` rather than observed on a response.
- **More than one process.** The login throttle and the in-memory caches are per-instance; behaviour
  across replicas is designed for, not demonstrated.
- **A real camera.** The scan path is exercised by submitting a credential through the same flow the
  page uses; `getUserMedia` and `BarcodeDetector` need a phone and a person.
- **A restore drill.** `npm run db:backup` has produced a file and the counts it printed match the
  branch; restoring that file into a fresh branch has not been performed.
- **A printed card.** The PDF's bytes, text and geometry are asserted; the card has not been printed.
- **A screen reader.** The accessibility suite runs the machine-checkable rules of WCAG 2.2 AA. It is
  not a substitute for NVDA or VoiceOver over the admin flows.
- **Load.** The timings in `deployment.md` §7 measure single requests. Nothing here is a concurrency
  test, and no queueing, connection-pool exhaustion or scale-to-zero cold-start number is claimed.
