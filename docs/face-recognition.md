# Face recognition module

**Status: built, wired, and running real inference on this machine.** Both models are in place at
`public/models/`, `onnxruntime-node` loads them in the portal's own server process, and detection,
alignment, embedding and matching all execute against those weights — verified by the HTTP and
pipeline suites below, and the capture path itself by a browser suite that drives a fake lens through
the wizard (§6.1). What is still missing is measurement: no camera in this office has been used,
no employee has been enrolled, and the thresholds have never been calibrated (§4). Treat the module as
functional and unmeasured, which is a different thing from broken.

Related: [`architecture.md`](architecture.md) · [`security-guidelines.md`](security-guidelines.md) ·
[`database-schema.md`](database-schema.md) · [`deployment.md`](deployment.md)

---

## 1. How it is put together

| Piece | Where | What it is responsible for |
| --- | --- | --- |
| Camera + frame sampling | `src/components/face/use-face-camera.ts` | Opens the lens, mirrors the preview, downscales a frame to the configured maximum and encodes it as JPEG. It does not detect, embed or compare anything. |
| Scanner loop | `src/components/face/face-scanner.tsx` | Sends one frame at a time to `/api/face/scan` on the configured interval, shows what came back, and holds the approval dialog. |
| Frame routes | `src/app/api/face/{scan,enroll,detect,status}/route.ts` | The four POST/GET boundaries. Each one calls `getAdmin()` and answers 401 before touching a model; each drains the upload first, so a refused request does not reset the socket of the tab that sent it. |
| Inference service | `src/server/face-runtime.ts` | Loads both ONNX sessions once, behind a single-flight promise, and reports readiness as an actual inference smoke test rather than as "the file was found". |
| Detection + alignment + embedding | `src/server/face-pipeline.ts`, `src/server/face-frame.ts` | YuNet detection at 640×640 in BGR, landmark-aligned 112×112 crops, SFace embedding in RGB. JPEG decode, colour order and resizing live in `face-frame.ts`. |
| One recognition attempt | `src/server/face-capture.ts` | The order it happens in: the settings switch, then the per-session frame limit, then decode, both models, the gallery read and the decision. Returns a `RecognitionState`, logs the attempt, and writes no attendance. |
| Template store | `src/lib/face-secret.ts`, `src/server/face-templates.ts` | AES-256-GCM sealing of the embeddings at rest, and the shape rules a template must survive before it is written. |
| Matcher | `src/server/face-match.ts` | Cosine similarity, threshold, ambiguity margin. No database, no crypto — the thresholds can be argued about on their own. |
| Match ticket | `src/lib/face-ticket.ts` | HKDF-derived HMAC, 90-second window. Carries the server's conclusion through the browser without the browser getting to decide what it means. |
| Enrollment + gallery | `src/server/faces.ts`, `src/server/face-templates.ts` | One registration per employee, `pending → registered`, disable without destroying. The delete is `removeFaceRegistration()` in `src/server/deletion.ts`, with every other act of destruction, and the password is checked before it runs. |
| Attendance | `src/server/actions/faces.ts` → `src/server/attendance.ts` | The existing `markCheckIn` / `markCheckOut`, with `source = 'face'`. There is no second attendance table and no face-specific write path. |

Two rules hold the design apart from a demo:

- **Recognition and approval are separate calls.** A match returns a sealed ticket and shows a
  dialog. Attendance is written only when the administrator presses the button, and that call
  re-opens the ticket under the server's own key and re-checks that the registration is still live.
  A frame that matches nobody writes nothing; a frame that matches somebody writes nothing either,
  until a person agrees.
- **Nothing biometric crosses to the client.** An embedding is produced on the server, compared on
  the server, and discarded. The browser receives a name, a photo URL that was already on the roster,
  a similarity figure and an opaque ticket. `/api/employees/search` returns roster fields only.

A third rule is not a design principle; it is the shape of a bug that already happened.

