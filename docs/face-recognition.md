# Face recognition module

**Status: built, wired, and not yet able to recognise anyone.** Everything that does not need a
model is finished and tested against the live branch — encrypted template storage, the enrollment
lifecycle, the matcher, the confirmation-and-approval flow, the Faces management page, the scanner
page, reporting, and settings. What is missing is the recognition model itself, and this file is the
record of exactly what has to arrive before that changes.

Related: [`architecture.md`](architecture.md) · [`security-guidelines.md`](security-guidelines.md) ·
[`database-schema.md`](database-schema.md) · [`deployment.md`](deployment.md)

---

## 1. How it is put together

| Piece | Where | What it is responsible for |
| --- | --- | --- |
| Camera + frame sampling | `src/components/face/use-face-camera.ts` | Opens the lens, mirrors the preview, downscales a frame to `ImageGeometry`-sized `ImageData`. Never sends a frame anywhere. |
| Engine seam | `src/components/face/face-engine.ts` | The only place that would talk to an inference runtime. Today it checks whether the model files exist and stops there. |
| Template store | `src/lib/face-secret.ts`, `src/server/face-templates.ts` | AES-256-GCM sealing of the embeddings at rest, and the shape rules a browser-submitted template must survive before it is written. |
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
- **Nothing biometric crosses to the client.** An embedding is read on the server, compared on the
  server, and discarded. The browser receives a name, a photo URL that was already on the roster, a
  similarity figure and an opaque ticket. `/api/employees/search` returns roster fields only.

## 2. Where the inference runs, and why that matters

Frames are processed in the administrator's browser. There is no server-side face pipeline, no
Python process, and no call to any hosted recognition service.

That decision is what keeps the module deployable at all: InsightFace is a Python library, and
Vercel's serverless runtime does not run Python inference against a multi-hundred-megabyte model.
It also means a camera frame leaves the device only as an embedding built on that device — which is
the privacy property the QR portal never had, because a QR scan carries no biometric at all.

The cost of that choice: recognition quality depends on the machine holding the phone, and the
gallery comparison still needs every template on the server, so a recognition request is one read of
the whole gallery. That request is rate-limited and admin-only; the limit is per server instance, so
it is a brake on a runaway scanner tab rather than a firewall.

## 3. What has to arrive before recognition works

The module needs two ONNX model files and one inference runtime. They are the owner's to supply.

| Required input | Exact path it must land at | Supplied by |
| --- | --- | --- |
| Face **detection** model, exported to ONNX | `public/models/face_detection.onnx` | The owner, from their own authorised local InsightFace checkout |
| Face **recognition / embedding** model, exported to ONNX | `public/models/face_embedding.onnx` | The owner, from their own authorised local InsightFace checkout |
| ONNX inference runtime for the browser | an `onnxruntime-web` dependency in `package.json` | The owner's authorised package-manager decision |

The file names above are what `src/lib/face-models.ts` lists and what the browser probes with a
same-origin `HEAD`. Renaming a file means editing that list, not restarting anything.

### Model supply policy — this is the authoritative version

- **There is no automated download step, anywhere in this repository.** No script, no build hook, no
  postinstall, no runtime `fetch` and no server-side retrieval obtains a model. The only network call
  the engine seam makes is a `HEAD` against the two same-origin paths above, to find out whether the
  owner has placed them there.
- **No mirror, no copy, and no third-party repository of weights is linked from this project** — not
  from this file, not from code comments, not from the UI. The scanner's notice names our own two
  target paths and nothing else, on purpose: the moment a portal offers a place to download
  "a" face model, the provenance question is closed by whoever happened to be in a hurry.
- **The files must be exported by the owner from the local InsightFace checkout they authorised**, so
  that the weights in production are the weights that were reviewed, under the licence that was
  accepted. Nothing in this repository may substitute a different architecture, a smaller model of
  the same name, or a re-hosted file.
- **Adding `onnxruntime-web` is a dependency decision, not an implementation detail.** It is listed
  here and deliberately not installed. The engine seam reports `runtime-missing` rather than
  importing a package that is not in `package.json`, because an unapproved dependency should fail as
  a missing capability, not as a broken build.
- Once the three inputs exist, the inference module (`face-onnx-engine.ts`) is written against the
  `FaceEngine` interface in `src/components/face/face-engine.ts` — `countFaces(frame)` and
  `embed(frame)` — and nothing above that interface has to change.

