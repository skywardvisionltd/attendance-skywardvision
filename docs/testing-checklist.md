# Testing checklist

Every suite the project has, what it actually proves, and the last real result measured against the
linked Neon branch. Results are copied from the logs in `.qa/`, not asserted from the code — if a
suite has not been re-run since a change, the date in this file is the honest answer to "is it green
for that change?".

**Last full pass: 9 November 2026**, with the face module and the `removeFaceRegistration()` move into
`src/server/deletion.ts` in it, against a production build served on `:3212` (`npx next start -p 3212`,
`Ready in 544ms`): the fourteen non-browser suites ran in order in one process and all fourteen passed
(`.qa/regression-face.log`), the four browser suites each ran on their own against that same build, and
`_qa_security_probes` re-ran there with the three face routes added to `ADMIN_READS` — 198 assertions,
1 skip, 0 problems. Nothing was published to any public origin.

(Four `next start` processes were live on this machine during that work — `:3112`, `:3210`, `:3211` and
the `:3212` these numbers come from — each holding the `.next` directory it started from. An
`npm run build` while any of them is running rewrites the chunks underneath it, and the stale server
then answers with 500s on `/_next/static/*.js` and `ChunkLoadError` in the page. That is exactly how one
viewport run managed to report 50 of 140 measurements failing while the app was fine; the same script
against a server started after the build reported 0. Check which build a port is holding before
believing a browser failure.)

What the removal changed in the harness: `scripts/_qa_phase5_audit.mts` and `scripts/_peek_audit.mts`
are deleted, `scripts/_qa_db_integrity.mts` asks 17 questions rather than 19, and
`scripts/_qa_regression.mts` ran thirteen non-browser suites rather than fourteen. It is back to
fourteen now, with `_test_face_flow` added by the face module.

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
| All 14 non-browser suites in order | `APP_URL=http://localhost:3210 node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| One suite | `APP_URL=http://localhost:3210 NODE_OPTIONS="--conditions=react-server" node ./node_modules/tsx/dist/cli.mjs scripts/<name>.mts` |
| A subset | `QA_SUITES=_test_qr,_qa_db_integrity APP_URL=http://localhost:3210 node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| The four browser suites | the same command, one at a time — they each open a Chrome debug port |

Two rules that exist because breaking them produced false failures, not real ones:

- **one regression run at a time**, and **one browser suite at a time**. The suites share the live
  rows, so an overlapping process can set a gate password the other one is still asserting against.
- **a server has to be up and `APP_URL` has to name it** for anything that reads HTML. This pass used
  `npx next start -p 3212` against a fresh production build rather than the dev server on `:3000`,
  which answers with the shells it prerendered before the change. A suite that cannot reach `APP_URL`
  fails loudly rather than skipping, and `APP_URL` is not a default the regression runner sets — run it
  as `APP_URL=http://localhost:3212 node scripts/_qa_regression.mts`, or the HTML suites measure
  whatever port they fall back to.

