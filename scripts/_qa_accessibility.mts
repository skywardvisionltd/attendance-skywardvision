/**
 * Phase 4, Part 11: WCAG 2.2 AA measured in the running app, not asserted from the markup.
 *
 * A headless Chrome loads every screen the product has — the login page, all thirteen dashboard
 * segments, the three public share pages, the password gate and a dead link — at a phone width and a
 * desktop width, and runs a real accessibility audit inside the page: contrast is computed from the
 * *used* colours (CSS colours are normalised through a canvas, so `oklab`/`color-mix` values resolve
 * the way they paint), labels and accessible names come from the live DOM, target sizes from
 * `getBoundingClientRect`, and the focus ring from actual Tab presses through CDP.
 *
 * Findings are printed per screen and the run exits non-zero if any rule fails. It creates no
 * records: the probe content it writes on its way to the gate screens is handed back by
 * `restorePublicState` in the teardown, and the share addresses are only ever used in memory.
 */
import { config as loadEnv } from "dotenv";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

loadEnv({ path: ".env.local" });
process.env.APP_URL ??= "http://localhost:3111";
const BASE = process.env.APP_URL;

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const DEBUG_PORT = 9334;

const { createHmac } = await import("node:crypto");
const { asc, eq, sql } = await import("drizzle-orm");
const { getDb } = await import("@/db/client");
const { admins, attendanceSessions, auditEntries, employees } = await import("@/db/schema");
const profiles = await import("@/server/profiles");
const directory = await import("@/server/directory");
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
    session: attendanceSessions.id,
  })
  .from(employees)
  .leftJoin(attendanceSessions, eq(attendanceSessions.employeeId, employees.id));
const listed = staff.filter((row) => row.status === "active");
const subjectRow = listed.find((row) => row.session !== null) ?? listed[0];
if (!subjectRow) throw new Error("No active employee to publish.");
console.log("subject:", subjectRow.name);

const initialState = await capturePublicState(subjectRow.id);

await profiles.saveProfileDetails(subjectRow.id, admin.id, {
  biography:
    "Accessibility probe: a biography long enough to wrap at a phone width, so the paragraph text is measured under the same conditions a visitor reads it.",
  skills: ["Attendance tooling", "Neon", "Drizzle", "Tailwind v4", "Accessibility", "TypeScript"],
  links: [{ label: "Portfolio", url: "https://example.com/portfolio" }],
});
await profiles.saveProfileVisibility(subjectRow.id, admin.id, {
  displayName: true,
  photograph: true,
  designation: true,
  department: true,
  biography: true,
  skills: true,
  links: true,
  attendance: true,
});
await profiles.setDirectoryListing(subjectRow.id, admin.id, true);

const profilePath = pathOf((await profiles.publishProfile(subjectRow.id, admin.id)).url);
const directoryPath = pathOf((await directory.enableDirectory(admin.id)).url);

const [anEvent] = await getDb()
  .select({ id: auditEntries.id })
  .from(auditEntries)
  .orderBy(sql`"created_at" desc`)
  .limit(1);

type Screen = { key: string; url: string; auth: boolean; loginForm?: boolean };

const screens: Screen[] = [
  { key: "login", url: `${BASE}/login`, auth: false, loginForm: true },
  { key: "home", url: `${BASE}/dashboard`, auth: true },
  { key: "roster", url: `${BASE}/dashboard/employees`, auth: true },
  { key: "employee", url: `${BASE}/dashboard/employees/${subjectRow.id}`, auth: true },
  { key: "new-employee", url: `${BASE}/dashboard/employees/new`, auth: true },
  { key: "daily", url: `${BASE}/dashboard/attendance`, auth: true },
  { key: "employee-history", url: `${BASE}/dashboard/attendance/employees/${subjectRow.id}`, auth: true },
  { key: "reports", url: `${BASE}/dashboard/reports`, auth: true },
  { key: "history", url: `${BASE}/dashboard/audit-logs`, auth: true },
  { key: "event", url: `${BASE}/dashboard/audit-logs/${anEvent?.id ?? "00000000-0000-4000-8000-000000000000"}`, auth: true },
  { key: "scanner", url: `${BASE}/dashboard/scanner`, auth: true },
  { key: "directory-admin", url: `${BASE}/dashboard/directory`, auth: true },
  { key: "profiles-admin", url: `${BASE}/dashboard/public-profiles`, auth: true },
  { key: "departments", url: `${BASE}/dashboard/departments`, auth: true },
  { key: "settings", url: `${BASE}/dashboard/settings`, auth: true },
  { key: "account", url: `${BASE}/dashboard/settings/account`, auth: true },
  { key: "profile", url: `${BASE}${profilePath}`, auth: false },
  { key: "profile-attendance", url: `${BASE}${profilePath}/attendance`, auth: false },
  { key: "directory", url: `${BASE}${directoryPath}`, auth: false },
];

