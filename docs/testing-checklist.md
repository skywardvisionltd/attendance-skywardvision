# Testing checklist

Every suite the project has, what it actually proves, and the last real result measured against the
linked Neon branch. Results are copied from the logs in `.qa/`, not asserted from the code — if a
suite has not been re-run since a change, the date in this file is the honest answer to "is it green
for that change?".

**Previous full pass: 9 November 2026, later the same day**, with the server-side ONNX runtime in it,
against a production build served on `:3111` (`npx next start -p 3111`, `Ready in 668ms`): the sixteen
non-browser suites ran in order in one process and all sixteen passed (`.qa/regression-runtime.log`),
and two of those sixteen now load both models and run real inference inside the chain. The four browser
suites were then re-run against that same build, one at a time: `_qa_viewports` 140 measurements with
**no browser notices at all**, `_qa_accessibility` 22 screens × 2 widths with 0 findings,
`_qa_click_through` 17 checks and `_qa_owner_pass` 48 checks, both green
(`.qa/runtime_viewports.log`, `.qa/runtime_a11y.log`, `.qa/runtime_click.log`, `.qa/runtime_owner2.log`).
`_qa_security_probes` re-ran on the same build — 198 assertions, 1 skip, 0 problems
(`.qa/runtime_probes.log`). Nothing was published to any public origin.

**10 November 2026, the enrollment camera.** `_qa_face_camera` — the fifth browser suite, and the first
that drives a camera — was added the same morning it found its bug, and 31 checks passed against a
production build served on `:3119` (`npx next start -p 3119`, `Ready in 840ms`, engine `ready` after one
`checking` reply): `.qa/camera_pass.log`. Nothing else was re-run that morning, so at the time the
paragraph above was still the last full pass of everything else — the chain below has since overtaken
it. Two things that paragraph already warns about were paid
for again: the first green-looking run of the new suite was against `npm run dev` on `:3111`, which served
a step caption written days earlier, so a rewritten string proved the bundle was stale; and the second
run answered that stale shell with `This screen could not load` in the page. The suite now retries a page
that reports it could not build, and the only trustworthy answer for a browser suite is a server started
after the build being judged.

**Last full pass: 10 November 2026, the Employees Monthly Record.** The full non-browser chain ran twice against a
production build served on `:3141` (`npx next start -p 3141`, `Ready in 748ms`). The first pass was
**17 of 18**, and the failure was the harness rather than the portal: `_test_monthly_record_http` read
only `PROBE_BASE_URL`, so inside the chain it fell back to `:3111` — a server started from an earlier
build, which has no such route — and every request answered 404, including the workbook checks that
then crashed on unpacking an error page. It now reads `PROBE_BASE_URL ?? APP_URL ?? :3111` like the
other HTTP suites, and refuses to parse a body that is not a zip. The re-run was **18 suites, 18
passed** (`.qa/regression_monthly2.log`; the first pass is kept as `.qa/regression_monthly.log`), with
`_test_monthly_record` 14 s and `_test_monthly_record_http` 15 s. The app was then built once more
and every browser suite for this work re-run, one at a time, against a server started from that build
(`npx next start -p 3161`), which is the only answer a browser suite can be trusted from:
`_qa_viewports` **148 screen/width measurements, 0 failing, no browser notices at all**
(`.qa/monthly_viewports6.log` — the first pass on this screen failed all eight widths, see §4),
`_qa_monthly_print` **passed** with both views at one page each, `_test_monthly_record` and
`_test_monthly_record_http` both green again on that same build, and
`_qa_accessibility` re-run to 23 screens × 2 widths with `findings=0` on all 46 rows.
`npm run typecheck` and `npm run lint` produce no output. Nothing was published to any public origin, and
the three 2020 fixture days each suite wrote were deleted by its own teardown.

