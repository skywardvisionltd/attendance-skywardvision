/**
 * The owner-requested pass, clicked in a real browser: the reports charts that answer a hover, the
 * four password-gated destructive controls, the readable-address editor, the public password gate
 * and the 404 screen.
 *
 * Nothing here destroys anything. Every destructive control is opened, read, and cancelled, and the
 * rows it would have taken are counted before and after to prove the cancellation held. Share
 * addresses are read out of the page and handed straight back to the browser, never printed.
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir } from "node:fs/promises";

loadEnv({ path: ".env.local" });
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DEBUG_PORT = 9355;

const { asc, eq, sql } = await import("drizzle-orm");
const { executeRows, getDb } = await import("@/db/client");
const { admins, attendanceSessions, departments, employees } = await import("@/db/schema");
const { countAttendanceBetween } = await import("@/server/deletion");
const profiles = await import("@/server/profiles");
const { capturePublicState, restorePublicState } = await import("./_qa_state");
const { UNTITLED_DEPARTMENT } = await import("@/lib/department-label");
const { firstOfMonth } = await import("@/lib/date-range");
const { companyDayOf } = await import("@/lib/time");
const { getSettings } = await import("@/server/queries");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const problems: string[] = [];
function expect(label: string, ok: boolean) {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}`);
  if (!ok) problems.push(label);
}

// ---------------------------------------------------------------- subjects

const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
if (!admin) throw new Error("No administrator in the database.");

const [attended] = await getDb()
  .select({ id: employees.id, name: employees.fullName })
  .from(employees)
  .innerJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id))
  .where(eq(employees.status, "active"))
  .limit(1);

/**
 * The delete dialogs report how many recorded days they would clear, so on a branch where nothing has
 * been scanned the pass would be clicking through empty numbers. One complete session on today's
 * company date is written here and deleted at teardown; the run only ever cancels its deletes, so the
 * row is still there at the end to be counted and then removed.
 */
const [active] = attended
  ? []
  : await getDb()
      .select({ id: employees.id, name: employees.fullName })
      .from(employees)
      .where(eq(employees.status, "active"))
      .limit(1);
const subject = attended ?? active;
if (!subject) throw new Error("No active employee to walk the destructive dialogs with.");

const [department] = await getDb()
  .select({ id: departments.id, name: departments.name })
  .from(departments)
  .orderBy(asc(departments.createdAt))
  .limit(1);

const secret = process.env.AUTH_SECRET;
if (!secret) throw new Error("AUTH_SECRET is missing from .env.local");
const sessionValue = (() => {
  const body = Buffer.from(
    JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_800_000, ver: admin.ver }),
  ).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
})();

const initialState = await capturePublicState(subject.id);

// The reports screen opens on the month in progress; the same window is counted from the database so
// the number in the delete dialog can be checked against what the delete would actually remove.
const companyZone = (await getSettings()).timezone;
const today = companyDayOf(companyZone, new Date());
const rangeFrom = firstOfMonth(today);

let probeSession: { id: string } | null = null;
if (!attended) {
  const [row] = await executeRows<{ id: string }>(sql`
    INSERT INTO "attendance_sessions" (
      "employee_id", "work_date", "check_in_at", "check_out_at", "duration_seconds", "status", "source"
    )
    VALUES (
      ${subject.id}::uuid, ${today}::date,
      ${today}::timestamptz + interval '9 hours',
      ${today}::timestamptz + interval '17 hours',
      28800, 'complete', 'manual'
    )
    RETURNING "id"
  `);
  probeSession = row ?? null;
  if (!probeSession) throw new Error("The probe attendance row could not be written.");
}

async function countInRange() {
  return countAttendanceBetween(rangeFrom, today);
}

// A published profile with a readable address is what the gate test needs.
await profiles.ensureProfile(subject.id);
if ((await profiles.peekProfileAdminView(subject.id))?.status !== "published") {
  await profiles.publishProfile(subject.id);
}

// ---------------------------------------------------------------- chrome over cdp