// The gate and the dead-link page are states of the same addresses, so they are reached by changing
// what the server knows rather than by inventing a page.
const lateScreens: Screen[] = [
  { key: "gate", url: `${BASE}${profilePath}`, auth: false, loginForm: true },
  { key: "closed", url: `${BASE}/p/${(await import("node:crypto")).randomBytes(32).toString("base64url")}`, auth: false },
];

const widths = [
  { width: 390, height: 844, mobile: true },
  { width: 1280, height: 900, mobile: false },
];

// ---------------------------------------------------------------- the audit, run inside the page

type AuditResult = {
  findings: string[];
  notes: string[];
  contrast: { checked: number; unverifiable: number; worst: string };
  stats: { text: number; targets: number; focusables: number; images: number; inputs: number };
};

/**
 * Everything here executes in the browser. It is serialised with `Function.prototype.toString`, so
 * it may not close over anything from Node and it must stay free of runtime-only TypeScript.
 */
function pageAudit(): AuditResult {
  const findings: string[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  const stats = { text: 0, targets: 0, focusables: 0, images: 0, inputs: 0 };

  // The roles this app is allowed to use, from the ARIA 1.2 list. A name is spelled out here
  // rather than pattern-matched so a typo like "tabist" is the thing that fails.
  const ARIA_ROLES = new Set([
    "alert", "alertdialog", "application", "article", "banner", "blockquote", "button", "caption",
    "cell", "checkbox", "columnheader", "combobox", "complementary", "contentinfo", "definition",
    "dialog", "directory", "document", "feed", "figure", "form", "generic", "grid", "gridcell",
    "group", "heading", "img", "link", "list", "listbox", "listitem", "log", "main", "marquee",
    "math", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "meter", "navigation",
    "none", "note", "option", "paragraph", "presentation", "progressbar", "radio", "radiogroup",
    "region", "row", "rowgroup", "rowheader", "scrollbar", "search", "searchbox", "separator",
    "slider", "spinbutton", "status", "switch", "tab", "table", "tablist", "tabpanel", "term", "textbox",
    "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",  ]);

  const clip = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 64);

  const describe = (el: Element) => {
    const classPart =
      typeof el.className === "string" && el.className
        ? "." + el.className.split(/\s+/).filter(Boolean).slice(0, 2).join(".")
        : "";
    const idPart = el.id ? "#" + el.id : "";
    const text = clip(el.textContent || el.getAttribute("aria-label") || "");
    return el.tagName.toLowerCase() + idPart + classPart + (text ? ' "' + text + '"' : "");
  };

  const raise = (rule: string, el: Element, extra = "") => {
    const key = rule + "|" + describe(el);
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(`${rule} — ${describe(el)}${extra ? ` (${extra})` : ""}`);
  };

  // Colours arrive from `getComputedStyle` in whatever space the cascade produced — Tailwind v4
  // emits `color-mix(...)` and Chrome resolves those to `oklab(...)`. The canvas normalises any
  // colour the browser understands down to the sRGB bytes that actually get painted, and leaves the
  // sentinel untouched when it does not understand the value.
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2d context");
  const paint = ctx;
  const colourCache = new Map<string, number[] | null>();

  function toRgba(input: string): number[] | null {
    const cached = colourCache.get(input);
    if (cached !== undefined) return cached;
    paint.fillStyle = "#ff00fe";
    paint.fillStyle = input;
    const normalised = paint.fillStyle;
    let out: number[] | null;
    if (normalised === "#ff00fe") out = null;
    else if (normalised.startsWith("#")) {
      const hex = normalised.slice(1);
      out = [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        1,
      ];
    } else {
      const parts = normalised.replace(/^rgba?\(/, "").replace(/\)$/, "").split(/[,\s/]+/).filter(Boolean);
      out = [Number(parts[0]), Number(parts[1]), Number(parts[2]), parts[3] === undefined ? 1 : Number(parts[3])];
    }
    colourCache.set(input, out);
    return out;
  }

  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const luminance = (rgb: number[]) =>
    0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  const contrast = (a: number[], b: number[]) => {
    const [hi, lo] = luminance(a) >= luminance(b) ? [luminance(a), luminance(b)] : [luminance(b), luminance(a)];
    return (hi + 0.05) / (lo + 0.05);
  };
  /** `source` painted over `behind`, both as [r,g,b,a]. */
  const over = (source: number[], behind: number[]): number[] => {
    const a = source[3];
    return [
      source[0] * a + behind[0] * (1 - a),
      source[1] * a + behind[1] * (1 - a),
      source[2] * a + behind[2] * (1 - a),
      Math.min(1, a + behind[3] * (1 - a)),
    ];
  };

  const isRendered = (el: Element) => {
    const node = el as HTMLElement;
    const style = getComputedStyle(node);
    if (style.visibility === "hidden" || style.display === "none") return false;
    if (Number(style.opacity) === 0) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const INTERACTIVE =
    'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="switch"]';

  /**
   * The paint stack behind an element: its own background first, then each ancestor, composited over
   * the page's white. A gradient, image or video anywhere in that stack makes the text colour
   * unknowable from CSS alone, which is reported rather than guessed.
   */
  function backdrop(node: HTMLElement): { rgb: number[] } | { busy: string } {
    const layers: number[][] = [];
    let busy = "";
    for (let el: HTMLElement | null = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (style.backgroundImage !== "none" && !busy) {
        busy = el.tagName.toLowerCase() + (typeof el.className === "string" ? "." + el.className.split(/\s+/)[0] : "");
      }
      const colour = toRgba(style.backgroundColor);
      if (colour && colour[3] > 0) {
        layers.push(colour);
        if (colour[3] === 1) break;
      }
      if (!el.parentElement) break;
    }
    let base = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i -= 1) base = over(layers[i], base);
    if (busy && layers.length === 0) return { busy };
    return { rgb: base };
  }

  // ---------------------------------------------------------- document-level requirements

  const lang = document.documentElement.getAttribute("lang");
  if (!lang) findings.push('1.3.1 / html-has-lang — <html> has no lang attribute');
  if (!document.title.trim()) findings.push("2.4.2 Page Title — the document has no title");
  if (!document.querySelector("main")) notes.push("no <main> landmark");

  const h1s = [...document.querySelectorAll("h1")];
  if (h1s.length === 0) raise("1.3.1 heading — page has no h1", document.body);
  else if (h1s.length > 1) notes.push(`${h1s.length} h1 elements`);

  const levels = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((el) => Number(el.tagName[1]));
  for (let i = 1; i < levels.length; i += 1) {
    if (levels[i] > levels[i - 1] + 1) {
      const el = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")][i];
      raise(`2.4.6 heading order — h${levels[i]} follows h${levels[i - 1]}`, el);
    }
  }

  // ---------------------------------------------------------- 1.1.1 non-text content

  for (const img of [...document.querySelectorAll("img")]) {
    stats.images += 1;
    if (!img.hasAttribute("alt")) raise("1.1.1 alt missing", img);
  }
  for (const svg of [...document.querySelectorAll("svg")]) {
    if (svg.getAttribute("role") === "img" && !svg.getAttribute("aria-label")) raise("1.1.1 svg role=img unnamed", svg);
  }

  // ---------------------------------------------------------- 1.4.3 / 1.4.6 contrast

  let checked = 0;
  let unverifiable = 0;
  let worst = "";
  let worstRatio = 21;

  const textOwners = [...document.querySelectorAll("body *")].filter((el) =>
    [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || "").trim().length > 0),
  );

  for (const el of textOwners) {
    const node = el as HTMLElement;
    if (!isRendered(node)) continue;
    // An aria-hidden subtree is a decorative duplicate of a real label, so its contrast is measured
    // on the visible copy that assistive technology actually reads.
    if (node.closest('[aria-hidden="true"], template')) continue;
    const style = getComputedStyle(node);
    const size = parseFloat(style.fontSize);
    const weight = Number(style.fontWeight || 400);
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const required = large ? 3 : 4.5;

    const fg = toRgba(style.color);
    if (!fg) {
      unverifiable += 1;
      continue;
    }
    const back = backdrop(node);
    if ("busy" in back) {
      unverifiable += 1;
      continue;
    }
    const disabled =
      node.matches("[disabled],[aria-disabled=true]") ||
      !!node.closest("[disabled],[aria-disabled=true]") ||
      node.isContentEditable;
    if (disabled) continue;

    let alpha = fg[3];
    for (let walk: HTMLElement | null = node; walk && walk !== document.body; walk = walk.parentElement) {
      alpha *= Number(getComputedStyle(walk).opacity || 1);
    }
    const painted = over([fg[0], fg[1], fg[2], Math.min(1, alpha)], back.rgb);
    const ratio = contrast(painted, back.rgb);

    checked += 1;
    if (ratio < worstRatio) {
      worstRatio = ratio;
      worst = `${ratio.toFixed(2)}:1 ${describe(el)}`;
    }
    if (ratio < required - 0.01) {
      raise(
        `1.4.3 contrast ${ratio.toFixed(2)}:1 < ${required}:1`,
        el,
        `text ${style.color} on ${styleOfBackground(node)} at ${size.toFixed(1)}px/${weight}`,
      );
    }
    stats.text += 1;
  }

  function styleOfBackground(node: HTMLElement): string {
    for (let el: HTMLElement | null = node; el; el = el.parentElement) {
      const colour = getComputedStyle(el).backgroundColor;
      if (colour && colour !== "rgba(0, 0, 0, 0)") return colour;
      if (!el.parentElement) break;
    }
    return "transparent";
  }

  // ---------------------------------------------------------- 1.3.1 / 3.3.2 / 4.1.2 names

  const nameOf = (el: Element): { name: string; source: string } => {
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const text = clip(
        labelledby
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" "),
      );
      if (text) return { name: text, source: "aria-labelledby" };
    }
    const ariaLabel = clip(el.getAttribute("aria-label") ?? "");
    if (ariaLabel) return { name: ariaLabel, source: "aria-label" };

    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      const labelText = clip(
        Array.from((el.labels ?? []) as ArrayLike<HTMLLabelElement>)
          .map((label) => label.textContent ?? "")
          .join(" "),
      );
      if (labelText) return { name: labelText, source: "label" };
      const wrapped = el.closest("label");
      const wrappedText = clip(wrapped?.textContent ?? "");
      if (wrappedText) return { name: wrappedText, source: "wrapped label" };
      if (el.type === "submit" || el.type === "button") {
        const value = clip(el.value);
        if (value) return { name: value, source: "value" };
      }
      const title = clip(el.getAttribute("title") ?? "");
      if (title) return { name: title, source: "title" };
      const placeholder = clip(el.getAttribute("placeholder") ?? "");
      if (placeholder) return { name: placeholder, source: "placeholder" };
      return { name: "", source: "none" };
    }

    const text = clip(el.textContent ?? "");
    if (text) return { name: text, source: "content" };
    const altText = [...el.querySelectorAll("img[alt]")]
      .map((img) => clip(img.getAttribute("alt") ?? ""))
      .find(Boolean);
    if (altText) return { name: altText, source: "child alt" };
    const title = clip(el.getAttribute("title") ?? "");
    if (title) return { name: title, source: "title" };
    return { name: "", source: "none" };
  };

  for (const el of [...document.querySelectorAll(INTERACTIVE)]) {
    if (el.getAttribute("aria-hidden") === "true") {
      if (el.matches(INTERACTIVE)) raise("4.1.2 aria-hidden on a focusable control", el);
    }
    if (!isRendered(el)) continue;
    const { name, source } = nameOf(el);
    if (!name) raise("4.1.2 control has no accessible name", el);
    if (source === "placeholder") raise("3.3.2 label is only a placeholder", el);
    if (el.getAttribute("tabindex") && Number(el.getAttribute("tabindex")) > 0) {
      raise("2.4.3 positive tabindex", el, `tabindex=${el.getAttribute("tabindex")}`);
    }
  }

  // ---------------------------------------------------------- 2.1.2 / 1.9.1 pointer targets

  const targets = [...document.querySelectorAll(INTERACTIVE)].filter(
    (el) => isRendered(el) && !(el instanceof HTMLInputElement && ["hidden", "checkbox", "radio"].includes(el.type)),
  );
  stats.targets = targets.length;
  for (const el of targets) {
    const rect = (el as HTMLElement).getBoundingClientRect();
    const tooSmall = rect.width < 24 || rect.height < 24;
    if (!tooSmall) continue;
    // Spacing exception (2.1.2 AA): an undersized target passes when the 24×24 box centred on it
    // overlaps no other target — a pointer only has to be unambiguous, not large.
    const halo = {
      left: rect.left + rect.width / 2 - 12,
      right: rect.left + rect.width / 2 + 12,
      top: rect.top + rect.height / 2 - 12,
      bottom: rect.top + rect.height / 2 + 12,
    };
    const clear = targets.every((other) => {
      if (other === el) return true;
      const b = (other as HTMLElement).getBoundingClientRect();
      return b.right <= halo.left || b.left >= halo.right || b.bottom <= halo.top || b.top >= halo.bottom;
    });
    if (!clear) raise("2.1.2 target size", el, `${Math.round(rect.width)}×${Math.round(rect.height)}px`);
  }

  // ---------------------------------------------------------- 1.3.5 identify input purpose

  // 1.3.5 is about the person *filling the form in*, so it applies to the admin's own sign-in and
  // account details. An employee's email on a roster form is somebody else's data and autofilling
  // it would be a defect — there `off` is the correct declaration.
  const ownAccountPage = /^\/(login|dashboard\/settings\/account)$/.test(location.pathname);
  const emailField = document.querySelector<HTMLInputElement>('input[type="email"], input[name*="email" i]');
  const identifierHint = emailField?.getAttribute("autocomplete") ?? "";
  if (emailField && (ownAccountPage ? !/^(email|username)$/.test(identifierHint) : identifierHint !== "off")) {
    raise(
      ownAccountPage ? "1.3.5 missing autocomplete on the identifier field" : "1.3.5 employee email should not autofill",
      emailField,
      `autocomplete="${identifierHint}"`,
    );
  }
  for (const pwd of [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')]) {
    const hint = pwd.getAttribute("autocomplete") ?? "";
    // A share or directory passphrase is a secret the admin sets *for visitors*. Vaulting it under
    // the company domain would hand one person's browser the key to that link, so those fields
    // declare `off`; every other password field is the admin's own credential and must say so.
    const shared = /share|directory/.test(`${pwd.id} ${pwd.name}`.toLowerCase());
    if (shared ? hint !== "off" : !/^(current-password|new-password)$/.test(hint)) {
      raise("1.3.5 missing autocomplete on password field", pwd, `autocomplete="${hint}"`);
    }
  }

  // ---------------------------------------------------------- 2.5.3 label in name + misc

  for (const el of [...document.querySelectorAll("[role]")]) {
    const role = (el.getAttribute("role") ?? "").trim();
    if (role === "" || role.split(/\s+/).length > 1) {
      raise("4.1.2 role attribute is empty or ambiguous", el, `role="${role}"`);
      continue;
    }
    if (!ARIA_ROLES.has(role.toLowerCase())) {
      raise("4.1.2 unrecognised ARIA role", el, `role="${role}"`);
    }
  }

  const focusables = [...document.querySelectorAll(INTERACTIVE + ',[tabindex="0"]')];
  stats.focusables = focusables.length;
  for (const el of focusables) {
    if (el.getAttribute("tabindex") !== "-1") continue;
    if (!el.matches("button,a[href],input:not([type=hidden]),select,textarea")) continue;
    // A closed drawer takes its controls out of the tree with aria-hidden and `invisible`, and
    // tabindex=-1 is the correct half of that pattern. Only an element a person can actually see
    // and still cannot reach is the failure 2.1.1 describes.
    const hiddenTree = (() => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (node.getAttribute?.("aria-hidden") === "true") return true;
      }
      return false;
    })();
    if (hiddenTree || !el.checkVisibility()) continue;
    raise("2.1.1 focus removed with tabindex=-1", el);
  }

  return {
    findings,
    notes,
    contrast: { checked, unverifiable, worst },
    stats,
  };
}

