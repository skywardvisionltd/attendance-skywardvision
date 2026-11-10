/**
 * The enrollment camera, driven in a real browser.
 *
 * What it proves is one sentence: a frame is produced at step 3. The bug this suite was written for
 * was invisible in every other harness — the preview `<video>` was rendered by step 2 alone, so
 * advancing unmounted the element the frames are read out of, the stream kept running, and every
 * capture from step 3 onward answered "The camera has not produced a frame yet" on a machine whose
 * recording light was on. Only a browser that actually walks the steps can see that, because the
 * element and the step are both client-side.
 *
 * The camera is Chrome's file-backed fake capture: a y4m rendered from the same synthetic portraits
 * the other face suites measure, so the frames really are posted to `/api/face/detect` and really
 * are answered by the ONNX detector. Nothing is registered — the run stops at the consent step,
 * never ticks the box, never posts `/api/face/enroll`, and counts the employee's registrations
 * before and after to prove the branch is unchanged.
 *
 * Run alone, like every browser suite: each one opens its own debug port.
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

loadEnv({ path: ".env.local" });
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DEBUG_PORT = 9368;
const VIDEO_FILE = path.resolve(".qa", "face-camera-flow.y4m");

const jpeg = await import("jpeg-js");
const { asc, eq } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, employees, employeeFaceProfiles } = await import("@/db/schema");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const problems: string[] = [];
function expect(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

// ---------------------------------------------------------------- the fake camera

/** The three portraits of one generated person, from the fixtures the other face suites use. */
async function portraits(): Promise<Buffer[]> {
  const cached = (["a", "a2", "a3"] as const).map((name) =>
    path.join(".qa", "face-fixtures", `${name}.jpg`),
  );
  if (cached.every((file) => existsSync(file))) return cached.map((file) => readFileSync(file));

  const { faceJpegs, saveFixtures } = await import("./_face_fixtures.mts");
  const jpegs = faceJpegs();
  saveFixtures(jpegs);
  return [jpegs.a, jpegs.a2, jpegs.a3];
}

type Decoded = { width: number; height: number; data: Uint8Array };

function decode(bytes: Buffer): Decoded {
  const frame = jpeg.decode(bytes, { useTArray: true });
  return { width: frame.width, height: frame.height, data: frame.data };
}

/**
 * The layout Chrome's `Y4mFileParser` reads: one `YUV4MPEG2` tag line, then `FRAME\n` followed by
 * exactly `width*height*3/2` I420 bytes, with nothing after the data. Three frames, because a burst
 * of six identical pictures is not what the sample step is for.
 */
function buildY4m(frames: Decoded[]): string {
  const { width, height } = frames[0]!;
  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height) {
      throw new Error("the fixture portraits are not all the same size, so one y4m cannot hold them");
    }
  }
  if (width % 2 || height % 2) throw new Error(`I420 needs even dimensions, got ${width}x${height}`);

  const planes = (source: Decoded) => {
    const rgba = source.data;
    const y = new Uint8Array(width * height);
    const u = new Uint8Array((width / 2) * (height / 2));
    const v = new Uint8Array((width / 2) * (height / 2));

    // Full-range JPEG coefficients: the pixels the browser paints are the pixels the fixture held.
    for (let row = 0; row < height; row += 1) {
      for (let col = 0; col < width; col += 1) {
        const i = (row * width + col) * 4;
        y[row * width + col] = Math.round(
          0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!,
        );
      }
    }
    for (let row = 0; row < height / 2; row += 1) {
      for (let col = 0; col < width / 2; col += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const i = ((row * 2 + dy) * width + col * 2 + dx) * 4;
            r += rgba[i]!;
            g += rgba[i + 1]!;
            b += rgba[i + 2]!;
          }
        }
        const at = row * (width / 2) + col;
        u[at] = Math.round(128 - 0.168736 * (r / 4) - 0.331264 * (g / 4) + 0.5 * (b / 4));
        v[at] = Math.round(128 + 0.5 * (r / 4) - 0.418688 * (g / 4) - 0.081312 * (b / 4));
      }
    }
    return Buffer.concat([Buffer.from(y), Buffer.from(u), Buffer.from(v)]);
  };

  const body = frames.map((frame) => `FRAME\n${planes(frame).toString("binary")}`).join("");
  return `YUV4MPEG2 W${width} H${height} F30:1 Ip A1:1 C420\n${body}`;
}

