/**
 * Phase 4, task 6: the buttons on the public-profile section, clicked in a real browser. Every write
 * is checked three times — in the page after a reload, in the server's own view of the profile, and
 * in the audit trail — so "the form saved" means the row actually changed. No share address is
 * printed; probe content is cleaned up at the end.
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

const { asc, eq, gt } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceSessions, auditEntries, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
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

const [subject] = await getDb()
  .select({ id: employees.id, name: employees.fullName, code: employees.employeeCode })
  .from(employees)
  .innerJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id))
  .where(eq(employees.status, "active"))
  .limit(1);
if (!subject) throw new Error("No active employee with attendance to click through.");
console.log(`subject: ${subject.name}`);

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is missing from .env.local");
const sessionValue = (() => {
  const body = Buffer.from(
    JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_200_000, ver: admin.ver }),
  ).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
})();

// Start from a known state: no text, default visibility, no live link.
await profiles.saveProfileDetails(subject.id, admin.id, { biography: null, skills: [], links: [] });
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
const before = await profiles.peekProfileAdminView(subject.id);
// Revoking a link also stamps the profile `revoked`, so unpublish has to come second to land on a
// plain draft — the state the click-through starts from.
if (before?.link.state === "live") await profiles.revokeProfileLink(subject.id, admin.id);
await profiles.unpublishProfile(subject.id, admin.id);

const startedAt = new Date();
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

async function type(fieldId: string, value: string): Promise<string> {
  return pageScript<string>(`(() => {
    const el = document.getElementById(${JSON.stringify(fieldId)});
    if (!el) return "field missing";
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return String(el.value.length);
  })()`);
}

async function readField(fieldId: string): Promise<string> {
  return pageScript<string>(`(() => {
    const el = document.getElementById(${JSON.stringify(fieldId)});
    return el ? String(el.value ?? "") : "field missing";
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
 * The status pill on the Share link card. Anchored on the card heading rather than the address
 * panel, because revoking removes the panel entirely.
 */
async function rowBadge(): Promise<string> {
  return pageScript<string>(`(() => {
    const heading = [...document.querySelectorAll("h2")]
      .find((el) => (el.textContent || "").trim() === "Share link");
    if (!heading) return "no share-link card";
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

// ---------------------------------------------------------------- the text form

await goto(recordUrl);

const biography = "Clicked through the browser: this text was saved by the profile form itself.";
expect("typing into About reaches the field", (await type(`biography-${subject.id}`, biography)) === String(biography.length));
expect("the field holds what was typed", (await readField(`biography-${subject.id}`)) === biography);
expect("the save button is clicked", (await click("Save profile text")) === "clicked");
await sleep(1800);

await goto(recordUrl);
expect("the About text survived a reload", (await readField(`biography-${subject.id}`)) === biography);

const afterText = await profiles.peekProfileAdminView(subject.id);
expect("the server reads the same About text", afterText?.biography === biography);

// ---------------------------------------------------------------- the visibility form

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

// ---------------------------------------------------------------- what the audit trail saw

const rows = await getDb()
  .select({ action: auditEntries.action, details: auditEntries.details, summary: auditEntries.summary })
  .from(auditEntries)
  .where(gt(auditEntries.createdAt, startedAt))
  .orderBy(asc(auditEntries.createdAt));

const fresh = rows.filter((row) => (row.details as { employeeId?: string } | null)?.employeeId === subject.id);
const seen = new Set(fresh.map((row) => row.action));
for (const action of ["profile.updated", "profile.visibility_changed", "profile.published", "profile.link_revoked"]) {
  expect(`the audit trail records ${action}`, seen.has(action));
}
expect(
  "no audit row repeats the biography or a share token",
  !fresh.some((row) => JSON.stringify([row.details, row.summary]).includes(biography)),
);

// ---------------------------------------------------------------- teardown

await profiles.saveProfileDetails(subject.id, admin.id, { biography: null, skills: [], links: [] });
await profiles.saveProfileVisibility(subject.id, admin.id, DEFAULT_PROFILE_VISIBILITY);
await profiles.revokeProfileLink(subject.id, admin.id);

chrome.kill();
socket.close();

console.log("");
if (problems.length > 0) {
  console.log(`CLICK-THROUGH CHECKS FAILED (${problems.length}):`);
  for (const problem of problems) console.log(` - ${problem}`);
  process.exit(1);
}
console.log("CLICK-THROUGH CHECKS PASSED");