- **The element `grabFrame()` reads is alive for as long as the stream is.** The preview `<video>` is
  the only source of pixels, and the `MediaStream` does not care which element is showing it: unmount
  the element and the light stays on, the picture stays gone, and every capture asks a detached node
  for a frame it will never have. So the wizard renders the preview once for the steps that need it
  rather than inside each step's branch, `useFaceCamera` exposes a callback ref that hands a running
  stream to a freshly mounted element, and `grabFrame()` waits for the element to actually paint
  (`readyState ≥ 2` and a non-zero `videoWidth`) instead of assuming that a started stream has frames
  yet. The 10 November failure — camera on, step 3 reporting "The camera has not produced a frame yet"
  — was the first half of this rule being broken; `_qa_face_camera` is what keeps it broken-proof.

## 2. Where the inference runs, and why that matters

Frames are processed in the portal's own server process: the browser captures, encodes and POSTs a
JPEG, and `onnxruntime-node` runs both models behind it. There is no Python process, no hosted
recognition service, and no second vision service to keep alive — the ONNX sessions live inside the
same Node.js process that serves the routes. There is also no browser inference: no WASM runtime, no
model download into the tab, and no gallery copy on the device.

That choice trades one set of problems for another, and both sets are worth stating.

- **What it bought.** The compute no longer depends on the phone held up to the scanner, the model is
  loaded once for the whole company instead of once per device, and the gallery never has to be
  shipped anywhere. The same code path serves a laptop and a phone; what still varies between them is
  the lens, the lighting and the distance.
- **What it costs.** Every scan puts a camera frame on the wire to the server. That is the opposite of
  the earlier browser-only plan, so the honest description of the data flow is: a JPEG leaves the
  scanner device, is decoded and embedded in the server process, and is then dropped — it is never
  written to the database, never stored as a file, and never logged. Frames must therefore travel only
  over the same authenticated, HTTPS origin the rest of the portal uses, and the four routes refuse an
  anonymous caller before decoding anything.
- **The gallery comparison still needs every template.** One attempt is one read of the whole gallery,
  now on the server side of the request. That read is admin-only and rate-limited
  (`RECOGNITIONS_PER_MINUTE` in `src/server/face-capture.ts`), and the limit is per server instance, so
  it is a brake on a runaway scanner tab rather than a firewall.
- **Inference now happens on the machine that answers HTTP.** Sessions are loaded once and reused; a
  cold process pays the load cost on its first frame. The frame-size and enrollment-frame caps exist to
  bound that, and scaling face traffic means scaling the process, not the clients.

## 3. What the module runs on

| Input | Exact path / package | Status |
| --- | --- | --- |
| Face **detection** model, exported to ONNX | `public/models/face_detection.onnx` | Supplied by the owner from their own authorised local InsightFace checkout; present on this machine. |
| Face **recognition / embedding** model, exported to ONNX | `public/models/face_embedding.onnx` | As above. |
| ONNX inference runtime | `onnxruntime-node` (server-only) | Installed, with `serverExternalPackages` set so Next does not bundle the native binary. |

The file names above are what `src/lib/face-models.ts` lists. Renaming a file means editing that list.
`public/models/*.onnx` is git-ignored, so nothing in this working tree adds weights to a future
commit; they still have to be placed on each deployment by the owner (§7). Where a deployment's source
comes from the GitHub remote rather than this tree, read §7 first: the owner has committed both files
there, which changes what a build pulled from that repository receives.

### Model supply policy — this is the authoritative version

- **There is no automated download step, anywhere in this repository.** No script, no build hook, no
  postinstall and no runtime `fetch` obtains a model. The server opens the two files at the paths
  above when it needs them and reports what it found — or did not find — as it is.
- **No mirror, no copy, and no third-party repository of weights is linked from this project** — not
  from this file, not from code comments, not from the UI. The scanner's notice names our own two
  target paths and nothing else, on purpose: the moment a portal offers a place to download
  "a" face model, the provenance question is closed by whoever happened to be in a hurry.
- **The files must be exported by the owner from the local InsightFace checkout they authorised**, so
  that the weights in production are the weights that were reviewed, under the licence that was
  accepted. Nothing in this repository may substitute a different architecture, a smaller model of
  the same name, or a re-hosted file.
- **The inference dependency is `onnxruntime-node`, and it is the only one.** The owner authorised it
  on 2026-11-09, along with the server-side architecture. Do not add a browser runtime back alongside
  it: two inference paths means two sets of preprocessing that can disagree, and the client is no
  longer the place where a match is decided.