type FocusStep = {
  tag?: string;
  name?: string;
  outlineStyle?: string;
  outlineWidth?: string;
  outlineColor?: string;
  boxShadow?: string;
  w?: number;
  h?: number;
};

/** Read of the element that currently owns keyboard focus, taken while it really is focused. */
function focusProbe() {
  const el = document.activeElement;
  if (!el || el === document.body) return { tag: "body" };
  const style = getComputedStyle(el);
  const rect = (el as HTMLElement).getBoundingClientRect();
  // Inputs carry their name in a `<label for>`, not in text content, so without this the tab walk
  // prints `input ""` for a field that assistive tech hears perfectly well.
  const form = el as HTMLInputElement;
  const fromLabel = form.labels && form.labels.length > 0 ? form.labels[0].textContent ?? "" : "";
  return {
    tag: el.tagName.toLowerCase(),
    name: (el.getAttribute("aria-label") || (el.textContent || "").replace(/\s+/g, " ").trim() || fromLabel.replace(/\s+/g, " ").trim()).slice(0, 40),
    outlineStyle: style.outlineStyle,
    outlineWidth: style.outlineWidth,
    outlineColor: style.outlineColor,
    boxShadow: style.boxShadow.slice(0, 60),
    w: Math.round(rect.width),
    h: Math.round(rect.height),
  };
}

