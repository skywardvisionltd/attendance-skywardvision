# Testing checklist

Every suite the project has, what it actually proves, and the last real result measured against the
linked Neon branch. Results are copied from the logs in `.qa/`, not asserted from the code — if a
suite has not been re-run since a change, the date in this file is the honest answer to "is it green
for that change?".

**Last full pass: 9 November 2026**, after the Activity History removal, against a production build on
`:3210`: the thirteen non-browser suites ran in order and all thirteen passed
(`.qa/regression-final.log`), and the four browser suites each ran on their own against the same
build. The numbers in §7 of [`deployment.md`](deployment.md) come from that build too. Nothing was
published to any public origin.

What the removal changed in the harness: `scripts/_qa_phase5_audit.mts` and `scripts/_peek_audit.mts`
are deleted, `scripts/_qa_db_integrity.mts` asks 17 questions rather than 19, and
`scripts/_qa_regression.mts` runs thirteen non-browser suites rather than fourteen.

Browser markup is measured against a production build because a long-running `next dev` process keeps
serving the partial-prerendered shell it captured before the change: against the dev server on `:3000`
the reports charts render as zero bars while the same build renders thirteen. Restart the dev server
before judging a chart, dialog or new page locally.

Related: [`security-guidelines.md`](security-guidelines.md) · [`deployment.md`](deployment.md) ·
[`phase-roadmap.md`](phase-roadmap.md) · [`architecture.md`](architecture.md) (operational logging)

---

## 1. How to run them

| What | Command |
| --- | --- |
| All 13 non-browser suites in order | `APP_URL=http://localhost:3210 node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| One suite | `APP_URL=http://localhost:3210 NODE_OPTIONS="--conditions=react-server" node ./node_modules/tsx/dist/cli.mjs scripts/<name>.mts` |
| A subset | `QA_SUITES=_test_qr,_qa_db_integrity APP_URL=http://localhost:3210 node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| The four browser suites | the same command, one at a time — they each open a Chrome debug port |

Two rules that exist because breaking them produced false failures, not real ones:

- **one regression run at a time**, and **one browser suite at a time**. The suites share the live
  rows, so an overlapping process can set a gate password the other one is still asserting against.
- **a server has to be up and `APP_URL` has to name it** for anything that reads HTML. This pass used
  `npx next start -p 3210` against a fresh production build rather than the dev server on `:3000`,
  which answers with the shells it prerendered before the change. A suite that cannot reach `APP_URL`
  fails loudly rather than skipping.

## 2. Data and flow suites (no browser, no HTML)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_test_qr` | 256-bit credentials, their hash+seal round trip, one live credential per employee, re-display, rotation retiring the old row | PASS 9 Nov, 11 s |
| `_test_attendance` | check-in/check-out through the real flow: one session per employee per company day, late flags, durations, corrections keeping the proving event | PASS 9 Nov, 10 s |
| `_test_daily` | the day boundary is the company-timezone day, never UTC and never a stored wall time | PASS 9 Nov, 8 s |
| `_test_employee_history` | one employee's history, totals and the filters the screen offers | PASS 9 Nov, 8 s |
| `_test_reports` | the company dataset: ranges, statuses, department and search filters agree with the row queries | PASS 9 Nov, 3 s |
| `_test_exports` | CSV/XLSX/PDF builders over a real dataset, and that a filter cannot widen an export past what the screen showed | PASS 9 Nov, 7 s — on a branch with no attendance it writes one probe session, deletes it again, and says so if it cannot |
| `_test_account` | admin credential rules on throwaway fixtures: scrypt hashing, session-version bump signing everyone else out, no dummy admin | PASS 9 Nov, 13 s |
| `_test_departments_settings` | department CRUD constraints and the singleton company settings row, both through the same statements the actions run | PASS 9 Nov, 14 s |
| `_test_deletions` | the destructive paths on probe rows the suite creates: an employee delete emptying all seven tables including the live share-link row, a department delete that leaves its people unassigned, a reports-window delete that stops at its boundary, and a failing second statement rolling the first back | PASS 9 Nov, 16 s — 19 checks |
| `_qa_db_integrity` | 17 read-only questions against the live data — duration arithmetic, orphan rows, duplicate links, unique hashes. It asked 19 while `audit_entries` existed; the two audit aggregates left with the table | PASS 9 Nov, 8 s, 17/17 zero problems, re-run against the post-removal build |

## 3. Screens and documents (HTML the server streamed)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_public_pages` | visibility matrix, the allowlist DTO, gates on both entrances, revocation, `noindex`, the summary periods, the readable `/employee/<slug>` address showing the same password dialog as the private link and landing back on itself, and that an employee code, email or phone cannot reach a public page without approval | PASS 9 Nov, 74 s. It clears a stored directory password at the start, because that gate would otherwise hide every listing it is about to read, and hands the stored hash back at teardown |
| `_qa_admin_screens` | the admin side: roster, profile editor, directory controls, the addresses only ever rendered into the admin's own page, and a teardown that hands the borrowed profile and directory back | PASS 9 Nov, 45 s |
| `_qa_phase4_docs` | the four printed artefacts, unpacked from the PDF bytes: text, geometry, and that no internal identifier is printed | PASS 9 Nov, 37 s |

