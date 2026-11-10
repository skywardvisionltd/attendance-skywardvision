/**
 * Phase 4, Parts 10–11: responsive checks for every screen the portal has. Drives a headless Chrome
 * over CDP, sets real device metrics at each of the eight widths the brief names, measures horizontal
 * overflow from the clipped box of each element, and writes screenshots into `.qa/render`. Share
 * addresses are built in memory and only ever appear inside the page the browser loads — nothing here
 * prints one. `capturePublicState`/`restorePublicState` hand the live profile and directory back
 * exactly as they were found, so a run leaves no demo state behind.
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

loadEnv({ path: ".env.local" });
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DEBUG_PORT = 9333;
const OUT_DIR = ".qa/render";

const { createHmac } = await import("node:crypto");
const { asc, eq, sql } = await import("drizzle-orm");
const { executeRows, getDb } = await import("@/db/client");
const { admins, attendanceSessions, employees } = await import("@/db/schema");
const { companyDayOf } = await import("@/lib/time");
const profiles = await import("@/server/profiles");
const directory = await import("@/server/directory");
const { getSettings } = await import("@/server/queries/settings");
const { capturePublicState, restorePublicState } = await import("./_qa_state");

const pathOf = (url: string) => new URL(url).pathname;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---------------------------------------------------------------- arrange

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No admin in the database.");

const staff = await getDb()
  .select({
    id: employees.id,
    name: employees.fullName,
    status: employees.status,
    designation: employees.designation,
    session: attendanceSessions.id,
  })
  .from(employees)
  .leftJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id));
const listed = staff.filter((row) => row.status === "active");
const subjectRow = listed.find((row) => row.session !== null) ?? listed[0];
if (!subjectRow) throw new Error("No active employee to publish.");
console.log("subject:", subjectRow.name);

// Everything the run is about to overwrite is snapshotted first, so the teardown can hand it back.
const initialState = await capturePublicState(subjectRow.id);

await profiles.saveProfileVisibility(subjectRow.id, admin.id, {
  displayName: true,
  photograph: true,
  designation: true,
  department: true,
  employeeCode: true,
  email: true,
  phone: true,
  attendance: true,
});
await profiles.setDirectoryListing(subjectRow.id, admin.id, true);

const profilePath = pathOf((await profiles.publishProfile(subjectRow.id)).url);
const directoryPath = pathOf((await directory.enableDirectory()).url);

/**
 * The reports screen builds its summary cards and charts only from recorded days, so on a branch where
 * nothing has been scanned yet it renders the empty state and the sweep measures a page that is mostly
 * absent. One complete session for the subject on today's company date is written here and deleted at
 * teardown; it is the only attendance row this run creates. A day that is already on the branch is
 * measured as it stands — a row this run did not write is not this run's to delete, and the unique
 * index on `(employee_id, work_date)` would rather refuse the insert than duplicate the day.
 */
const companySettings = await getSettings();
const probeDay = companyDayOf(companySettings.timezone, new Date());
const [dayAlreadyRecorded] = await executeRows<{ id: string }>(sql`
  SELECT "id" FROM "attendance_sessions"
  WHERE "employee_id" = ${subjectRow.id}::uuid AND "work_date" = ${probeDay}::date
  LIMIT 1
`);
const probeSession = dayAlreadyRecorded
  ? null
  : (
      await executeRows<{ id: string }>(sql`
        INSERT INTO "attendance_sessions" (
          "employee_id", "work_date", "check_in_at", "check_out_at", "duration_seconds", "status", "source"
        )
        VALUES (
          ${subjectRow.id}::uuid, ${probeDay}::date,
          ${probeDay}::timestamptz + interval '9 hours',
          ${probeDay}::timestamptz + interval '17 hours',
          28800, 'complete', 'manual'
        )
        RETURNING "id"
      `)
    )[0] ?? null;

/**
 * The admin side has to hold up on a phone too — the daily sheet is read on the move.
 * `wide` marks the screens where a table is allowed to stay a table, so the check knows
 * what it is looking at.
 */