const decoded = (await portraits()).map(decode);
writeFileSync(VIDEO_FILE, Buffer.from(buildY4m(decoded), "binary"));
console.log(
  `fake camera  ${decoded[0]!.width}x${decoded[0]!.height} · ${decoded.length} frames · ${(statSync(VIDEO_FILE).size / 1e6).toFixed(1)} MB`,
);

// ---------------------------------------------------------------- the subject

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

const [subject] = await getDb()
  .select({ id: employees.id, name: employees.fullName, code: employees.employeeCode })
  .from(employees)
  .where(eq(employees.status, "active"))
  .orderBy(asc(employees.createdAt))
  .limit(1);
if (!subject) throw new Error("No active employee to register.");

const payload = Buffer.from(
  JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_800_000, ver: admin.ver }),
).toString("base64url");
const sessionValue = `${payload}.${createHmac("sha256", process.env.AUTH_SECRET!).update(payload).digest("base64url")}`;

async function countRegistrations(id: string) {
  return (
    await getDb()
      .select({ id: employeeFaceProfiles.id })
      .from(employeeFaceProfiles)
      .where(eq(employeeFaceProfiles.employeeId, id))
  ).length;
}

const registrationsBefore = await countRegistrations(subject.id);
console.log(`subject      ${subject.code} · ${subject.name} · ${registrationsBefore} registration(s) on file`);

// ---------------------------------------------------------------- chrome over cdp

mkdirSync(".qa/chrome-face-camera", { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
  `--use-file-for-fake-video-capture=${VIDEO_FILE}`,
  "--autoplay-policy=no-user-gesture-required",
  `--user-data-dir=${path.resolve(".qa/chrome-face-camera")}`,
  "about:blank",
]);
chrome.stderr.on("data", (chunk: Buffer) => {
  // Chrome's own log is mostly updater noise; only the capture lines matter here.
  for (const line of chunk.toString().split("\n")) {
    if (/capture|media|video|y4m|getUserMedia/i.test(line)) process.stderr.write(`[chrome] ${line}\n`);
  }
});

const NO_FRAME_MESSAGE = "The camera has not produced a frame yet";

type Reply = { result?: { value?: unknown }; exceptionDetails?: { text?: string } };
const socket = await connect();
const replies = new Map<number, { resolve: (v: Reply) => void; reject: (e: Error) => void }>();
const loaders: (() => void)[] = [];
/** Every request the page makes, so the run can show what was measured and what was never posted. */
const requests: string[] = [];
let nextId = 0;

function command<T = Reply>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    replies.set(id, { resolve: resolve as (value: Reply) => void, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

function connect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const tryOpen = () => {
      fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)
        .then((response) => response.json())
        .then((list) => {
          const page = (list as { type: string; webSocketDebuggerUrl: string }[]).find(
            (target) => target.type === "page",
          );
          if (!page) throw new Error("no page target yet");
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          ws.onopen = () => resolve(ws);
          ws.onerror = () => reject(new Error("CDP socket failed."));
        })
        .catch(() => {
          attempts += 1;
          if (attempts > 60) reject(new Error("Chrome never opened a debuggable page."));
          else setTimeout(tryOpen, 500);
        });
    };
    tryOpen();
  });
}

socket.onmessage = (event) => {
  const message = JSON.parse(String(event.data)) as {
    id?: number;
    method?: string;
    error?: { message?: string };
    params?: { request?: { url?: string } };
  } & Reply;
  if (message.id && replies.has(message.id)) {
    const reply = replies.get(message.id)!;
    replies.delete(message.id);
    if (message.error) reply.reject(new Error(`${message.method ?? ""}: ${message.error.message}`));
    else reply.resolve((message as { result?: Reply }).result ?? {});
    return;
  }
  if (message.method === "Page.loadEventFired") loaders.shift()?.();
  if (message.method === "Network.requestWillBeSent") {
    const url = message.params?.request?.url;
    if (url) requests.push(url.replace(BASE, ""));
  }
};