await mkdir(".qa/render", { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  `--user-data-dir=${process.cwd()}/.qa/chrome-owner`,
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
  if (out.exceptionDetails) {
    const detail = (out.exceptionDetails as { exception?: { description?: string } }).exception?.description;
    throw new Error(
      `page script failed: ${out.exceptionDetails.text}${detail ? ` — ${detail}` : ""} :: ${expression.slice(0, 400)}`,
    );
  }
  return out.result?.value as T;
}

async function goto(url: string) {
  const settled = new Promise<"load" | "timeout">((done) => {
    loaders.push(() => done("load"));
    setTimeout(() => done("timeout"), 60_000);
  });
  await command("Page.navigate", { url });
  if ((await settled) === "timeout") throw new Error(`the page never reported a load event: ${url}`);
  await sleep(1500);
}

/** Click a control by the words on it, outside any dialog. */
async function click(text: string): Promise<string> {
  return pageScript<string>(`(() => {
    const hit = [...document.querySelectorAll("button, a")]
      .filter((b) => !b.closest("dialog"))
      .find((b) => (b.textContent || "").includes(${JSON.stringify(text)}));
    if (!hit) return "control missing";
    hit.click();
    return "clicked";
  })()`);
}

/** Open a row's ⋯ menu by its accessible name, then click one of its items. */
async function clickMenuItem(menuLabel: string, itemText: string): Promise<string> {
  const opened = await pageScript<string>(`(() => {
    const trigger = [...document.querySelectorAll("button[aria-haspopup='menu']")]
      .find((b) => (b.getAttribute("aria-label") || "").includes(${JSON.stringify(menuLabel)}));
    if (!trigger) return "menu missing";
    trigger.click();
    return "opened";
  })()`);
  if (opened !== "opened") return opened;
  await sleep(400);
  return pageScript<string>(`(() => {
    const panel = document.querySelector("[role='menu']");
    if (!panel) return "panel never opened";
    const hit = [...panel.querySelectorAll("button")].find((b) =>
      (b.textContent || "").includes(${JSON.stringify(itemText)}));
    if (!hit) return "item missing";
    hit.click();
    return "clicked";
  })()`);
}

async function dialogText(): Promise<string> {
  return pageScript<string>(`(() => {
    const sheet = document.querySelector("dialog[open]");
    return sheet ? (sheet.textContent || "") : "";
  })()`);
}

/** Prove a required input is inside the open dialog, without touching its value. */
async function dialogField(id: string): Promise<boolean> {
  return pageScript<boolean>(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    return Boolean(el && el.closest("dialog"));
  })()`);
}

async function closeDialog(): Promise<string> {
  const out = await pageScript<string>(`(() => {
    const sheet = document.querySelector("dialog[open]");
    if (!sheet) return "no dialog";
    const hit = [...sheet.querySelectorAll("button")].find((b) =>
      ["Cancel", "Close"].includes((b.textContent || "").trim()));
    if (!hit) return "no cancel";
    hit.click();
    return "cancelled";
  })()`);
  await sleep(600);
  return out;
}

async function dialogClosed(): Promise<boolean> {
  return pageScript<boolean>("!document.querySelector('dialog[open]')");
}

/**
 * Hover or focus one chart bar and report what the card that opened says, alongside the name the
 * bar itself carries. The two must agree — that is the whole point of the tooltip.
 */
async function readChart(index: number, mode: "hover" | "focus"): Promise<{
  bars: number;
  label: string;
  tip: string;
}> {
  return pageScript(`(() => {
    const bars = [...document.querySelectorAll('[role="img"][tabindex="0"]')];
    const bar = bars[${index}];
    if (!bar) return { bars: bars.length, label: "", tip: "" };
    const mode = ${JSON.stringify(mode)};
    if (mode === "focus") bar.focus();
    const surface = mode === "hover" ? bar.parentElement : bar;
    if (surface) {
      for (const type of ["pointerover", "mouseover"]) {
        surface.dispatchEvent(new MouseEvent(type, { bubbles: true }));
      }
    }
    const card = bar.querySelector("dl") ?? bar.parentElement?.querySelector("dl");
    return {
      bars: bars.length,
      label: bar.getAttribute("aria-label") || "",
      tip: card ? (card.parentElement?.textContent || "") : "",
    };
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

// ---------------------------------------------------------------- the 404 screen

await goto(`${BASE}/zz-no-such-address-anywhere`);
const notFound = await pageScript<string>(`(() => {
  const h1 = document.querySelector("h1");
  return h1 ? (h1.textContent || "") : "";
})()`);
expect("a mistyped address answers the 404 headline", notFound.includes("404 — page not found"));
expect("and says nothing was changed", (await pageScript<string>("document.body.innerText")).includes("Nothing was changed"));
expect("the 404 offers the directory", (await click("Employee directory")) === "clicked");

// ---------------------------------------------------------------- the charts answer a pointer

await goto(`${BASE}/dashboard/reports`);
const hovered = await readChart(1, "hover");
await sleep(500);
const afterHover = await readChart(1, "hover");
expect("the reports charts draw readable bars", hovered.bars > 3);
expect("hovering a bar opens its card", afterHover.tip.length > 0);
expect(
  "and the card repeats the bar's own figures",
  ["Employee days", "Check-ins"].every((line) => afterHover.tip.includes(line)) &&
    afterHover.label.includes("Employee days"),
);
await readChart(3, "focus");
await sleep(500);
const afterFocus = await readChart(3, "focus");
expect("tabbing to a bar opens its own card", afterFocus.tip.length > 0);
expect(
  "one card at a time, so the hovered one closed",
  (await pageScript<number>("document.querySelectorAll('[role=img] dl').length")) === 1,
);

// ---------------------------------------------------------------- deleting a reports window

const beforeRange = await countInRange();
expect("the month in progress has attendance to delete", beforeRange > 0);
const deleteButton = await pageScript<string>(`(() => {
  const hit = [...document.querySelectorAll("button")].find((b) =>
    (b.textContent || "").includes("Delete this data"));
  if (!hit) return "control missing";
  if (hit.disabled) return "disabled";
  hit.click();
  return "clicked";
})()`);
expect("the reports screen offers a delete control", deleteButton === "clicked");
await sleep(700);

const rangeDialog = await dialogText();
expect("its dialog names the range", rangeDialog.includes("Delete attendance in this range?"));
expect("and states the count the database holds", rangeDialog.includes(`${beforeRange}`));
expect("and admits it clears every employee", rangeDialog.includes("every employee"));
expect("it asks for the password before anything goes", await dialogField("report-delete-password"));
expect("cancel closes it", (await closeDialog()) === "cancelled");
expect("the dialog is gone", await dialogClosed());
expect("and not one row went", (await countInRange()) === beforeRange);

// ---------------------------------------------------------------- deleting an employee

await goto(`${BASE}/dashboard/employees/${subject.id}`);
expect("the employee record offers a delete", (await clickMenuItem(`Actions for ${subject.name}`, "Delete employee")) === "clicked");
await sleep(700);
const employeeDialog = await dialogText();
expect("its dialog says the history goes with them", employeeDialog.includes("Delete this employee permanently?"));
expect("and that there is no archive to restore from", employeeDialog.includes("no archive"));
expect("it asks for the name as well as the password", await dialogField(`confirm-name-${subject.id}`));
expect("and the password too", await dialogField(`confirm-password-${subject.id}`));
expect("cancel closes the employee delete", (await closeDialog()) === "cancelled");
expect("the person is still on the roster", (await getDb().select({ id: employees.id }).from(employees).where(eq(employees.id, subject.id)).limit(1)).length === 1);

// ---------------------------------------------------------------- the readable address editor

const addressField = await pageScript<{ present: boolean; prefix: string; hint: string }>(`(() => {
  const input = document.getElementById("address-${subject.id}");
  const form = input ? input.closest("form") : null;
  return {
    present: Boolean(input),
    prefix: form ? (form.querySelector("span")?.textContent || "") : "",
    hint: form ? (form.textContent || "") : "",
  };
})()`);
expect("the profile carries an address editor", addressField.present);
expect("it shows the /employee/ half as fixed text", addressField.prefix.includes("/employee/"));
expect("and promises the old address forwards", addressField.hint.includes("forwards here"));

// ---------------------------------------------------------------- deleting a department

if (department) {
  await goto(`${BASE}/dashboard/departments`);
  const opened = await clickMenuItem(`Actions for ${department.name}`, "Delete department");
  expect("a department offers deletion", opened === "clicked");
  await sleep(700);
  const departmentDialog = await dialogText();
  expect(`its dialog names ${department.name}`, departmentDialog.includes(`Delete ${department.name}?`));
  expect("and promises the people survive as Untitled", departmentDialog.includes(UNTITLED_DEPARTMENT));
  expect("it asks for the password", await dialogField(`delete-department-${department.id}`));
  expect("cancel closes the department delete", (await closeDialog()) === "cancelled");
  const stillThere = await getDb()
    .select({ id: departments.id })
    .from(departments)
    .where(eq(departments.id, department.id))
    .limit(1);
  expect("the department is still there", stillThere.length === 1);
} else {
  expect("a department exists to test", false);
}

// ---------------------------------------------------------------- resetting the site

await goto(`${BASE}/dashboard/settings`);
// `innerText` follows the card's uppercase styling, so the comparison is made case-insensitively.
const settingsText = (
  await pageScript<string>("(document.body.innerText || \"\").replace(/\\s+/g, \" \")")
).toLowerCase();
expect("settings carries a reset card", settingsText.includes("reset the site"));
expect("and counts what would go", settingsText.includes("counted in the database right now"));
expect("naming the attendance rows among them", settingsText.includes("attendance days"));
expect("the reset control is clicked", (await click("Reset the site")) === "clicked");
await sleep(700);
const resetDialog = await dialogText();
expect("its dialog names the whole site", resetDialog.includes("Reset the entire site?"));
expect("and asks for the word RESET", resetDialog.includes("RESET"));
expect("it asks for the password", await dialogField("reset-password"));
expect("cancel closes the reset", (await closeDialog()) === "cancelled");
const peopleAfterCancel = await getDb().select({ id: employees.id }).from(employees);
expect("the roster survived the cancellation", peopleAfterCancel.length > 0);

// ---------------------------------------------------------------- the public password gate

await profiles.setProfilePassword(subject.id, admin.id, "probe-owner-gate");
await goto(`${BASE}/dashboard/employees/${subject.id}`);
const addressPanel = await pageScript<string | null>(`(() => {
  const panel = document.querySelector("[data-share-link]");
  const input = panel ? panel.querySelector("input") : null;
  return input && input.value ? String(input.value) : null;
})()`);
if (typeof addressPanel !== "string") throw new Error("the record never showed a readable address");

await goto(`${BASE}${new URL(addressPanel).pathname}`);
const gated = await pageScript<string>("document.body.innerText");
expect("the gated profile asks for a password", gated.includes("This profile is password protected"));
expect("with a password field", await pageScript<boolean>("Boolean(document.getElementById('share-password'))"));
expect("and does not name the person behind it", !gated.includes(subject.name));

const unlocked = await pageScript<string>(`(() => {
  const input = document.getElementById("share-password");
  if (!input) return "no field";
  input.value = "probe-owner-gate";
  const form = input.closest("form");
  if (!form) return "no form";
  form.requestSubmit();
  return "submitted";
})()`);
expect("the gate accepts what the admin set", unlocked === "submitted");
await sleep(2500);
const openedProfile = await pageScript<string>("document.body.innerText");
expect("and the profile opens for the right password", openedProfile.includes(subject.name));

// ---------------------------------------------------------------- teardown

await goto(`${BASE}/dashboard/reports`);
expect("the reports window is exactly as it was", (await countInRange()) === beforeRange);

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
  console.log(`OWNER PASS CHECKS FAILED (${problems.length}):`);
  for (const problem of problems) console.log(` - ${problem}`);
  process.exit(1);
}
console.log("OWNER PASS CHECKS PASSED");