- **The two models do not share an input format and are not treated as if they did.** YuNet takes a
  640×640 NCHW tensor of raw BGR pixels in 0–255; SFace takes 112×112 NCHW raw RGB in 0–255 with its
  mean and standard deviation already folded into the export. The tensor names, shapes and output
  layouts were read out of the actual files rather than assumed, and `src/server/face-pipeline.ts`
  validates the dynamic output dimensions on every run instead of trusting one fixed shape.

### Provenance record

The weights came from the owner's own InsightFace export. The rows below are the owner's to complete;
what the code measured on this machine is filled in, what it cannot know is not guessed.

| Field | Detection model | Recognition model |
| --- | --- | --- |
| Checkpoint / architecture | YuNet face detector, `2023mar` (`face_detection.onnx`) | SFace, int8-quantised, `2021dec` (`face_embedding.onnx`) |
| Exported from (commit or checkout) | _owner to record_ | _owner to record_ |
| Export date | _owner to record_ | _owner to record_ |
| Licence | _owner to record_ | _owner to record_ |
| Permission terms reviewed | _owner to record_ | _owner to record_ |
| Input size / mean / standard deviation used at export | 640×640, BGR, 0–255 (measured from the file) | 112×112, RGB, 0–255, normalisation baked in (measured from the file) |
| Embedding dimension (must match `embedding_dim` in the DB) | n/a | 128 (measured from the output tensor) |

The `model_id` and `model_version` columns on `employee_face_profiles` exist so that this table is
not the only record: a registration carries the name of whatever produced it, and
`loadMatchableTemplates(dim)` refuses to compare templates of a different width, so changing model
shows up as "nobody matches" instead of as wrong matches.

## 4. What is not claimed

These are limitations, not TODOs. Each one is also stated in the product, next to the control it
qualifies.

- **No liveness detection.** The portal cannot tell a person standing at the scanner from a
  photograph or a phone screen held up to it. Nothing here is presented as anti-spoofing, and the
  brief's instruction not to invent a fake liveness check is honoured by not shipping a substitute:
  there is no blink prompt, no head-pose "challenge", and no randomised timeout dressed up as one.
  The explicit approval step is the mitigation, and it is a human mitigation.
- **The thresholds are uncalibrated.** The default `0.45` match threshold and `0.06` ambiguity
  margin are ordinary starting points for an ArcFace-style cosine score. They have never been
  measured against this company's cameras, lighting, distances or faces. Until someone runs the
  matrix in §6 on real hardware, no accuracy, false-accept or false-reject figure in this repository
  is real, and none is quoted.
- **The scanner never guesses.** Two employees within the ambiguity margin produce `ambiguous` and no
  dialog naming either of them. That is a deliberate loss of convenience.
- **A scan is an upload.** Every frame the scanner sends is POSTed to the server process, decoded,
  embedded, and then dropped. It is not written to the database, saved as a file, or logged — but for
  the length of one request it exists outside the device it came from. What protects that path is the
  same admin session and the same HTTPS origin that protect the rest of the portal, and nothing more.
- **A registration is only as good as the consent behind it.** The `consent_confirmed_at` column is
  written before any template exists, and enrollment refuses to store a template without it. That is
  the record that the person was told; it is not a signature and not a substitute for a policy.
- **Nothing here is an identity guarantee.** A cosine similarity above a threshold is a reason to
  show an administrator a photograph. The attendance row is their decision.

## 5. Data written

| Table | Written when | Retention |
| --- | --- | --- |
| `employee_face_profiles` | one row per employee, at the start of an attempt | until disabled or deleted; one registration per employee is enforced by a unique index |
| `face_recognition_logs` | every attempt, matched or not | indefinitely; `employee_id` is set null if the person is deleted, so a refusal outlives the roster entry |
| `attendance_sessions.source = 'face'` | only after approval | same as any QR day |

Deleting a registration is the fifth irreversible action in the portal, joins the site-wide reset,
and is covered by `confirmAdminPassword()` before a row is touched. It destroys the template only:
the person, their attendance history and any face-sourced day they already earned stay as they are.

## 6. Test matrix