## 2. Data and flow suites (no browser, no HTML)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_test_qr` | 256-bit credentials, their hash+seal round trip, one live credential per employee, re-display, rotation retiring the old row | PASS 9 Nov, 14 s |
| `_test_attendance` | check-in/check-out through the real flow: one session per employee per company day, late flags, durations, corrections keeping the proving event | PASS 9 Nov, 15 s |
| `_test_daily` | the day boundary is the company-timezone day, never UTC and never a stored wall time | PASS 9 Nov, 11 s |
| `_test_employee_history` | one employee's history, totals and the filters the screen offers | PASS 9 Nov, 8 s |
| `_test_reports` | the company dataset: ranges, statuses, department and search filters agree with the row queries | PASS 9 Nov, 4 s |
| `_test_exports` | CSV/XLSX/PDF builders over a real dataset, and that a filter cannot widen an export past what the screen showed | PASS 9 Nov, 9 s — on a branch with no attendance it writes one probe session, deletes it again, and says so if it cannot |
| `_test_account` | admin credential rules on throwaway fixtures: scrypt hashing, session-version bump signing everyone else out, no dummy admin | PASS 9 Nov, 14 s |
| `_test_departments_settings` | department CRUD constraints and the singleton company settings row, both through the same statements the actions run | PASS 9 Nov, 20 s |
| `_test_deletions` | the destructive paths on probe rows the suite creates: an employee delete emptying all seven tables including the live share-link row, a department delete that leaves its people unassigned, a reports-window delete that stops at its boundary, and a failing second statement rolling the first back | PASS 9 Nov, 32 s — 19 checks |
| `_test_face_flow` | everything in the face module that does not need a camera: AES-256-GCM template sealing (round trip, single-byte tamper, wrong-key refusal), the shape rules a browser-submitted template must survive including NaN and Infinity, the matcher's threshold and ambiguity decisions, match-ticket forgery and expiry, the enrollment lifecycle on the live branch (`pending` written with consent and no template, a refused attempt left as `failed`, restart not forking the identity, gallery inclusion by embedding width, disable and re-enable), a `source = 'face'` attendance day that the unique index stops from duplicating, and a registration delete that leaves the person and their history alone. It prints, on purpose, what it did not prove: no model ran, so no accuracy claim is made anywhere in its output | PASS 9 Nov, 23 s — 72 checks, 0 failures |
| `_qa_db_integrity` | 17 read-only questions against the live data — duration arithmetic, orphan rows, duplicate links, unique hashes. It asked 19 while `audit_entries` existed; the two audit aggregates left with the table. It asks **nothing** about `employee_face_profiles` or `face_recognition_logs`: those invariants are covered by `_test_face_flow`'s own leftover checks, not here | PASS 9 Nov, 10 s, 17/17 zero problems |

## 3. Screens and documents (HTML the server streamed)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_public_pages` | visibility matrix, the allowlist DTO, gates on both entrances, revocation, `noindex`, the summary periods, the readable `/employee/<slug>` address showing the same password dialog as the private link and landing back on itself, and that an employee code, email or phone cannot reach a public page without approval | PASS 9 Nov, 74 s. It clears a stored directory password at the start, because that gate would otherwise hide every listing it is about to read, and hands the stored hash back at teardown |
| `_qa_admin_screens` | the admin side: roster, profile editor, directory controls, the addresses only ever rendered into the admin's own page, and a teardown that hands the borrowed profile and directory back | PASS 9 Nov, 53 s |
| `_qa_phase4_docs` | the four printed artefacts, unpacked from the PDF bytes: text, geometry, and that no internal identifier is printed | PASS 9 Nov, 40 s in the chain, and green again when run on its own (`.qa/face_docs_solo.log`). One earlier chain run reported 3 failures: the *public* profile document did not answer a PDF, so its label and employee-code checks went with it, while every internal and visitor-artefact check in the same run passed. The cause was not established — the run captured no status or body for those three, and the same build was green before and after — the leading suspect is gate state left by the browser suites that had just typed passwords onto that profile. Treat it as the documented cross-suite gate interference unless it recurs with evidence attached |

## 4. Browser suites (headless Chrome over CDP)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_viewports` | every screen at 360/375/390/430/768/1024/1280/1440 measured from clipped boxes, plus screenshots in `.qa/render` | PASS 9 Nov — 140 screen/width measurements, 0 failing (`.qa/face_viewports.log`). The three face screens are now in the list, which is why the count is 140 rather than 116. The only browser notices left are the two 404s per face-scanner width, which are the point of that page: the engine seam asking for `models/face_detection.onnx` and `models/face_embedding.onnx`. The settings card used to ask too, once per width for nothing, and does not any more. The reports screen still seeds one attendance row for its own run, so the charts are measured with data in them |
| `_qa_accessibility` | WCAG 2.2 AA measured in the rendered page: names, contrast against composited backgrounds, focus order and rings, target sizes, heading structure | PASS 9 Nov, 161 s — 22 screens × 2 widths, 0 findings (`.qa/face_accessibility.log`); the three face screens joined the 19. The worst text contrast on any of them is 4.63:1, above the floor the suite enforces, and the scanner's own engine notice reads at 4.81:1 |
| `_qa_click_through` | the profile panel driven by real DOM events: typed text, ticked boxes, confirm sheet, publish/revoke badge — each write checked in the page and in the server's own read. It checked the audit trail as well until that table was dropped | PASS 9 Nov, 88 s — 17 checks, 0 failures (`.qa/face_click.log`). Two earlier attempts died in the script's own setup or mid-navigation with `UND_ERR_CONNECT_TIMEOUT` reaching Neon (`.qa/face_click_timeout.log`); that is the branch being unreachable from the harness process, not a failure of the portal, and the third attempt ran the whole flow green |
| `_qa_owner_pass` | the destructive controls driven in a real browser and then cancelled: every delete dialog read for what it promises and its password (and typed-name) gate, the settings reset card, the reports charts opened by hover and by Tab, the profile gate typed through, and the 404 — with the row counts of the reports window re-read afterwards to prove nothing went | PASS 9 Nov, 141 s — 48 checks, 0 failures (`.qa/face_owner.log`). It covers no face control, and cannot yet: the disable and delete dialogs only exist on a `registered` row, and no row can reach that status without a model. The password gate in front of the face delete is therefore untested in a browser |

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
| production build `:3212`, face build | PASS 9 Nov — 198 assertions, 1 skip, 0 problems (`.qa/probes-face.log`). `ADMIN_READS` grew the three face routes, so "anonymous cannot read" and "a forged cookie cannot read" are now measured on each of them: six more assertions, all green, and no DB-derived string in any anonymous body |