**Previous full pass: 9 November 2026**, with the face module and the `removeFaceRegistration()` move into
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
believing a browser failure. The same trap is still set: stopping the background task that launched a
`next start` kills the wrapper and not the server, so `:3111` and `:3115` were both still answering
after their tasks were reported stopped. Before trusting a port, list the `node.exe` processes whose
command line names it — `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` — and stop those
PIDs, then confirm the port answers nothing.)

**The same trap, seen by a person instead of a harness (10 Nov).** Six `next start` processes were live
when the owner opened the portal and reported that the public pages had lost their styling: the directory
and the sign-in screen arrived as bare HTML — serif headings, native inputs, default blue underlined
links. Nothing was wrong with the design system. The port they were browsing, `:3111`, had been booted at
23:16 on 9 Nov and every `npm run build` since had rewritten `.next` underneath it, so it answered
**404 / `Not Found` / 9 bytes** for both stylesheets — `/_next/static/chunks/321glph8rvih4.css` and
`3n54314147ykn.css` — while serving every JS chunk, the favicon and the HTML itself 200. A page with its
scripts and none of its CSS is exactly what those screenshots show. The five other live ports, each
booted after a later build, answered 200 / `text/css` / 58192 bytes for the identical URL. Stopping all
six and starting one fresh on `:3111` from the current build (`Ready in 867ms`) returned it: 97 rules
parsed from the one stylesheet, `Inter` resolved on `body` and `h1`, `--color-cyan` computing to
`#0196c8`, the sign-in button at `rgb(1, 109, 144)` with white text and an 8px radius, and the new
`/dashboard/reports/employees-monthly-record` answering 200 with both chunks attached. **Read this
before believing that a styling regression exists: fetch the stylesheet URL the page itself names, on the
port being looked at, and check the status code — the markup is not the evidence.**