Three suites, all inside `node scripts/_qa_regression.mts`, all against the live Neon branch — plus
one browser suite, `_qa_face_camera`, that runs a camera (§6.1).

`scripts/_test_face_flow.mts` is the data-level suite. It needs no model and runs no inference, and
covers: sealing round-trip, ciphertext-does-not-contain-plaintext, single-byte tamper, wrong-key
refusal; every shape rule a template must pass, including NaN and Infinity; the matcher in isolation
(below threshold, near miss, clear leader, ambiguity, same-person second sample, empty gallery); the
ticket (round trip, tamper, re-target to another employee, unsigned body, expiry window); enrollment
(unknown and inactive employees refused, `pending` written with consent and no template, a refused
attempt left as `failed` with the reason, restart does not fork the identity, gallery inclusion and
exclusion by dimension, disable and re-enable, listing and summary counts); attendance (`source =
'face'` stored, duplicate check-in refused by the unique index, no orphan event written, close-out
through the shared path, recent-activity read-back); and deletion (template gone, gallery no longer
offers it, person and history untouched).

`scripts/_test_face_pipeline.mts` is the model-level suite. It opens both ONNX sessions for real,
reads their actual tensor metadata rather than the shapes the code hoped for, and then runs synthetic
portraits through the whole chain: JPEG decode, the BGR 640×640 detection tensor, per-head output
validation, score and NMS behaviour, the landmark→112×112 alignment transform, the RGB embedding
tensor, L2 normalisation, and the cosine result between two frames of the same person against two
frames of different people. It also asserts the negative cases the detector has to earn — a flat frame
yields no detections, a two-person frame yields two, and an undecodable buffer is an error rather than
a zero. The aligned crops it produces are written to `.qa/face-fixtures/` so the geometry can be
looked at rather than trusted.

`scripts/_test_face_http.mts` is the route-level suite, and the only one that asks the four
`/api/face/*` endpoints a question the way a tab does. It checks: an anonymous caller and a
forged-cookie caller are refused on every one of them, with no registration left behind; the status
reply reports both weights, reaches `ready` through a real smoke test, carries no filesystem path and
no package name, and is not cacheable; a frame sent while recognition is off is refused before any
matching; enrollment over HTTP derives its template from the pixels it was sent, stamps it with the
model that made it, and refuses one frame, no frames, thirteen frames, a two-person frame, an unknown
employee, missing consent, and bytes that are not an image; a scan of an enrolled person matches and
returns a ticket that opens back to that person **without writing an attendance row**; a different
person does not match; and the per-session frame ceiling refuses a burst — 106 frames answered and
then `throttled`, in 5.6 s, made of frames that are deliberately not decodable because the counter is
consulted before decoding and the check is about the counter.

### 6.1 The camera suite

`scripts/_qa_face_camera.mts` is the one suite that opens a lens. It is a browser suite, so it runs
**one at a time** alongside `_qa_viewports`, `_qa_accessibility`, `_qa_click_through` and
`_qa_owner_pass`, and it needs the same fresh build those need — against `next dev` it will re-measure
a stale bundle and report the old step captions back at you.

It launches headless Chrome with Chromium's fake video device pointed at a three-frame `.y4m` file it
renders itself from `.qa/face-fixtures/`, mints an admin session, opens the registration wizard for a
real employee, and clicks it forward: start the camera, take the **main frame** at step 2, Continue,
capture the remaining **samples** at step 3, review, consent. It marks the preview element at step 2 and
re-reads that same element at step 3 and at review, so a preview that silently swapped places would fail
the run rather than pass it. It asserts the sentence "The camera has not produced a frame yet" never
appears, that six frames reached `/api/face/detect` and came back from the real YuNet session, that no
enrollment was ever POSTed, and that the employee's registration count is the same number before and
after. Last run: 31 checks, 0 failures, 6 detect round-trips, 0 enroll posts (`.qa/camera_pass.log`).

What the fake device cannot do is be a camera. It supplies fixed frames at a fixed size, so the suite
proves the frame path — `getUserMedia` answers, the stream reaches the element the wizard reads, the
pixels get encoded and measured — and says nothing about a lens, a window, or a person who blinks.

### 6.2 What the suites still cannot prove

