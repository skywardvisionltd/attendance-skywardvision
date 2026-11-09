/**
 * Phase 4, task 6: the buttons on the public-profile section, clicked in a real browser. Every write
 * is checked twice — in the page after a reload and in the server's own view of the profile — so
 * "the form saved" means the row actually changed. No share address is printed; probe content is
 * cleaned up at the end.
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir } from "node:fs/promises";

loadEnv({ path: ".env.local" });
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DEBUG_PORT = 9344;

const { asc, eq, sql } = await import("drizzle-orm");
const { executeRows, getDb } = await import("@/db/client");
const { admins, attendanceSessions, employees } = await import("@/db/schema");
const { companyDayOf } = await import("@/lib/time");
const profiles = await import("@/server/profiles");
const { getSettings } = await import("@/server/queries/settings");
const { capturePublicState, restorePublicState } = await import("./_qa_state");
const { DEFAULT_PROFILE_VISIBILITY } = await import("@/server/validation");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

// ---------------------------------------------------------------- subject

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

const [attended] = await getDb()
  .select({ id: employees.id, name: employees.fullName, code: employees.employeeCode })
  .from(employees)
  .innerJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id))
  .where(eq(employees.status, "active"))
  .limit(1);

/**
 * The screen under test reports a person's recorded days, so on a branch where nothing has been
 * scanned yet there is no data to click through. One complete session on today's company date is
 * written here and deleted at teardown; it is the only attendance row this run creates.
 */
const [active] = attended
  ? []
  : await getDb()
      .select({ id: employees.id, name: employees.fullName, code: employees.employeeCode })
      .from(employees)
      .where(eq(employees.status, "active"))
      .limit(1);
const subject = attended ?? active;
if (!subject) throw new Error("No active employee to click through.");

let probeSession: { id: string } | null = null;
if (!attended) {
  const settings = await getSettings();
  const day = companyDayOf(settings.timezone, new Date());
  const [row] = await executeRows<{ id: string }>(sql`
    INSERT INTO "attendance_sessions" (
      "employee_id", "work_date", "check_in_at", "check_out_at", "duration_seconds", "status", "source"
    )
    VALUES (
      ${subject.id}::uuid, ${day}::date,
      ${day}::timestamptz + interval '9 hours',
      ${day}::timestamptz + interval '17 hours',
      28800, 'complete', 'manual'
    )
    RETURNING "id"
  `);
  probeSession = row ?? null;
  if (!probeSession) throw new Error("The probe attendance row could not be written.");
}
console.log(`subject: ${subject.name}${probeSession ? " (with one probe attendance row)" : ""}`);

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is missing from .env.local");
const sessionValue = (() => {
  const body = Buffer.from(
    JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_200_000, ver: admin.ver }),
  ).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
})();

const initialState = await capturePublicState(subject.id);

// Start from a known state: default visibility, no live link.
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
const before = await profiles.peekProfileAdminView(subject.id);
// Revoking a link also stamps the profile `revoked`, so unpublish has to come second to land on a
// plain draft — the state the click-through starts from.
if (before?.link.state === "live") await profiles.revokeProfileLink(subject.id);
await profiles.unpublishProfile(subject.id);

const recordUrl = `${BASE}/dashboard/employees/${subject.id}`;

// ---------------------------------------------------------------- chrome over cdp

await mkdir(".qa/render", { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  `--user-data-dir=${process.cwd()}/.qa/chrome-clicks`,
  "about:blank",
]);

type Reply = { result?: { value?: unknown; description?: string }; exceptionDetails?: { text?: string } };

const socket = await connect();
const replies = new Map<number, { resolve: (v: Reply) => void; reject: (e: Error) => void }>();
const loaders: (() => void)[] = [];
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
  const message = JSON.parse(String(event.data));
  if (message.id && replies.has(message.id)) {
    const reply = replies.get(message.id)!;
    replies.delete(message.id);
    if (message.error) reply.reject(new Error(`${message.method}: ${message.error.message}`));
    else reply.resolve(message.result);
    return;
  }
  if (message.method === "Page.loadEventFired") loaders.shift()?.();
};

async function pageScript<T>(expression: string): Promise<T> {
  const out = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (out.exceptionDetails) throw new Error(`page script failed: ${out.exceptionDetails.text}`);
  return out.result?.value as T;
}

async function goto(url: string) {
  const settled = new Promise<"load" | "timeout">((done) => {
    loaders.push(() => done("load"));
    setTimeout(() => done("timeout"), 45_000);
  });
  await command("Page.navigate", { url });
  if ((await settled) === "timeout") throw new Error(`the page never reported a load event: ${url}`);
  await sleep(1200);
}

/** Click a button by the words on it; `inDialog` narrows to the open confirm sheet. */
async function click(text: string, inDialog = false): Promise<string> {
  return pageScript<string>(`(() => {
    if (${inDialog}) {
      const sheet = document.querySelector("dialog[open]");
      if (!sheet) return "no dialog is open";
      const hit = [...sheet.querySelectorAll("button")].find((b) => (b.textContent || "").includes(${JSON.stringify(text)}));
      if (!hit) return "dialog button missing";
      hit.click();
      return "clicked";
    }
    const hit = [...document.querySelectorAll("button")]
      .filter((b) => !b.closest("dialog"))
      .find((b) => (b.textContent || "").includes(${JSON.stringify(text)}));
    if (!hit) return "button missing";
    hit.click();
    return "clicked";
  })()`);
}