What the removal changed in the harness: `scripts/_qa_phase5_audit.mts` and `scripts/_peek_audit.mts`
are deleted, `scripts/_qa_db_integrity.mts` asks 17 questions rather than 19, and
`scripts/_qa_regression.mts` ran thirteen non-browser suites rather than fourteen. The face module
took it back to fourteen with `_test_face_flow`, and to sixteen with `_test_face_pipeline` and
`_test_face_http` once the weights arrived and the models began running on the server. The monthly
record adds two — `_test_monthly_record` for the calendar, the matrix and the workbook, and
`_test_monthly_record_http` for the streamed page and the download — and `_qa_monthly_print` is the
sixth browser suite.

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
| All 18 non-browser suites in order | `APP_URL=http://localhost:3210 node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| One suite | `APP_URL=http://localhost:3210 NODE_OPTIONS="--conditions=react-server" node ./node_modules/tsx/dist/cli.mjs scripts/<name>.mts` |
| A subset | `QA_SUITES=_test_qr,_qa_db_integrity APP_URL=http://localhost:3210 node ./node_modules/tsx/dist/cli.mjs scripts/_qa_regression.mts` |
| The six browser suites | the same command, one at a time — they each open a Chrome debug port |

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
| `_test_monthly_record` | the register's calendar and matrix: 31/28/29/30-day months, Feb 2100 not a leap year, the weekday read from the date, an impossible period falling back — then the data path against **three isolated 2020 fixture days** written through `markCheckIn`/`markCheckOut`/`correctSession` and deleted in the teardown: `already_open` adds no second punch, a correction surfaces both superseded times and the cell shows the corrected pair, an open day keeps its IN with an empty OUT and a status that is not Absent, a past-midnight stamp prints in the column its row was filed in, all 377 fixture cells cross-walked to their rows, and a 34-employee matrix written to a workbook that really has row 40 | PASS 10 Nov — `MONTHLY RECORD CHECKS PASSED` |
| `_test_monthly_record_http` | the same report over HTTP against a built server: the Reports button labelled exactly `Employees Monthly Record`, an anonymous request that streams no date column and no roster name, December 2026 / February 2027 / February 2028 / April 2026 / January 2030 each rendering their own column count and only their own dates, `?year=nonsense&month=13` falling back to the month in progress, the download refused anonymously, a missing or unsupported format answered 400, and the delivered `.xlsx` holding `IN` then `OUT`, December's thirty-first column and the company name in the footer | PASS 10 Nov — `MONTHLY RECORD HTTP CHECKS PASSED` |
| `_test_exports` | CSV/XLSX/PDF builders over a real dataset, and that a filter cannot widen an export past what the screen showed | PASS 9 Nov, 9 s — on a branch with no attendance it writes one probe session, deletes it again, and says so if it cannot |
| `_test_account` | admin credential rules on throwaway fixtures: scrypt hashing, session-version bump signing everyone else out, no dummy admin | PASS 9 Nov, 14 s |
| `_test_departments_settings` | department CRUD constraints and the singleton company settings row, both through the same statements the actions run | PASS 9 Nov, 20 s |
| `_test_deletions` | the destructive paths on probe rows the suite creates: an employee delete emptying all seven tables including the live share-link row, a department delete that leaves its people unassigned, a reports-window delete that stops at its boundary, and a failing second statement rolling the first back | PASS 9 Nov, 32 s — 19 checks |
| `_test_face_flow` | everything in the face module that does not need a camera: AES-256-GCM template sealing (round trip, single-byte tamper, wrong-key refusal), the shape rules a submitted template must survive including NaN and Infinity, the matcher's threshold and ambiguity decisions, match-ticket forgery and expiry, the enrollment lifecycle on the live branch (`pending` written with consent and no template, a refused attempt left as `failed`, restart not forking the identity, gallery inclusion by embedding width, disable and re-enable), a `source = 'face'` attendance day that the unique index stops from duplicating, and a registration delete that leaves the person and their history alone. It prints, on purpose, what it did not prove: no model ran, so no accuracy claim is made anywhere in its output | PASS 9 Nov, 23 s — 72 checks, 0 failures |
| `_test_face_pipeline` | the models themselves, in process: both ONNX sessions load, their tensor names, shapes and dynamic output lengths are read off the files rather than assumed, and synthetic portraits go through decode → YuNet detection → landmark alignment → 112×112 warp → SFace embedding → cosine comparison. It prints the measured similarities (same person 0.83–0.92, two different people 0.42), refuses the negatives a detector has to earn — a flat frame, a two-person frame, bytes that are not an image — and writes the aligned crops to `.qa/face-fixtures/` so the geometry can be looked at instead of trusted. On rendered portraits, so it measures the chain, not the office | PASS 9 Nov, 6 s — 36/36 checks |
| `_test_face_http` | the four `/api/face` routes over HTTP against a running production build, which is the only place their boundary guarantees exist: anonymous and forged-cookie callers refused on all four with nothing registered behind them, status reaching `ready` through a real smoke test with no path or package name in the payload, enrollment deriving its template from the pixels it was sent and refusing 1/0/13-frame and two-person uploads, a match whose ticket opens to the right person while `attendance_sessions` for that employee stays at zero rows, a second person not matched, and a burst the per-session frame ceiling refuses | PASS 9 Nov, 58 s — 55 checks. Its own closing note says what it did not prove: the approval click, a real camera, and anything about a deployment. Re-run 9 Nov after the tracing entry for the Linux ONNX binding, against a server restarted from that build — 55 checks, 0 failures, status `ready` with a 128-d embedding (`.qa/binding_http.log`). **The ceiling check was then rebuilt, because it was measuring the machine.** Inside the full regression it reported `still no_face after 400 requests` while passing on its own: its burst was made of blank JPEGs, every one of which ran both models, and with twelve other suites sharing the box the run took 327 s instead of 58 s, so the traffic never reached 120 frames in a minute and refusing them would have been the bug. The burst now sends bytes that are not decodable, which is a fair test of the counter since `rateLimited()` is consulted before `decodeFrame()`; it answers 106 and then throttles inside 5.6 s (`.qa/binding_http2.log`) |
| `_qa_db_integrity` | 17 read-only questions against the live data — duration arithmetic, orphan rows, duplicate links, unique hashes. It asked 19 while `audit_entries` existed; the two audit aggregates left with the table. It asks **nothing** about `employee_face_profiles` or `face_recognition_logs`: those invariants are covered by `_test_face_flow`'s own leftover checks, not here | PASS 9 Nov, 10 s, 17/17 zero problems |