const adminPages: Shot[] = [
  { key: "home", url: `${BASE}/dashboard`, needs: "Present now", pw: -1, auth: true },
  { key: "roster", url: `${BASE}/dashboard/employees`, needs: subjectRow.name, pw: -1, auth: true },
  { key: "employee", url: `${BASE}/dashboard/employees/${subjectRow.id}`, needs: subjectRow.name, pw: -1, auth: true },
  { key: "daily", url: `${BASE}/dashboard/attendance`, needs: "Daily attendance", pw: -1, auth: true },
  { key: "reports", url: `${BASE}/dashboard/reports`, needs: "At a glance", pw: -1, auth: true },
  {
    key: "monthly-record",
    url: `${BASE}/dashboard/reports/employees-monthly-record`,
    needs: "Daily Employees Attendance Record",
    pw: -1,
    auth: true,
  },
  { key: "scanner", url: `${BASE}/dashboard/scanner`, needs: "QR scanner", pw: -1, auth: true },
  { key: "face-scanner", url: `${BASE}/dashboard/face-scanner`, needs: "Face scanner", pw: -1, auth: true },
  { key: "faces", url: `${BASE}/dashboard/face-scanner/faces`, needs: "Registered faces", pw: -1, auth: true },
  { key: "face-new", url: `${BASE}/dashboard/face-scanner/faces/new`, needs: "Register a face", pw: -1, auth: true },
  { key: "directory-admin", url: `${BASE}/dashboard/directory`, needs: "Directory status", pw: -1, auth: true },
  { key: "profiles-admin", url: `${BASE}/dashboard/public-profiles`, needs: "Public profiles", pw: -1, auth: true },
  { key: "departments", url: `${BASE}/dashboard/departments`, needs: "Departments", pw: -1, auth: true },
  { key: "settings", url: `${BASE}/dashboard/settings`, needs: "Company settings", pw: -1, auth: true },
  { key: "account", url: `${BASE}/dashboard/settings/account`, needs: "Admin account", pw: -1, auth: true },
];

const pages: Shot[] = [
  { key: "profile", url: `${BASE}${profilePath}`, needs: subjectRow.name, pw: 0, auth: false },
  { key: "attendance", url: `${BASE}${profilePath}/attendance`, needs: "Days present", pw: 0, auth: false },
  { key: "directory", url: `${BASE}${directoryPath}`, needs: "Employee directory", pw: 0, auth: false },
  // Every width the brief names. A screen only listed once is measured at all eight.
  ...adminPages,
];

const widths: Size[] = [
  { width: 360, height: 760, mobile: true },
  { width: 375, height: 780, mobile: true },
  { width: 390, height: 800, mobile: true },
  { width: 430, height: 860, mobile: true },
  { width: 768, height: 900, mobile: false },
  { width: 1024, height: 900, mobile: false },
  { width: 1280, height: 900, mobile: false },
  { width: 1440, height: 900, mobile: false },
];

type Shot = { key: string; url: string; needs: string; pw: number; auth: boolean };
type Size = { width: number; height: number; mobile: boolean };

// ---------------------------------------------------------------- chrome over cdp

await mkdir(OUT_DIR, { recursive: true });

/**
 * A second harness pointed at the same debug port does not fail — it hijacks the first browser and
 * both runs measure each other's pages. So wait for the previous sweep to close its browser, and
 * only refuse to start if something is still holding the port after two minutes.
 */
async function portAnswers(port: number) {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return answer.ok;
  } catch {
    return false;
  }
}

async function waitForFreePort(port: number) {
  const deadline = Date.now() + 120_000;
  while (await portAnswers(port)) {
    if (Date.now() > deadline) {
      throw new Error(
        `Chrome debug port ${port} still answers after two minutes: another QA sweep is driving that browser. Run one harness at a time.`,
      );
    }
    console.log(`waiting for the previous sweep to release debug port ${port}…`);
    await sleep(5000);
  }
}

await waitForFreePort(DEBUG_PORT);

const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  `--user-data-dir=${process.cwd()}/.qa/chrome-viewport`,
  "about:blank",
]);