async function pageScript<T>(expression: string): Promise<T> {
  const out = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (out.exceptionDetails) {
    throw new Error(`page script failed: ${out.exceptionDetails.text} :: ${expression.slice(0, 200)}`);
  }
  return out.result?.value as T;
}

async function goto(url: string) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const settled = new Promise<"load" | "timeout">((done) => {
      loaders.push(() => done("load"));
      setTimeout(() => done("timeout"), 90_000);
    });
    await command("Page.navigate", { url });
    if ((await settled) === "timeout") throw new Error(`the page never reported a load event: ${url}`);
    await sleep(2500);
    // A dev-server chunk that failed to build prints its own error screen. Reloading is what a person
    // would do, and the "Try again" control on that screen is the same one.
    const text = await bodyText();
    if (!text.includes("This screen could not load")) return;
    console.log(`retry ${attempt + 1}  the page reported it could not build; reloading`);
  }
}

async function click(text: string): Promise<string> {
  return pageScript<string>(`(() => {
    const hit = [...document.querySelectorAll("button")]
      .find((b) => (b.textContent || "").includes(${JSON.stringify(text)}));
    if (!hit) return "control missing";
    if (hit.disabled) return "disabled";
    hit.click();
    return "clicked";
  })()`);
}

/** Poll the page until the expression answers true, or the deadline passes. */
async function until(expression: string, timeoutMs: number = 60_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await pageScript<boolean>(expression)) return true;
    await sleep(400);
  }
  return false;
}

const bodyText = () => pageScript<string>("document.body.innerText");
const sampleCount = () =>
  pageScript<number>(`document.querySelectorAll("canvas[aria-label^='Captured frame']").length`);

await command("Page.enable");
await command("Runtime.enable");
await command("Network.enable");
await command("Network.setCookie", {
  name: "sv_session",
  value: sessionValue,
  url: BASE,
  httpOnly: true,
  path: "/",
});

// ---------------------------------------------------------------- step 1: the employee

await goto(`${BASE}/dashboard/face-scanner/faces/new?employee=${subject.id}`);
const opened = await bodyText();
expect("the wizard opens on the employee step", opened.includes("Who is being registered"));
expect("with the employee already named, not a sign-in screen", opened.includes(subject.name));

expect("Continue advances once an employee is chosen", (await click("Continue")) === "clicked");
await sleep(1500);
console.log(`step 2 on screen\n${(await bodyText()).replace(/\s*\n\s*/g, " | ").slice(0, 300)}\n`);

// ---------------------------------------------------------------- step 2: framing and the main frame

const atFraming = await bodyText();
expect("step 2 shows the framing guidance", atFraming.includes("Shoulders and both eyebrows"));
expect("step 2 asks for the main frame", atFraming.includes("Take the main frame"));

expect("a preview element is on screen", await until("!!document.querySelector('video')", 10_000));
// Mark the element: if the same node is still here at step 3, nothing was unmounted underneath it.
await pageScript(
  "(() => { const v = document.querySelector('video'); if (v) v.dataset.probeTag = 'camera-stage'; return v ? 'tagged' : 'no video'; })()",
);

expect("the camera is started from this step", (await click("Start camera")) === "clicked");
const painted = await until(
  "(() => { const v = document.querySelector('video'); return !!v && v.readyState >= 2 && v.videoWidth > 0; })()",
  30_000,
);
const cameraState = await pageScript<string>(`(() => {
  const v = document.querySelector("video");
  const track = v && v.srcObject ? v.srcObject.getVideoTracks()[0] : null;
  return JSON.stringify({
    width: v ? v.videoWidth : 0,
    height: v ? v.videoHeight : 0,
    readyState: v ? v.readyState : 0,
    track: track ? track.label : "no track",
  });
})()`);
console.log(`camera       ${cameraState}`);
expect("the stream produces a painted frame", painted);
expect(
  "and it is the file the fake camera was handed",
  (JSON.parse(cameraState) as { track: string }).track.includes("face-camera-flow.y4m"),
);