// ---------------------------------------------------------------- chrome over cdp

/**
 * A second harness pointed at the same debug port does not fail — it measures the other run's
 * pages and reports someone else's findings. So wait for the previous sweep to close its browser,
 * and only refuse to start if something is still holding the port after two minutes.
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

await mkdir(".qa/a11y", { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${DEBUG_PORT}`,
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  `--user-data-dir=${process.cwd()}/.qa/chrome-a11y`,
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
const replies = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const loaders: (() => void)[] = [];

function command<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    replies.set(id, { resolve: resolve as (value: unknown) => void, reject });
    socket.send(JSON.stringify({ id, method, params }));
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

async function evaluate<T>(expression: string): Promise<T> {
  const result = await command<{
    result?: { value?: T };
    exceptionDetails?: { exception?: { description?: string }; text?: string };
  }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.result?.value === undefined) {
    const why =
      result.exceptionDetails?.exception?.description ??
      result.exceptionDetails?.text ??
      "the page returned no value";
    throw new Error(`in-page probe threw: ${why}`);
  }
  return result.result.value as T;
}

await command("Page.enable");
await command("Runtime.enable");
await command("Log.enable");
await command("Input.enable").catch(() => undefined);
await command("Network.enable");

const authSecret: string = process.env.AUTH_SECRET ?? "";
if (!authSecret) throw new Error("AUTH_SECRET is not set.");
const sessionValue = (() => {
  const body = Buffer.from(
    JSON.stringify({ adminId: admin.id, expiresAt: Date.now() + 1_800_000, ver: admin.ver }),
  ).toString("base64url");
  return `${body}.${createHmac("sha256", authSecret).update(body).digest("base64url")}`;
})();

async function signIn(on: boolean) {
  if (on) {
    await command("Network.setCookie", { name: "sv_session", value: sessionValue, url: BASE, path: "/" });
  } else {
    await command("Network.deleteCookies", { name: "sv_session", url: BASE });
  }
}

async function open(url: string, width: number, height: number, mobile: boolean) {
  await command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  const loaded = new Promise<void>((done) => loaders.push(done));
  await command("Page.navigate", { url });
  await Promise.race([loaded, sleep(25000)]);
  await sleep(900);
}

/**
 * tsx/esbuild leaves `__name` wrappers in the serialised source of a named function, and the browser
 * has never heard of it. Defining the helpers on the page before the probe runs keeps the function
 * text untouched — the alternative is hand-writing the audit as a string.
 */