## 6. Build gates

| Gate | Command | Last result |
| --- | --- | --- |
| Types | `npm run typecheck` | 0 errors |
| Lint | `npm run lint` | silent, 0 warnings |
| Production build | `npm run build` | succeeds 9 Nov, 36 route entries — 24 partial-prerendered, 10 dynamic handlers, 2 static (`.qa/build-face.log`) |
| Boots in production mode | `npx next start -p 3212` | 9 Nov: `Ready in 544ms`. The fourteen-suite chain and all four browser suites ran against that one server; resident memory was not measured this pass |

## 7. Re-run keyed to what changed

| If you touched | Minimum honest check |
| --- | --- |
| `src/server/**` queries or actions | the matching `_test_*` suite + `_qa_db_integrity` |
| a public route or `public-profile.ts` | `_qa_public_pages` + `_qa_security_probes` |
| an admin screen's markup | `_qa_admin_screens`, then `_qa_viewports` and `_qa_accessibility` for that screen |
| `globals.css` tokens or a button variant | `_qa_accessibility` — contrast is measured, not assumed |
| `middleware.ts` / headers / session code | `_qa_security_probes` |
| anything that writes a row | the matching `_test_*` suite + `_qa_db_integrity`. There is no audit suite to run any more, and nothing checks that a write left a trace behind |
| `src/server/deletion.ts`, `confirm-password.ts` or a delete dialog | `_test_deletions`, then `_qa_owner_pass` for the dialog itself — noting that `_qa_owner_pass` opens no face dialog, so `removeFaceRegistration()`'s password gate is checked at the data level only |
| a chart, the 404 or the public gate markup | `_qa_owner_pass` |
| the face module: `faces.ts`, `face-templates.ts`, `face-match.ts`, `face-secret.ts`, `face-ticket.ts`, `queries/faces.ts` | `_test_face_flow` — it is the only suite that reads those tables, and `_qa_db_integrity` asks nothing about them |
| a face screen's markup | `_qa_viewports` and `_qa_accessibility`, both of which now include the three face routes |
| the browser inference seam (`components/face/**`) | nothing covers it, and nothing can until authorized weights exist: see §8 |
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
- **Any face recognition at all.** No model has been supplied, so nothing has ever detected a face,
  embedded one, or compared two. `_test_face_flow` proves the storage, crypto, thresholds and
  permissions around that missing capability with arithmetic fixtures and says so on screen; the
  accuracy, false-accept and false-reject figures a real office needs are still absent, as is the
  packet capture that would show a camera frame staying on the device.
- **A face dialog.** `_qa_owner_pass` opens no face control, and structurally cannot yet: the disable
  and delete confirmations only render on a `registered` row. So `removeFaceRegistration()`'s password
  gate has never been clicked, only called — by `_test_face_flow`, one layer below the action that
  checks the password.
- **Liveness.** None exists, so none is tested. A printed photograph of an enrolled person is expected
  to be accepted by the matcher, and the approval click is the only thing standing between that and an
  attendance record.