const startedDetects = requests.length;
const mainClicked = (await click("Take the main frame"));
expect("the main frame control responds", mainClicked === "clicked", mainClicked);
const mainHeld = await until("!!document.querySelector('canvas[aria-label=\"Captured frame 1\"]')", 45_000);
const afterMain = await bodyText();
expect("step 2 holds one usable frame", mainHeld, `samples on screen: ${await sampleCount()}`);
expect(
  "the no-frame sentence is gone from the framing step",
  !afterMain.includes(NO_FRAME_MESSAGE),
  firstSentence(afterMain),
);
expect("the control now says the frame was taken", afterMain.includes("Main frame taken"));
expect("Continue leaves the framing step", (await click("Continue")) === "clicked");
await sleep(1500);

// ---------------------------------------------------------------- step 3: the samples

expect("step 3 is the sample step", (await bodyText()).includes("usable frames"));
expect(
  "the element step 2 marked is still the preview on screen",
  (await pageScript<string>(`(() => {
    const v = document.querySelector("video");
    return v ? v.dataset.probeTag || "untagged" : "gone";
  })()`)) === "camera-stage",
);

const burstClicked = await click("more sample");
expect("the burst asks only for what is missing", burstClicked === "clicked", burstClicked);
const filled = await until("document.querySelectorAll(\"canvas[aria-label^='Captured frame']\").length >= 6", 120_000);
const afterBurst = await bodyText();
expect("six samples are held", filled, `${await sampleCount()} thumbnails on screen`);
expect(
  "nothing at step 3 reports a camera that has not produced a frame",
  !afterBurst.includes(NO_FRAME_MESSAGE),
  firstSentence(afterBurst),
);
expect("the count line reads six of six", afterBurst.includes("6 of 6 usable frames"));
expect("Continue moves to the review", (await click("Continue")) === "clicked");
await sleep(1500);

// ---------------------------------------------------------------- step 4: review, then consent

const reviewed = await bodyText();
expect("the review lists what would be sent", reviewed.includes("KB sent") && (await sampleCount()) === 6);
expect("and names the first one the main frame", reviewed.includes("main frame"));
expect("the camera is still on screen at the review", await pageScript<boolean>("!!document.querySelector('video')"));
expect("Continue goes to consent", (await click("To consent")) === "clicked");
await sleep(2000);

const consentView = await bodyText();
expect("the consent step is reached", consentView.includes("has been told, in person"));
expect("the register button refuses until consent is ticked", (await click("Register")) === "disabled");
expect(
  "and the camera is closed before it, so no light stays on during consent",
  await pageScript<boolean>("!document.querySelector('video')"),
);

// ---------------------------------------------------------------- what was and was not written

const detects = requests.filter((url) => url.includes("/api/face/detect")).length;
const enrolled = requests.filter((url) => url.includes("/api/face/enroll")).length;
expect("the frames were measured by the real detector over HTTP", detects >= 6, `${detects} detect calls`);
expect("and no enrollment was ever posted", enrolled === 0);

const registrationsAfter = await countRegistrations(subject.id);
expect(
  "the employee's registrations are untouched",
  registrationsAfter === registrationsBefore,
  `${registrationsBefore} before, ${registrationsAfter} after`,
);

const heldSamples = await sampleCount();
console.log(
  `\ndetects      ${detects} (of ${requests.length - startedDetects} requests this run) · enroll posts ${enrolled} · samples ${heldSamples}`,
);
socket.close();
chrome.kill();

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const problem of problems) console.log(` - ${problem}`);
  process.exit(1);
}
console.log("\nthe enrollment camera produces a frame at every step it is asked to.");

/** The line of the page that carries a sentence about the capture, for the failure detail. */
function firstSentence(text: string): string {
  const line = text
    .split("\n")
    .map((value) => value.trim())
    .find((value) => /face|frame|camera|engine/i.test(value) && value.length > 20);
  return line ? line.slice(0, 140) : "(no capture sentence)";
}