async function readChecked(fieldId: string): Promise<boolean | null> {
  return pageScript<boolean | null>(`(() => {
    const el = document.getElementById(${JSON.stringify(fieldId)});
    return el ? Boolean(el.checked) : null;
  })()`);
}

async function tick(fieldId: string, on: boolean): Promise<string> {
  return pageScript<string>(`(() => {
    const el = document.getElementById(${JSON.stringify(fieldId)});
    if (!el) return "field missing";
    if (Boolean(el.checked) !== ${on}) el.click();
    return Boolean(el.checked) === ${on} ? "set" : "not set";
  })()`);
}

/** The share address the panel shows, read out of the page without ever printing it. */
async function shareLinkState(): Promise<{
  present: boolean;
  length: number;
  hasCopy: boolean;
  url: string | null;
}> {
  return pageScript(`(() => {
    const panel = document.querySelector("[data-share-link]");
    const input = panel ? panel.querySelector("input") : null;
    return {
      present: Boolean(input && input.value),
      length: input ? String(input.value).length : 0,
      hasCopy: Boolean(panel && [...panel.querySelectorAll("button")].some((b) => (b.textContent || "").includes("Copy"))),
      url: input && input.value ? String(input.value) : null,
    };
  })()`);
}

/**
 * The status pill on the public-address card. Anchored on the card heading rather than the address
 * panel, because revoking removes the panel entirely.
 */
async function rowBadge(): Promise<string> {
  return pageScript<string>(`(() => {
    const heading = [...document.querySelectorAll("h2")]
      .find((el) => (el.textContent || "").trim() === "Public address");
    if (!heading) return "no public-address card";
    const header = heading.parentElement && heading.parentElement.parentElement;
    if (!header) return "no card header";
    const hit = [...header.querySelectorAll("span")].find((el) =>
      /^(Public|Link revoked|Not published|Not started|Draft)$/.test((el.textContent || "").trim()));
    return hit ? (hit.textContent || "").trim() : "no badge";
  })()`);
}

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

// ---------------------------------------------------------------- the visibility form

await goto(recordUrl);

const attendanceBox = `visibility-${subject.id}-attendance`;
expect("the attendance box starts unticked", (await readChecked(attendanceBox)) === false);
expect("ticking it works", (await tick(attendanceBox, true)) === "set");
expect("the visibility button is clicked", (await click("Save visibility")) === "clicked");
await sleep(1800);

await goto(recordUrl);
expect("the attendance box is still ticked after a reload", (await readChecked(attendanceBox)) === true);
const afterVisibility = await profiles.peekProfileAdminView(subject.id);
expect("the server reads attendance as approved", afterVisibility?.visibility.attendance === true);

// ---------------------------------------------------------------- publish, then revoke

const badgeBeforePublish = await rowBadge();
expect(`the record starts unpublished (saw "${badgeBeforePublish}")`,
  /Not published|Not started|Draft/i.test(badgeBeforePublish));
expect("Publish profile is clicked", (await click("Publish profile")) === "clicked");
await sleep(2000);

await goto(recordUrl);
const link = await shareLinkState();
expect("the panel now shows a share address", link.present && link.length > 30);
expect("the panel offers to copy it", link.hasCopy);
expect("the badge reads Public", /Public/i.test(await rowBadge()));

const published = await profiles.peekProfileAdminView(subject.id);
expect("the server says the profile is published", published?.status === "published");

// The address is the one the panel showed the admin, not one the script rebuilt.
const sharedUrl = link.url;
if (typeof sharedUrl !== "string") throw new Error("the panel never produced a share address");
const visitor = await fetch(`${BASE}${new URL(sharedUrl).pathname}`, { redirect: "manual" });
expect("the address the panel shows opens for a visitor", visitor.status === 200);

expect("Revoke link is clicked", (await click("Revoke link")) === "clicked");
expect("the confirm sheet opens", (await click("Revoke link", true)) === "clicked");
await sleep(2000);

await goto(recordUrl);
const badgeAfterRevoke = await rowBadge();
expect(`the badge reads revoked (saw "${badgeAfterRevoke}")`, /Revoked|Not published/i.test(badgeAfterRevoke));
const revoked = await profiles.peekProfileAdminView(subject.id);
expect("the server closed the link", revoked !== null && revoked.link.state !== "live");

const afterRevoke = await fetch(`${BASE}${new URL(sharedUrl).pathname}`, { redirect: "manual" });
expect("the old address no longer opens", (await afterRevoke.text()).includes("no longer opens"));

// ---------------------------------------------------------------- teardown

// The suite deliberately revoked a real profile through the UI; the helper republishes it and
// reports the new address rather than leaving the person's public page closed.
const notes = await restorePublicState(initialState, admin.id);
for (const note of notes) console.log(`  note: ${note}`);
if (probeSession) {
  await getDb().delete(attendanceSessions).where(eq(attendanceSessions.id, probeSession.id));
  console.log("  note: the probe attendance row was removed again");
}

chrome.kill();
socket.close();

console.log("");
if (problems.length > 0) {
  console.log(`CLICK-THROUGH CHECKS FAILED (${problems.length}):`);
  for (const problem of problems) console.log(` - ${problem}`);
  process.exit(1);
}
console.log("CLICK-THROUGH CHECKS PASSED");