## 4. Browser suites (headless Chrome over CDP)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_viewports` | every screen at 360/375/390/430/768/1024/1280/1440 measured from clipped boxes, plus screenshots in `.qa/render` | PASS 9 Nov — 116 screen/width measurements, 0 failing, no browser console notices (`.qa/viewport-final.log`). The reports screen now seeds one attendance row for its own run, so the charts are measured with data in them instead of the empty state |
| `_qa_accessibility` | WCAG 2.2 AA measured in the rendered page: names, contrast against composited backgrounds, focus order and rings, target sizes, heading structure | PASS 9 Nov — 19 screens × 2 widths, 0 findings, worst text contrast 4.71:1 (`.qa/a11y-final.log`). The two duplicate-id findings on the employee page's share-link inputs are gone |
| `_qa_click_through` | the profile panel driven by real DOM events: typed text, ticked boxes, confirm sheet, publish/revoke badge — each write checked in the page and in the server's own read. It checked the audit trail as well until that table was dropped | PASS 9 Nov — 17 checks, 0 failures (`.qa/click-final.log`); the count fell from 27 with the audit assertions, and the run seeds one attendance row when the branch has none |
| `_qa_owner_pass` | the destructive controls driven in a real browser and then cancelled: every delete dialog read for what it promises and its password (and typed-name) gate, the settings reset card, the reports charts opened by hover and by Tab, the profile gate typed through, and the 404 — with the row counts of the reports window re-read afterwards to prove nothing went | PASS 9 Nov — 48 checks, 0 failures; it also seeds one attendance row so the delete dialogs have a real count to name |

## 5. Security probes

`_qa_security_probes` asks the running app, over HTTP and against the real branch: header set and
values, valid/forged/expired/tampered/ghost/stale cookies, every admin read reached anonymously,
token entropy and seal round trips, revocation enforced per request, hidden records absent from the
directory, injection in paths and query strings, and no credential material in any page it fetches.
No probe reads the process log, so the redaction in `src/server/log.ts` is reasoned about from the
source rather than measured — see §11 of [`security-guidelines.md`](security-guidelines.md).

| Run | Result |
| --- | --- |
| dev server `:3111` | PASS — 160 assertions, 0 problems (`.qa/probes-2.log`). Predates the Activity History removal and has not been re-run against a dev server since |
| production build `:3210` | PASS 9 Nov — 192 assertions, 1 skip, 0 problems (`.qa/probes-prod.log`); the skip is the retired-employee check, which needs a retired person on the branch |

## 6. Build gates

| Gate | Command | Last result |
| --- | --- | --- |
| Types | `npm run typecheck` | 0 errors |
| Lint | `npm run lint` | silent, 0 warnings |
| Production build | `npm run build` | succeeds 9 Nov, 33 route entries — 21 partial-prerendered, 10 dynamic handlers, 2 static |
| Boots in production mode | `npx next start -p 3210` | 9 Nov: `Ready in 478ms`, ~169 MB resident; the security probes pass against it |

## 7. Re-run keyed to what changed

| If you touched | Minimum honest check |
| --- | --- |
| `src/server/**` queries or actions | the matching `_test_*` suite + `_qa_db_integrity` |
| a public route or `public-profile.ts` | `_qa_public_pages` + `_qa_security_probes` |
| an admin screen's markup | `_qa_admin_screens`, then `_qa_viewports` and `_qa_accessibility` for that screen |
| `globals.css` tokens or a button variant | `_qa_accessibility` — contrast is measured, not assumed |
| `middleware.ts` / headers / session code | `_qa_security_probes` |
| anything that writes a row | the matching `_test_*` suite + `_qa_db_integrity`. There is no audit suite to run any more, and nothing checks that a write left a trace behind |
| `src/server/deletion.ts`, `confirm-password.ts` or a delete dialog | `_test_deletions`, then `_qa_owner_pass` for the dialog itself |
| a chart, the 404 or the public gate markup | `_qa_owner_pass` |
| a migration | read the SQL, `npm run db:backup`, then `_qa_db_integrity` against the branch |

## 8. What no suite covers, stated plainly

- **The site reset.** `resetCompanyData()` is never called by a harness: it empties the branch it
  runs against, and the probe-row pattern every other suite uses cannot survive it. Its guards —
  password, the word `RESET`, the refusal to wipe an already-empty database — are read, not executed.
- **A delete taken all the way.** `_qa_owner_pass` opens every destructive dialog in a real browser,
  reads what it promises, checks the password and typed-name gates and cancels — and re-counts the
  rows afterwards to prove nothing went. What no harness does is press the final button: an actual
  deletion driven from a page. `_test_deletions` runs the same server functions with the same
  arguments, so the write itself is proven, just not from the dialog.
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