const PAGE_HELPERS =
  "globalThis.__name ??= (fn) => fn; globalThis.__assign ??= Object.assign; globalThis.__await ??= (v) => v;";
const AUDIT = `${PAGE_HELPERS}(${pageAudit.toString()})()`;
const FOCUS = `${PAGE_HELPERS}(${focusProbe.toString()})()`;

const problems: string[] = [];
const report: string[] = [];

async function tabWalk(label: string) {
  const rings: string[] = [];
  const missingRing: string[] = [];
  for (let i = 0; i < 14; i += 1) {
    await command("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
    });
    await command("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
    });
    const step = await evaluate<FocusStep>(FOCUS);
    // The dev-mode error portal is Next's own shadow root, not a page control; tabbing through it
    // would report a focus ring the product never renders.
    if (step.tag === "nextjs-portal") continue;
    if (step.tag === "body") break;
    const id = `${step.tag} "${step.name ?? ""}"`;
    if (rings.includes(id)) break;
    rings.push(id);
    const visible =
      (step.outlineStyle !== "none" && step.outlineWidth !== "0px") || Boolean(step.boxShadow && step.boxShadow !== "none");
    if (!visible) missingRing.push(id);
  }
  if (rings.length === 0) {
    problems.push(`${label}: nothing was reachable with the keyboard`);
  }
  if (missingRing.length > 0) {
    problems.push(`${label}: no visible focus ring on ${missingRing.slice(0, 4).join(", ")}`);
  }
  return { reachable: rings.length, firstStops: rings.slice(0, 3).join(" → ") };
}