## 3. Screens and documents (HTML the server streamed)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_public_pages` | visibility matrix, the allowlist DTO, gates on both entrances, revocation, `noindex`, the summary periods, the readable `/employee/<slug>` address showing the same password dialog as the private link and landing back on itself, and that an employee code, email or phone cannot reach a public page without approval | PASS 9 Nov, 74 s. It clears a stored directory password at the start, because that gate would otherwise hide every listing it is about to read, and hands the stored hash back at teardown |
| `_qa_public_downloads` | the four unauthenticated download routes beside a public profile: that the served PNG is byte-for-byte what the encoder builds from the credential row (with a control that a different payload would not have matched), that the SVG holds modules and not the token in text, that the card is a real CR80 PDF, that both entrances serve the same bytes, that nothing is cacheable, that the page offers the section while leaking neither payload nor token, that revoking redirects all four with zero bytes and pulls the buttons off the page, that a reissue serves a secret the scanner refuses the old copy of, and that an unpublished or mistyped address answers nothing | PASS 17 Nov, 39 s in the chain — 36 checks. It runs on a probe employee it inserts and deletes (never on a real person's live credential, which rotating would invalidate), and `_qa_db_integrity` afterwards counted 0 probe rows left in slugs, profiles, credentials or share links |
| `_qa_admin_screens` | the admin side: roster, profile editor, directory controls, the addresses only ever rendered into the admin's own page, and a teardown that hands the borrowed profile and directory back | PASS 9 Nov, 53 s |
| `_qa_phase4_docs` | the four printed artefacts, unpacked from the PDF bytes: text, geometry, and that no internal identifier is printed | PASS 9 Nov, 40 s in the chain, and green again when run on its own (`.qa/face_docs_solo.log`). One earlier chain run reported 3 failures: the *public* profile document did not answer a PDF, so its label and employee-code checks went with it, while every internal and visitor-artefact check in the same run passed. The cause was not established — the run captured no status or body for those three, and the same build was green before and after — the leading suspect is gate state left by the browser suites that had just typed passwords onto that profile. Treat it as the documented cross-suite gate interference unless it recurs with evidence attached |

## 4. Browser suites (headless Chrome over CDP)

| Suite | Proves | Last result |
| --- | --- | --- |
| `_qa_viewports` | every screen at 360/375/390/430/768/1024/1280/1440 measured from clipped boxes, plus screenshots in `.qa/render` | PASS 9 Nov, again later the same day against the server-side inference build — 140 screen/width measurements, 0 failing, and **no browser notices at all** (`.qa/runtime_viewports.log`). The two 404s per face-scanner width that the previous pass tolerated and explained are gone, which is the architecture change showing up where it should: the weights are read by the server, so no page asks for them any more. The three face screens are still in the list, which is why the count is 140 rather than 116. The reports screen now measures a day that is already on the branch instead of inserting one and deleting it — the unique index on `(employee_id, work_date)` used to make an interrupted run's leftover fatal for the next one. **10 Nov: the register joined the sweep, taking it to 148 measurements, and it failed all eight widths on the first pass.** `documentElement.scrollWidth` was 2575 on a 1440px window: the page itself scrolled sideways into blank space. The `overflow: auto` box was not the failure — `overflow-x: hidden`, `overflow: clip` and a fixed width on it changed nothing — the sticky day headers were, because a `position: sticky` cell with no positioned ancestor contributes its overflow to the viewport rather than to its scroll box. `relative` on that box fixed it, and the register now measures `doc == viewport, overflow=none` at every width. The same run then reported 75 failures that were not layout: the harness's own admin seal lives 20 minutes and a 148-measurement sweep outlasts it, so every screen after the expiry was the login page. The seal now lives an hour, and the sweep re-run against a server started from the rebuilt bundle (`:3161`) came back **148 measurements, 0 failing, browser notices: none** (`.qa/monthly_viewports6.log`) |
| `_qa_accessibility` | WCAG 2.2 AA measured in the rendered page: names, contrast against composited backgrounds, focus order and rings, target sizes, heading structure | PASS 9 Nov, again later the same day against the server-side inference build — 22 screens × 2 widths, 0 findings (`.qa/runtime_a11y.log`). The three face screens are still among the 22. The worst text contrast on any of them is 4.63:1, on the registration flow's step caption, above the floor the suite enforces; the scanner itself measures 5.08:1 with its engine notice, status panels and tabs rendered — which is the same page the engine now answers from the server rather than from a browser seam. **PASS 10 Nov against the monthly-record build — 23 screens × 2 widths, 46 rows, `findings=0` on every one of them** (`.qa/monthly_a11y.log`). The register is the new screen: 888 text nodes measured at 390px and 906 at 1280px, 14 keyboard stops, worst contrast 5.06:1 on the day header's 9px weekday caption — the cyan band and its white text are in that measurement, not assumed |
| `_qa_click_through` | the profile panel driven by real DOM events: typed text, ticked boxes, confirm sheet, publish/revoke badge — each write checked in the page and in the server's own read. It checked the audit trail as well until that table was dropped | PASS 9 Nov, again later the same day against the server-side inference build — 17 checks, 0 failures (`.qa/runtime_click.log`). The same flow it covered before — attendance tick, publish, revoke, the old address refused — driven against the build whose `/api/face/*` routes now answer from a loaded engine, and it still ends with the profile published again at a new address, which the suite reports rather than hides. Two attempts in the earlier pass died in the script's own setup or mid-navigation with `UND_ERR_CONNECT_TIMEOUT` reaching Neon (`.qa/face_click_timeout.log`); that was the branch being unreachable from the harness process, not a failure of the portal |
| `_qa_owner_pass` | the destructive controls driven in a real browser and then cancelled: every delete dialog read for what it promises and its password (and typed-name) gate, the settings reset card, the reports charts opened by hover and by Tab, the profile gate typed through, and the 404 — with the row counts of the reports window re-read afterwards to prove nothing went | PASS 9 Nov, again later the same day against the server-side inference build — 48 checks, 0 failures (`.qa/runtime_owner2.log`). It covers no face control, and cannot yet: the disable and delete dialogs only exist on a `registered` row, and nothing has been enrolled from a real camera. The password gate in front of the face delete is therefore untested in a browser. The first attempt at this pass wrote a log that could not be believed — the same `.qa/runtime_owner.log` was open in two processes at once, so its `ok` lines and its failure list disagreed, and one run died on an unsettled top-level await mid-navigation. Re-run alone into its own file, it is green. That is the harness rule about one browser suite at a time, cost by an interleaved log rather than by a shared Chrome port |
| `_qa_face_camera` | the enrollment wizard walked in a browser with a camera attached to it: the step-2 preview really paints, the main-frame control posts a real frame to `/api/face/detect` and is answered by the ONNX detector, step 3's burst fills all six samples, **the same `<video>` element is on screen at step 3 as was tagged at step 2**, nothing on any step says the camera has not produced a frame, the review names the first sample the main frame, the consent step is reachable without ticking anything, the camera is closed before it, and no `/api/face/enroll` is ever posted — with the employee's registration count read before and after | PASS 10 Nov, 31 checks, 0 failures, against `:3119` (`npx next start -p 3119`, engine `ready`): `.qa/camera_pass.log`. Chrome is handed a y4m rendered from the three synthetic portraits of one person, so the detector sees a face — `getUserMedia` is real, the pixels are not from a webcam. The run registers nothing: it stops at consent, never ticks the box, and counts the row it did not write |
| `_qa_monthly_print` | the register as it lands on paper, in Chrome under emulated print media at A4 landscape (1122×794): every date of the month on the sheet rather than only the scrolled window, the table inside the page width, the scroll box released, the sticky header un-pinned, the app chrome and every filter and button hidden, the register's own title band kept, and only recorded times printed. It writes three fixture days through `markCheckIn`/`markCheckOut`, prints the IN and the OUT view, and deletes them again in the teardown | PASS 10 Nov — both views 29 columns, table 1096px of the 1122px page, `overflow: visible`, `max-height: none`, header `static`, chrome and controls hidden, 3 IN and 2 OUT times, and **1 page each** as PDF (`.qa/render/monthly-record-{in,out}.pdf`, screenshots `.qa/render/monthly-record-{in,out}-print.png`). The first pass printed 2 pages and left Tailwind's 12px figures crowding their cells; the print stylesheet re-measures them to 7.5px, and the row padding is what brought it back to one sheet |

The first run of this suite is the reason it exists. The wizard rendered its preview only inside the
step-2 branch, so pressing Continue unmounted the element `grabFrame()` reads its pixels from: the
stream stayed open, the recording light stayed on, and every capture from step 3 onward answered "The
camera has not produced a frame yet". No other harness could see it — the routes were green, the
pipeline was green, the pages rendered — because the defect was the lifetime of one DOM node across two
client-side steps.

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
| production build `:3212`, face build | PASS 9 Nov — 198 assertions, 1 skip, 0 problems (`.qa/probes-face.log`). `ADMIN_READS` grew to include the three face **pages**, so "anonymous cannot read" and "a forged cookie cannot read" are now measured on each of them: six more assertions, all green, and no DB-derived string in any anonymous body |
| production build `:3111`, server-side inference build | PASS 9 Nov, later the same day — 198 assertions, 1 skip, 0 problems (`.qa/runtime_probes.log`): the same set asked of the build whose `/api/face/*` routes now load both models in the Node process. What it does **not** cover is those four routes themselves — the probes ask pages, not POST boundaries, and the anonymous and forged-cookie refusals on `scan`, `enroll`, `detect` and `status` are measured by `scripts/_test_face_http.mts` instead |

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
| `public-downloads.ts` or the QR/card routes beside a profile | `_qa_public_downloads` (needs a server of the current build), then `_test_qr` for the credential lifecycle it reads |
| an admin screen's markup | `_qa_admin_screens`, then `_qa_viewports` and `_qa_accessibility` for that screen |
| `globals.css` tokens or a button variant | `_qa_accessibility` — contrast is measured, not assumed |
| `middleware.ts` / headers / session code | `_qa_security_probes` |
| anything that writes a row | the matching `_test_*` suite + `_qa_db_integrity`. There is no audit suite to run any more, and nothing checks that a write left a trace behind |
| `src/server/deletion.ts`, `confirm-password.ts` or a delete dialog | `_test_deletions`, then `_qa_owner_pass` for the dialog itself — noting that `_qa_owner_pass` opens no face dialog, so `removeFaceRegistration()`'s password gate is checked at the data level only |
| a chart, the 404 or the public gate markup | `_qa_owner_pass` |
| the face module's data path: `faces.ts`, `face-templates.ts`, `face-match.ts`, `face-secret.ts`, `face-ticket.ts`, `queries/faces.ts` | `_test_face_flow` — it is the only suite that reads those tables, and `_qa_db_integrity` asks nothing about them |
| a face screen's markup | `_qa_viewports` and `_qa_accessibility`, both of which now include the three face routes |
| the inference path: `face-runtime.ts`, `face-pipeline.ts`, `face-frame.ts`, `face-capture.ts`, `src/app/api/face/**` | `_test_face_pipeline` (the models themselves, in process) and `_test_face_http` (the same code behind the routes, over HTTP, against a running build). Neither opens a camera: `getUserMedia`, the preview and the approval click belong to the browser suites, and none of them enrolls |
| the capture path: `use-face-camera.ts`, `face-enrollment.tsx`, `face-scanner.tsx` | `_qa_face_camera` — the only suite that attaches a camera at all. A preview element that a step stops rendering is invisible to every other harness, and it is the failure this suite was written on |
| the monthly record: `monthly-attendance-record.ts`, `reports/monthly-record.ts`, `monthly-record-workbook.ts`, `employees-monthly-record/**` | `_test_monthly_record` (calendar, matrix, workbook), `_test_monthly_record_http` (the streamed page and the download, against a running build) and `_qa_monthly_print` (what actually lands on paper). The print stylesheet is invisible to every non-browser suite — a page that measures 29 columns on screen can still print 2 pages, so only the Chrome run answers that |
| a migration | read the SQL, `npm run db:backup`, then `_qa_db_integrity` against the branch |

## 8. What no suite covers, stated plainly

- **A harness row the owner has not agreed to.** One earlier `_qa_viewports` run was interrupted after
  it inserted its probe attendance and before it deleted it, so the live branch still carries a
  complete manual day for `SV-012` on 2026-11-09 (09:00→17:00 UTC, 28 800 s, row
  `b37b39d2-03a0-4fc1-b3c9-5d173fd0802c`). It is not the portal's data and it is not the owner's. The
  suite no longer inserts at all — it measures a day already present and leaves it — so removing this
  one row is a decision for the owner, made in the app or knowingly in SQL, not something a harness
  should tidy away.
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
- **A real camera.** `_qa_face_camera` does make `getUserMedia` answer, but the device it answers from
  is Chromium's fake video file, not a lens: no window, no room light, no real person moving. So the
  frame path is proven end to end while the things a lens actually does to a face — backlight, motion
  blur, an autofocus that hunts, a 4:3 sensor cropped by a 16:9 constraint — remain unmeasured, and
  `BarcodeDetector` on the QR card still needs a phone and a printed card to prove itself.
- **A restore drill.** `npm run db:backup` has produced a file and the counts it printed match the
  branch; restoring that file into a fresh branch has not been performed.
- **A printed card.** The PDF's bytes, text and geometry are asserted; the card has not been printed.
- **A screen reader.** The accessibility suite runs the machine-checkable rules of WCAG 2.2 AA. It is
  not a substitute for NVDA or VoiceOver over the admin flows.
- **Load.** The timings in `deployment.md` §7 measure single requests. Nothing here is a concurrency
  test, and no queueing, connection-pool exhaustion or scale-to-zero cold-start number is claimed.
- **Recognition quality on real faces.** Both models load, run and are measured against each other, so
  detection, alignment and embedding are no longer a missing capability — but every frame that proved
  it was a rendered portrait, no employee is enrolled, and the 0.45 / 0.06 figures have never been
  swept against this company's cameras, lighting or faces. The accuracy, false-accept and false-reject
  numbers an office needs are still absent, and so is the packet capture that would show what a frame
  does on the way to the server.
- **A face dialog.** `_qa_owner_pass` opens no face control, and no browser suite writes a face row:
  `_qa_face_camera` now walks the wizard through to the consent step with a camera attached and six
  real `POST /api/face/detect` round-trips behind it, then stops short of the enroll button on purpose,
  so the disable and delete confirmations still render only on a `registered` row that no page has ever
  produced. So `removeFaceRegistration()`'s password gate has never been clicked, only called — by
  `_test_face_flow`, one layer below the action that checks the password. The scanner's own dialog is
  closer than it was — `_test_face_http` now produces a real match and a real ticket — but the click
  that turns it into attendance is still opened only by the server function in `_test_face_flow`.
- **Liveness.** None exists, so none is tested. A printed photograph of an enrolled person is expected
  to be accepted by the matcher, and the approval click is the only thing standing between that and an
  attendance record.
