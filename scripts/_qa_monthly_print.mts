/**
 * The register as it comes out of a printer.
 *
 * Thirty-one columns inside a scrolling box is the one place where a screen and a page disagree, so
 * this suite loads the report in emulated print media, measures what the stylesheet actually did to
 * it, and writes a real PDF into `.qa/render`. The fixture days belong to `_test_monthly_record.mts`
 * — a historical February nobody codes in — and are written here through the same check-in path and
 * removed again at the end, so the page has live times on it to print.
 *
 * One browser suite at a time: it opens its own debug port and hijacks any sweep already using it.
 *
 *   npm run build && npx next start -p 3122
 *   APP_URL=http://localhost:3122 NODE_OPTIONS="--conditions=react-server" \
 *     npx tsx scripts/_qa_monthly_print.mts
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

loadEnv({ path: ".env.local" });
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DEBUG_PORT = 9341;
const OUT_DIR = ".qa/render";
const RECORD = `${BASE}/dashboard/reports/employees-monthly-record`;
const PERIOD = "?year=2020&month=2";
// A4 landscape at 96 dpi: what the stylesheet's `@page size` promises the browser.
const PAGE_WIDTH = 1122;
const PAGE_HEIGHT = 794;

const FIXTURE_DAYS = ["2020-02-05", "2020-02-06", "2020-02-07"];

const { createHmac } = await import("node:crypto");
const { asc, eq, inArray } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceEvents, attendanceSessions, employees } = await import("@/db/schema");
const { getSettings } = await import("@/server/queries/settings");
const { markCheckIn, markCheckOut } = await import("@/server/attendance");

const problems: string[] = [];
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) problems.push(label);
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---------------------------------------------------------------- arrange

const settings = await getSettings();
const [admin] = await getDb()
  .select({ id: admins.id, ver: admins.sessionVersion })
  .from(admins)
  .orderBy(asc(admins.createdAt))
  .limit(1);
const staff = await getDb()
  .select({ id: employees.id, code: employees.employeeCode })
  .from(employees)
  .where(eq(employees.status, "active"))
  .orderBy(employees.employeeCode)
  .limit(2);
if (!admin || staff.length < 2) throw new Error("Need an admin and two active employees.");

const strays = await getDb()
  .select({ id: attendanceSessions.id })
  .from(attendanceSessions)
  .where(inArray(attendanceSessions.workDate, FIXTURE_DAYS));
if (strays.length > 0) {
  const ids = strays.map((row) => row.id);
  await getDb().delete(attendanceEvents).where(inArray(attendanceEvents.sessionId, ids));
  await getDb().delete(attendanceSessions).where(inArray(attendanceSessions.id, ids));
}

const written: string[] = [];
try {
  const punched = Date.parse("2020-02-05T04:00:00Z");
  const first = await markCheckIn({
    employeeId: staff[0]!.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-05",
    occurredAt: new Date(punched),
    source: "manual",
  });
  written.push(first.session!.sessionId);
  await markCheckOut({
    sessionId: first.session!.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: new Date(punched + 7 * 60 * 60_000),
  });

  // Filed on the 6th, stamped past midnight into the 7th: the printed sheet must agree with the row.
  const second = await markCheckIn({
    employeeId: staff[1]!.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-06",
    occurredAt: new Date("2020-02-06T20:30:00Z"),
    source: "manual",
  });
  written.push(second.session!.sessionId);
  await markCheckOut({
    sessionId: second.session!.sessionId,
    settings,
    adminId: admin.id,
    occurredAt: new Date("2020-02-06T21:45:00Z"),
  });

  const open = await markCheckIn({
    employeeId: staff[0]!.id,
    settings,
    adminId: admin.id,
    workDate: "2020-02-07",
    occurredAt: new Date("2020-02-07T04:20:00Z"),
    source: "manual",
  });
  written.push(open.session!.sessionId);
  console.log(`fixture  ${written.length} sessions written on ${FIXTURE_DAYS.join(", ")}`);

  await run();
} finally {
  if (written.length > 0) {
    await getDb().delete(attendanceEvents).where(inArray(attendanceEvents.sessionId, written));
    await getDb().delete(attendanceSessions).where(inArray(attendanceSessions.id, written));
    console.log(`cleanup  ${written.length} fixture session(s) removed`);
  }
}

// ---------------------------------------------------------------- the browser

async function portAnswers(port: number) {
  try {
    return (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

async function run() {
  const deadline = Date.now() + 120_000;
  while (await portAnswers(DEBUG_PORT)) {
    if (Date.now() > deadline) {
      throw new Error(`Debug port ${DEBUG_PORT} still answers: another sweep owns that browser.`);
    }
    console.log(`waiting for debug port ${DEBUG_PORT} to free…`);
    await sleep(5000);
  }

  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    `--user-data-dir=${process.cwd()}/.qa/chrome-print`,
    "about:blank",
  ]);

  let socket: WebSocket | null = null;
  try {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const list = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()) as {
          type: string;
          webSocketDebuggerUrl: string;
        }[];
        const page = list.find((target) => target.type === "page");
        if (page) {
          socket = new WebSocket(page.webSocketDebuggerUrl);
          break;
        }
      } catch {
        // the debugging port is not up yet
      }
      await sleep(500);
    }
    if (!socket) throw new Error("Chrome never opened a debuggable page.");
    await new Promise((done, fail) => {
      socket!.onopen = done;
      socket!.onerror = () => fail(new Error("CDP socket failed."));
    });

    let nextId = 0;
    const replies = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    const loaders: (() => void)[] = [];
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

    const command = <T,>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      const id = ++nextId;
      return new Promise<T>((resolve, reject) => {
        replies.set(id, { resolve: resolve as (value: unknown) => void, reject });
        socket!.send(JSON.stringify({ id, method, params }));
      });
    };
    const evaluate = async <T,>(fn: string): Promise<T> => {
      const out = await command<{ result?: { value?: T } }>("Runtime.evaluate", {
        expression: `(${fn})()`,
        returnByValue: true,
        awaitPromise: true,
      });
      return out.result?.value as T;
    };

    await command("Page.enable");
    await command("Runtime.enable");
    await command("Network.enable");

    const cookieBody = Buffer.from(
      JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_200_000, ver: admin.ver }),
    ).toString("base64url");
    await command("Network.setCookie", {
      name: "sv_session",
      value: `${cookieBody}.${createHmac("sha256", process.env.AUTH_SECRET!).update(cookieBody).digest("base64url")}`,
      url: BASE,
      path: "/",
    });

    await mkdir(OUT_DIR, { recursive: true });

    for (const view of ["in", "out"] as const) {
      const url = `${RECORD}${PERIOD}${view === "out" ? "&view=out" : ""}`;

      await command("Emulation.setEmulatedMedia", { media: "print" });
      await command("Emulation.setDeviceMetricsOverride", {
        width: PAGE_WIDTH,
        height: PAGE_HEIGHT,
        deviceScaleFactor: 1,
        mobile: false,
      });

      const loaded = new Promise<void>((done) => loaders.push(done));
      await command("Page.navigate", { url });
      await Promise.race([loaded, sleep(25000)]);
      await sleep(1500);

      const measured = await evaluate<{
        days: number;
        tableWidth: number;
        scrollOverflow: string;
        scrollMaxHeight: string;
        headerPosition: string;
        chromeVisible: boolean;
        controlsVisible: boolean;
        titleVisible: boolean;
        times: string[];
      }>(` () => {
        const table = document.querySelector('[data-record-table]');
        const scroller = document.querySelector('[data-record-scroll]');
        const header = table?.querySelector('thead th:nth-child(3)');
        const style = (node) => (node ? getComputedStyle(node) : null);
        const chromeHidden = [...document.querySelectorAll('[data-app-chrome]')].every(
          (node) => style(node)?.display === 'none',
        );
        const controlsHidden = [...document.querySelectorAll('.no-print')].every(
          (node) => style(node)?.display === 'none',
        );
        const title = [...document.querySelectorAll('*')].find(
          (node) => node.children.length === 0 && /Daily Employees Attendance Record/i.test(node.textContent || ''),
        );
        return {
          days: table ? table.querySelectorAll('thead th[data-day]').length : 0,
          tableWidth: table ? Math.round(table.getBoundingClientRect().width) : 0,
          scrollOverflow: style(scroller)?.overflow ?? '',
          scrollMaxHeight: style(scroller)?.maxHeight ?? '',
          headerPosition: style(header)?.position ?? '',
          chromeVisible: !chromeHidden,
          controlsVisible: !controlsHidden,
          titleVisible: Boolean(title && style(title)?.display !== 'none'),
          times: [...(table?.querySelectorAll('tbody td button') ?? [])].map((node) => node.textContent?.trim().slice(0, 5) ?? ''),
        };
      }`);

      console.log(`\n${view.toUpperCase()} view, ${PAGE_WIDTH}x${PAGE_HEIGHT} print media:`);
      console.table(measured);

      check(`${view}: all 29 February dates are on the sheet`, measured.days === 29, `${measured.days} columns`);
      check(
        `${view}: the whole table fits the page rather than the scrolled viewport`,
        measured.tableWidth > 0 && measured.tableWidth <= PAGE_WIDTH,
        `${measured.tableWidth}px wide`,
      );
      check(
        `${view}: the scroll box is released for the page`,
        measured.scrollOverflow === "visible" && measured.scrollMaxHeight === "none",
        `overflow ${measured.scrollOverflow}, max-height ${measured.scrollMaxHeight}`,
      );
      check(`${view}: the sticky header is un-pinned`, measured.headerPosition === "static", measured.headerPosition);
      check(`${view}: the app chrome is hidden`, measured.chromeVisible === false);
      check(`${view}: the filters and buttons are hidden`, measured.controlsVisible === false);
      check(`${view}: the register keeps its own title`, measured.titleVisible);
      check(
        `${view}: recorded times are printed, not invented`,
        (view === "in" ? measured.times.length === 3 : measured.times.length === 2),
        `${measured.times.length} cells: ${measured.times.join(" ")}`,
      );

      const shot = await command<{ data: string }>("Page.captureScreenshot", {
        captureBeyondViewport: true,
        format: "png",
      });
      const shotTarget = `${OUT_DIR}/monthly-record-${view}-print.png`;
      await writeFile(shotTarget, Buffer.from(shot.data, "base64"));
      console.log(`saved  ${shotTarget}`);

      const pdf = await command<{ data: string }>("Page.printToPDF", {
        landscape: true,
        paperWidth: 11.69,
        paperHeight: 8.27,
        marginTop: 0.3,
        marginBottom: 0.3,
        marginLeft: 0.4,
        marginRight: 0.4,
        printBackground: true,
        preferCSSPageSize: true,
      });
      const target = `${OUT_DIR}/monthly-record-${view}.pdf`;
      await writeFile(target, Buffer.from(pdf.data, "base64"));
      const pages = (Buffer.from(pdf.data, "base64").toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? [])
        .length;
      check(`${view}: a PDF was produced`, pdf.data.length > 2000, `${pdf.data.length} base64 bytes`);
      console.log(`saved  ${target} — ${pages} page(s)`);
    }

    await command("Emulation.clearDeviceMetricsOverride");
    await command("Emulation.setEmulatedMedia", { media: "" });
  } finally {
    socket?.close();
    chrome.kill();
    await sleep(500);
  }
}

if (problems.length) {
  console.error("\nMONTHLY RECORD PRINT CHECKS FAILED");
  for (const line of problems) console.error(" -", line);
  process.exit(1);
}
console.log("\nMONTHLY RECORD PRINT CHECKS PASSED");