What none of them can prove is recognition quality on this company's faces. The frames are synthetic
portraits rendered for the harness, not photographs from the scanner device, and no employee has been
enrolled. Three of the five browser suites cover these screens as screens — `_qa_viewports` measures the
scanner, the Faces list and the registration flow at all eight widths, `_qa_accessibility` audits the
same three at two, and `_qa_security_probes` lists all three among its `ADMIN_READS`, searching the
rendered body for anything that could only have come from a query. `_qa_face_camera` goes further and
drives the wizard's own controls, but it stops at the consent step on purpose: the employee it uses has
no registration, and a run that wrote one would leave the branch changed and the next run without a
subject. So none of them reaches a face dialog, and the gap is structural rather than a forgotten step:
the disable and delete confirmations only appear on a `registered` row, and no browser suite enrolls. So
the password gate in front of the face delete, and the wording of its confirmation, are unverified in a
browser, while `_test_face_flow` verifies the deletion it protects at the data level.

The remaining rows of the matrix need hardware:

| Case | Needs |
| --- | --- |
| Detection rejects 0 faces and >1 face on the real camera | camera + lighting at the desk |
| Match across poses, glasses, lighting | enrolled people |
| Impostor pair (siblings, twins) refused or ambiguous | willing employees |
| Printed-photograph presentation **accepted** (expected) | a decision about policy, not a test |
| Frames are not persisted anywhere | a packet capture and a database read against a running scanner |
| Threshold sweep on the real gallery | enrolled people, then §4 stops being true |

## 7. Deployment notes

- Camera access requires a secure context. `localhost` and HTTPS both work; a plain-HTTP LAN
  address will not open the lens, and the scanner says so rather than spinning.
- The two `.onnx` files are **server-side inputs, not static assets**. Nothing fetches them into the
  browser; `src/server/face-runtime.ts` opens them from disk. On this machine that is
  `public/models/`, 0.23 MB for detection and 9.9 MB for the embedding model.
- They are ignored in this working tree and they are committed on the GitHub remote. Both facts
  matter and they pull in opposite directions, so read them together:
  - `public/models/*.onnx` was added to `.gitignore` with this module, on the owner's stated rule that
    the reviewed weights are the ones that run and that biometric weights have no business being
    fetched by a build. No script, hook or runtime download obtains a model; that part is unchanged.
  - The owner then committed the two files themselves, outside this repository's history as I wrote
    it (`aece3a4 "Uploaded Models"`, on `main` of `mbasam313/skyward-attendance-tracker`). That is
    their decision about their own assets, recorded here rather than reversed by me. The anonymous
    GitHub API answers `404` for the repository, which is how a private repository presents to a
    reader without credentials, so the weights are on a private remote — not published to a public
    origin. The licence question for redistributing InsightFace-exported weights at all is still the
    owner's to answer, and §3's provenance table is still blank for the fields that would settle it.
  - The consequence for a deploy is the opposite of the one this section used to state: **a build that
    pulls from that repository does receive both models**, which is why the hosted portal reports the
    files as found. What it did not receive is the runtime's native binding — §7 has the trace
    manifest that shows it. Whoever deploys from anywhere else still has to place the two files at the
    paths above.
- `next.config.ts` carries two settings for this module and nothing else about it changed:
  `serverExternalPackages: ["onnxruntime-node"]`, because the runtime `require`s a platform `.node`
  binding that a bundle cannot carry, and `outputFileTracingIncludes: { "/api/face/*": […] }`, which
  now names two things: the weights **and** `./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**`,
  because a traced deployment cannot discover the binding on its own (the next bullet is the
  measurement of exactly that).
- There is no `export const runtime = "nodejs"` on the face routes. This Next version has Cache
  Components enabled and does not support that route segment export; Node.js is already the default
  runtime for a route handler here, which is what the native module needs. Anyone tempted to add it
  should check `node_modules/next/dist/docs/` first.