async function connectToPage() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()) as {
        type: string;
        id: string;
        webSocketDebuggerUrl: string;
      }[];
      const page = list.find((target) => target.type === "page");
      if (page) return { socket: new WebSocket(page.webSocketDebuggerUrl), targetId: page.id };
    } catch {
      // the debugging port is not up yet
    }
    await sleep(500);
  }
  throw new Error("Chrome never opened a debuggable page.");
}

const { socket, targetId } = await connectToPage();
await new Promise((done, fail) => {
  socket.onopen = done;
  socket.onerror = () => fail(new Error("CDP socket failed."));
});

let nextId = 0;
// CDP values arrive from JSON.parse, so the map stores a resolver widened to unknown and the
// promise's own typed resolve is handed to it once, at the set site.
const replies = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const loaders: (() => void)[] = [];
const notices: string[] = [];
const nodeRefs: { where: string; objectId: string }[] = [];
let where = "chrome";

function notice(text: string) {
  notices.push(`[${where}] ${text.slice(0, 1200)}`);
}

socket.onmessage = (event) => {
  const message = JSON.parse(String(event.data));
  if (message.id && replies.has(message.id)) {
    const reply = replies.get(message.id)!;
    replies.delete(message.id);
    if (message.error) reply.reject(new Error(`${message.method}: ${message.error.message}`));
    else reply.resolve(message.result);
    return;
  }
  if (message.method === "Page.loadEventFired") {
    loaders.shift()?.();
    return;
  }
  // The dev overlay counts an "issue" for anything the browser logs as a problem, so the same
  // messages are collected here and reported once at the end.
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    notice(`log: ${String(message.params.entry.text)}`);
  }
  // A refused sub-resource is why a screen can arrive half-built, so the address is recorded with the
  // status; the browser's own "400 (Bad Request)" line names neither.
  if (message.method === "Network.responseReceived") {
    const res = message.params.response;
    if (res.status >= 400) notice(`http ${res.status}: ${String(res.url).slice(0, 240)}`);
  }
  if (message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails;
    notice(`throw: ${String(details.exception?.description ?? details.text)}`);
  }
  if (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type)) {
    for (const arg of message.params.args ?? []) {
      if (arg.subtype === "node" && arg.objectId) {
        // React hands the offending DOM node over as its own argument; its attributes are read back
        // after the page settles, which is what names the mismatch instead of just describing it.
        nodeRefs.push({ where, objectId: arg.objectId });
        continue;
      }
      const text = String(arg.value ?? arg.description ?? arg.unserializableValue ?? "");
      // React puts the actual diff in a later argument and it opens with a blank line, so the whole
      // argument is collapsed onto one line rather than truncated at the first. The dev overlay's own
      // component stack is skipped: it repeats the address being loaded.
      const collapsed = text.replace(/\s+/g, " ").trim();
      if (collapsed && !collapsed.startsWith("... <")) notice(`${message.params.type}: ${collapsed.slice(0, 1200)}`);
    }
  }
};

/** The shape every CDP reply that carries a value comes back in. */
type CdpValue<T = unknown> = {
  result?: { value?: T };
  exceptionDetails?: { text?: string };
};

async function resolveNodes() {
  const pending = nodeRefs.splice(0, nodeRefs.length);
  for (const ref of pending) {
    try {
      const out = await command<CdpValue<string>>("Runtime.callFunctionOn", {
        objectId: ref.objectId,
        functionDeclaration: `function(){
          const attrs = this.attributes ? [...this.attributes].map((a) => a.name + '="' + a.value + '"').join(" ") : "";
          return this.tagName + " " + attrs + " :: " + (this.textContent || "").trim().slice(0, 60);
        }`,
        returnByValue: true,
      });
      notices.push(`[${ref.where}] element: ${String(out.result?.value ?? "").slice(0, 300)}`);
    } catch {
      // the node was replaced before it could be read
    }
  }
}

function command<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    replies.set(id, { resolve: resolve as (value: unknown) => void, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

await command("Page.enable");
await command("Runtime.enable");
await command("Log.enable");
await command("Network.enable");

// The admin screens are only reachable with a session, so the browser is handed the same seal the
// dashboard itself issues. Public pages ignore it; the `SIGNED_OUT` runs below remove it again.
// The lifetime is an hour because the sweep is long: a 148-measurement run on this machine outlasted
// a 20-minute seal and every screen after the expiry reported the login page as a layout failure.
const sessionValue = (() => {
  const body = Buffer.from(
    JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 3_600_000, ver: admin.ver }),
  ).toString("base64url");
  return `${body}.${createHmac("sha256", process.env.AUTH_SECRET!).update(body).digest("base64url")}`;
})();