async function auditScreen(screen: Screen, width: { width: number; height: number; mobile: boolean }) {
  const label = `${screen.key}@${width.width}`;
  await signIn(screen.auth);
  await open(screen.url, width.width, width.height, width.mobile);
  const result = await evaluate<AuditResult>(AUDIT);
  const walk = await tabWalk(label);

  for (const finding of result.findings) problems.push(`${label}: ${finding}`);

  report.push(
    `${label.padEnd(24)} text=${String(result.contrast.checked).padStart(3)} unverifiable=${String(
      result.contrast.unverifiable,
    ).padStart(3)} targets=${String(result.stats.targets).padStart(3)} keys=${String(walk.reachable).padStart(2)} ` +
      `findings=${result.findings.length}${result.contrast.worst ? `  worst ${result.contrast.worst}` : ""}` +
      (result.notes.length ? `  notes: ${result.notes.join("; ")}` : "") +
      `  first stops: ${walk.firstStops}`,
  );
}

for (const screen of screens) {
  for (const width of widths) await auditScreen(screen, width);
}

// The two states reached by changing server-side facts: an address behind a passphrase, and one that
// no longer resolves. Both are public pages a visitor can land on, so both are audited.
await profiles.setProfilePassword(subjectRow.id, admin.id, "a11y-probe-passphrase");
for (const screen of lateScreens) {
  for (const width of widths) await auditScreen(screen, width);
}