### Provenance record — to be completed by the owner before enabling

| Field | Detection model | Recognition model |
| --- | --- | --- |
| Checkpoint / architecture | _not supplied_ | _not supplied_ |
| Exported from (commit or checkout) | | |
| Export date | | |
| Licence | | |
| Permission terms reviewed | | |
| Input size / mean / standard deviation used at export | | |
| Embedding dimension (must match `embedding_dim` in the DB) | | n/a |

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

`scripts/_test_face_flow.mts` (in the `node scripts/_qa_regression.mts` run) covers, against the
live Neon branch and with a self-removing fixture:

- sealing round-trip, ciphertext-does-not-contain-plaintext, single-byte tamper, wrong-key refusal;
- every shape rule a submitted template must pass, including NaN and Infinity;
- the matcher: below threshold, near miss, clear leader, ambiguity, same-person second sample,
  empty gallery;
- the ticket: round trip, tamper, re-target to another employee, unsigned body, expiry window;
- enrollment: unknown and inactive employees refused, `pending` written with consent and no template,
  a refused attempt left as `failed` with the reason, restart does not fork the identity, gallery
  inclusion and exclusion by dimension, disable and re-enable, listing and summary counts;
- attendance: `source = 'face'` stored, duplicate check-in refused by the unique index, no orphan
  event written, close-out through the shared path, recent-activity read-back;
- deletion: template gone, gallery no longer offers it, person and history untouched.

What that file cannot prove — and says so on screen when it finishes — is anything about recognition
quality. No camera was opened and no model ran. Two of the four browser suites cover these screens as
screens: `_qa_viewports` measures the scanner, the Faces list and the registration flow at all eight
widths, `_qa_accessibility` audits the same three at two, and `_qa_security_probes` lists all three
among its `ADMIN_READS` — an anonymous request and a forged-cookie request to each, with the rendered
body searched for anything that could only have come from a query. Neither drives a face dialog, and that
gap is structural rather than a forgotten step: the disable and delete confirmations only appear on a
`registered` row, and no row can reach that status until a model is supplied. So the password gate in
front of the face delete — and the wording of its confirmation — is unverified in a browser, while
`_test_face_flow` verifies the deletion it protects at the data level.

The remaining rows of the matrix need hardware:

| Case | Needs |
| --- | --- |
| Detection rejects 0 faces and >1 face | model + camera |
| Match across poses, glasses, lighting | model + enrolled people |
| Impostor pair (siblings, twins) refused or ambiguous | model + willing employees |
| Printed-photograph presentation **accepted** (expected) | model, then a decision about policy |
| Frame never leaves the device | a packet capture against a running scanner |
| Threshold sweep on the real gallery | model + enrolled people, then §4 stops being true |

## 7. Deployment notes

- Camera access requires a secure context. `localhost` and HTTPS both work; a plain-HTTP LAN
  address will not open the lens, and the scanner says so rather than spinning.
- The two `.onnx` files are static assets. They are served from the same origin, are not committed to
  this repository, and count against whatever serves them — on Vercel they are static files rather
  than function payload, so the serverless bundle limit is not the constraint, but cold-cache download
  time on a phone is.
- The client bundle must not carry the runtime either way: `face-engine.ts` keeps the runtime import
  out of the module graph until it exists in `package.json`, which is why the build succeeds today.
- `FACE_TEMPLATE_KEY` is a fourth secret, in `.env.local`, git-ignored like the others. Without it
  the module refuses to seal rather than falling back to a weaker key; `npm run face:key` creates one.
  **Rotating it orphans every stored template** — the registrations survive, stop being openable, and
  leave the gallery; the only fix is to re-enroll those people.
- InsightFace, Python, and any server-side face process are not part of this deployment and nothing in
  the app expects them.

## 8. Turning it on

1. Supply the three inputs in §3 and complete the provenance table.
2. Add the runtime dependency and write `face-onnx-engine.ts` against the `FaceEngine` interface.
3. Run the hardware rows of §6 on the actual scanner device, starting with enrolled employees
   consenting to be tested, and record the threshold that was chosen and why.
4. Switch `Allow face recognition attendance` on in **Settings → Face recognition**. The switch
   starts off, and the scanner explains why in those terms; it is not a decoration on a page that is
   already working.