- **The hosted `package-missing` had a real cause, and it was found by reading a trace manifest.**
  A deployment reported the inference package missing while listing both model files as present — so
  the weights had arrived and the runtime had not, and that combination was worth chasing rather than
  explaining away as a stale build (an earlier revision of this note blamed a build from before
  `onnxruntime-node` entered `package.json`; that explanation is superseded, since a later build of
  the current commit still reported it). The cause:
  `onnxruntime-node/dist/binding.js` loads its native half as
  ``require(`../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node`)``. A path
  assembled at runtime from `process.platform` is not something a dependency tracer can resolve for a
  platform it is not running on. Measured in the build output, comparing two builds of this project
  that differ only by that one tracing entry:

  | Build | `.next/server/app/api/face/scan/route.js.nft.json` names |
  | --- | --- |
  | without the entry | `onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node` — the build host's own platform, and nothing else |
  | with the entry | that file, plus `bin/napi-v6/linux/x64/onnxruntime_binding.node` and `bin/napi-v6/linux/x64/libonnxruntime.so.1` |

  A Linux function built from the first row has the JavaScript that asks for a binding and no binding
  to find, which is precisely what the portal said. The fix is the second row, in `next.config.ts`,
  scoped to `/api/face/*`. What it costs: 46 MB under `bin/napi-v6/linux/x64` (that
  `libonnxruntime.so.1` is 47,552,704 bytes, the binding 0.5 MB) beside the 10 MB of weights, against
  the 250 MB maximum uncompressed size Vercel states per function. The other three platforms in that
  directory are deliberately not listed.

  Still open, because a manifest cannot answer them:
  - Whether Vercel's builder honours `outputFileTracingIncludes` the way Next's standalone output
    does. It is unconfirmed from here; **the deployment has to be rebuilt from this commit and the
    status read again** before anything in this bullet is called fixed. If it now reports
    `models-missing` instead, the tracing was ignored and `FACE_MODEL_DIR` is the intended answer.
  - `onnxruntime-node` fetches those binaries during its `postinstall` (`node ./script/install`). If the
    install step skips lifecycle scripts, the files never exist to be traced, the symptom is identical,
    and no config change fixes it — that is the one alternative this evidence does not rule out. The
    build log shows whether the download ran; the runtime log line `face.runtime_failed` carries the
    import error the page hides.
  - Cold start loads both sessions per instance, so the first frame after an idle period pays the
    load; the rate limit is per instance, so its ceiling multiplies across instances.
  - Whether the portal has the four sealing secrets on that project — `AUTH_SECRET`,
    `QR_CREDENTIAL_KEY`, `SHARE_TOKEN_KEY` and `FACE_TEMPLATE_KEY` — is separate from the engine card
    and is checked in the Vercel environment, not here.
  The `face.runtime_failed` line in that function's log carries the dependency's own message, which
  the page deliberately hides; it is the fastest way to tell the three causes apart. The options that
  remain honest are a persistent Node host, or an object-storage/attachment step the owner has to
  approve — not a browser fallback, not a hosted recognition API.
- `FACE_TEMPLATE_KEY` is a fourth secret, in `.env.local`, git-ignored like the others. Without it
  the module refuses to seal rather than falling back to a weaker key; `npm run face:key` creates one.
  **Rotating it orphans every stored template** — the registrations survive, stop being openable, and
  leave the gallery; the only fix is to re-enroll those people.
- InsightFace and Python are still not part of this deployment. The weights are consumed as ONNX by
  `onnxruntime-node` inside the portal's own process; nothing in the app shells out to a Python
  service, and no separate vision container exists or is expected.

## 8. Running it on real faces

The module is already on: the switch is true in this branch, the engine loads both models, and the
scanner answers. What has not happened is any measurement against this company.

1. Complete the provenance table in §3 — export commit, date, licence, reviewed permission terms. The
   weights are in place; the record of where they came from is the owner's.
2. Decide, before enrolling anyone, how the two `.onnx` files reach the machine that will answer
   production scans (§7). A deployment without them recognises nobody and says so.
3. Run the hardware rows of §6 on the actual scanner device, starting with employees who consent to be
   tested, and record the threshold that was chosen and why. Until that has been done, §4 stays true.
4. Enroll through **Face Scanner → Faces → New**, one person at a time, with the consent box as the
   deliberate step it is. Enrollment writes `pending` first and only seals a template the server
   produced from the frames it was given.
5. Keep the approval dialog in use. It is not a confirmation click on the way to an obvious answer: it
   is the point at which a person, not a cosine figure, decides that this attendance happened.