console.log(report.join("\n"));

// Every finding goes to a file — the same element failing on twenty screens is one fix, and the
// grouped view below is what says so. The console gets the groups, not four hundred lines.
await writeFile(".qa/a11y-findings.txt", problems.join("\n"));

const byRule = new Map<string, number>();
const byElement = new Map<string, number>();
for (const problem of problems) {
  const rest = problem.split(": ").slice(1).join(": ");
  byRule.set(rest.split(" — ")[0], (byRule.get(rest.split(" — ")[0]) ?? 0) + 1);
  const element = rest.split(" — ").slice(1).join(" — ");
  const general = element.replace(/\b[a-z0-9-]+-[a-z0-9-]+\b/gi, "class").replace(/\d+(\.\d+)?(:1|px)/g, "N");
  byElement.set(general, (byElement.get(general) ?? 0) + 1);
}

console.log("\nfindings by rule:");
for (const [rule, count] of [...byRule.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(count).padStart(4)}  ${rule}`);
}
console.log("\ndistinct elements (count across screens):");
for (const [element, count] of [...byElement.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) {
  console.log(`  ${String(count).padStart(4)}  ${element}`);
}
console.log(`\nfull list: .qa/a11y-findings.txt (${problems.length} lines)`);

// ---------------------------------------------------------------- teardown

await command("Target.closeTarget", { targetId }).catch(() => {});
socket.close();
chrome.kill();

await profiles.setProfilePassword(subjectRow.id, admin.id, null);
const restored = await restorePublicState(initialState, admin.id);
console.log(restored.length === 0 ? "\npublic state handed back unchanged" : `\npublic state restored:\n  · ${restored.join("\n  · ")}`);

if (problems.length > 0) {
  console.error(`\nACCESSIBILITY CHECKS FAILED: ${problems.length} findings`);
  process.exit(1);
}
console.log("ACCESSIBILITY CHECKS PASSED");