async function signIn(on: boolean) {
  if (on) {
    await command("Network.setCookie", { name: "sv_session", value: sessionValue, url: BASE, path: "/" });
  } else {
    await command("Network.deleteCookies", { name: "sv_session", url: BASE });
  }
}
await signIn(true);

async function open(url: string, width: number, height: number, mobile: boolean) {
  await command("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 2,
    mobile,
  });
  const loaded = new Promise<void>((done) => loaders.push(done));
  await command("Page.navigate", { url });
  await Promise.race([loaded, sleep(25000)]);
  await sleep(900);
}

async function evaluate<T>(expression: string): Promise<T> {
  const result = await command<CdpValue<T>>("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails?.text) throw new Error(result.exceptionDetails.text);
  return result.result?.value as T;
}

const probe = `(() => {
  const inner = window.innerWidth;
  const bad = [];
  // Only content that can actually widen the document matters. The dashboard shell is a fixed
  // container, and the mobile drawer inside it sits off-canvas on a transform: neither contributes a
  // scroll, so both are excluded. Anything an ancestor clips with overflow is measured as the strip
  // that survives the clip, which is what a scrollable table region legitimately is.
  const insideFixed = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      if (getComputedStyle(n).position === "fixed") return true;
    }
    return false;
  };
  const visibleBox = (el, r) => {
    let left = r.left, right = r.right;
    for (let n = el.parentElement; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (style.overflowX !== "visible") {
        const nr = n.getBoundingClientRect();
        left = Math.max(left, nr.left);
        right = Math.min(right, nr.right);
      }
      // "fixed" ends the walk because a fixed box is measured against the viewport, not against any
      // ancestor's clip. "sticky" does not: a sticky cell is still clipped by the scroll box it lives
      // in, so the walk has to keep climbing until it finds that box.
      if (style.position === "fixed") break;
    }
    return { left, right };
  };
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (getComputedStyle(el).position === "fixed") continue;
    if (insideFixed(el)) continue;
    const box = visibleBox(el, r);
    if (box.right - box.left <= 1) continue;
    if (box.right > inner + 1 || box.left < -1) {
      const cls = typeof el.className === "string" ? el.className.split(/\\s+/).slice(0, 3).join(".") : "";
      bad.push(el.tagName.toLowerCase() + "." + cls);
    }
    if (bad.length > 4) break;
  }
  const grids = [...document.querySelectorAll("main .grid")].slice(0, 4).map((el) => {
    const cls = typeof el.className === "string" ? el.className : "";
    const tag = cls.split(/\\s+/).filter((c) => /grid-cols|:grid-cols/.test(c)).join("+") || "grid";
    return tag + "=" + getComputedStyle(el).gridTemplateColumns.split(" ").length;
  });
  return {
    docWidth: document.documentElement.scrollWidth,
    inner,
    height: document.documentElement.scrollHeight,
    overflowing: bad,
    grids,
    cards: document.querySelectorAll("main li").length,
    passwordFields: document.querySelectorAll('input[type="password"]').length,
    bodyLength: document.body.innerText.length,
    text: document.body.innerText.slice(0, 140).replace(/\\s+/g, " "),
    hasNeeded: false,
  };
})()`;

const problems: string[] = [];
const report: string[] = [];

async function check(page: Shot, size: Size) {
  where = `${page.key}@${size.width}`;
  await signIn(page.auth);
  await open(page.url, size.width, size.height, size.mobile);
  await resolveNodes();
  const measured = await evaluate<{
    docWidth: number;
    inner: number;
    height: number;
    overflowing: string[];
    grids: string[];
    cards: number;
    passwordFields: number;
    bodyLength: number;
    text: string;
    hasNeeded: boolean;
  }>(probe.replace("hasNeeded: false", `hasNeeded: document.body.innerText.toLowerCase().includes(${JSON.stringify(page.needs.toLowerCase())})`));

  const shot = await command<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  const file = `${OUT_DIR}/vp-${page.key}-${size.width}.png`;
  await writeFile(file, Buffer.from(shot.data, "base64"));

  const ok =
    measured.hasNeeded &&
    measured.docWidth <= size.width + 1 &&
    measured.overflowing.length === 0 &&
    measured.bodyLength > 60 &&
    (page.pw < 0 || measured.passwordFields === page.pw);

  if (!ok) {
    problems.push(
      `${page.key} @ ${size.width}: doc=${measured.docWidth} inner=${measured.inner} ` +
        `overflow=[${measured.overflowing.join(", ")}] needed=${measured.hasNeeded} chars=${measured.bodyLength} ` +
        `saw="${measured.text.slice(0, 90)}"`,
    );
  }
  const line =
    `${page.key.padEnd(10)} ${String(size.width).padStart(4)}px  doc=${String(measured.docWidth).padStart(4)} ` +
    `h=${String(measured.height).padStart(4)} cards=${measured.cards} pw=${measured.passwordFields} ` +
    `grids=[${measured.grids.join(" ")}] overflow=${measured.overflowing.length ? measured.overflowing.join("|") : "none"}`;
  report.push(line);
  // Printed as it happens, so a run that is stopped halfway still leaves its evidence behind.
  console.log(line);
}

const chosenSizes = widths.filter((item) => !process.env.VP_WIDTH || String(item.width) === process.env.VP_WIDTH);
// A full sweep is 132 loads, which does not fit one ten-minute tool call; `VP_PAGE` therefore takes
// a comma-separated list of keys so the sweep can be run in halves.
const chosenPages = process.env.VP_PAGE
  ? pages.filter((item) => process.env.VP_PAGE!.split(",").includes(item.key))
  : pages;

for (const page of chosenPages) {
  for (const size of chosenSizes) await check(page, size);
}

// The two states a visitor meets before any content: an address that no longer resolves, and one
// behind a password. Both are pages of their own and both have to hold up on a phone.
await profiles.setProfilePassword(subjectRow.id, admin.id, "viewport-probe-passphrase");
const { randomBytes } = await import("node:crypto");
const neverIssued = randomBytes(32).toString("base64url");

const gates: Shot[] = [
  { key: "gate", url: `${BASE}${profilePath}`, needs: "password protected", pw: 1, auth: false },
  { key: "closed", url: `${BASE}/p/${neverIssued}`, needs: "This link no longer opens", pw: 0, auth: false },
];

const chosenGates = process.env.VP_PAGE
  ? gates.filter((item) => process.env.VP_PAGE!.split(",").includes(item.key))
  : gates;

for (const page of chosenGates) {
  for (const size of [widths[0], widths[widths.length - 1]]) await check(page, size);
}

console.log(`${report.length} screen/width measurements above, ${problems.length} of them failing`);

const unique = [...new Set(notices)];
console.log(`browser notices: ${unique.length === 0 ? "none" : "\n" + unique.slice(0, 12).join("\n")}`);

// ---------------------------------------------------------------- teardown

await command("Target.closeTarget", { targetId }).catch(() => {});
socket.close();
chrome.kill();

await profiles.setProfilePassword(subjectRow.id, admin.id, null);
// The gate password above is only for the `gate` shots; everything else the run touched — content,
// field approvals, the listing flag, the profile's own status and link, the directory switch — goes
// back exactly as `capturePublicState` found it at the top.
const restored = await restorePublicState(initialState, admin.id);
if (probeSession) {
  await getDb().delete(attendanceSessions).where(eq(attendanceSessions.id, probeSession.id));
}
console.log(restored.length === 0 ? "public state handed back unchanged" : `public state restored:\n  · ${restored.join("\n  · ")}`);
console.log(probeSession ? `probe session ${probeDay} removed again` : dayAlreadyRecorded ? `the subject already had a recorded ${probeDay}; measured, and left exactly as found` : "no probe session to remove");

if (problems.length > 0) {
  console.error("VIEWPORT CHECKS FAILED:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("VIEWPORT CHECKS PASSED");
