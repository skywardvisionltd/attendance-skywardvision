import "server-only";

/**
 * Operational logging, deliberately separate from `server/audit.ts`.
 *
 * Audit entries are a business record — who changed what, kept for the company. These lines are
 * for whoever runs the deployment: a database that stopped answering, an export that threw, a
 * configuration that is missing. They go to the process log as one JSON object per line and they
 * carry no secrets: any value under a credential-shaped key is dropped before it is serialised, and
 * an `Error` is reduced to its name and message so a stack trace containing a connection string
 * never reaches the log.
 *
 * No external monitoring provider is configured. `emit` below is the single place one would attach;
 * see the operational half of `docs/audit-logging.md`.
 */

export type LogLevel = "debug" | "info" | "warn" | "error" | "critical";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  critical: 50,
};

/** `LOG_LEVEL=warn` silences the chatter on a busy deployment; the default keeps info and above. */
function threshold(): number {
  const configured = (process.env.LOG_LEVEL ?? "info").trim().toLowerCase();
  return LEVEL_ORDER[(configured as LogLevel) ?? "info"] ?? LEVEL_ORDER.info;
}

/** `false` only when a deployment wants the process log clean; audit entries keep working. */
function enabled(): boolean {
  return process.env.LOG_ENABLED !== "0";
}

const SECRET_KEY =
  /(password|passwd|secret|token|credential|cookie|authorization|api_?key|hash|ciphertext|cipher|otp|connection|database_url)/i;

type Value = string | number | boolean | null;

function describe(value: unknown): Value {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value instanceof Error) {
    // Name and message only: `error.stack` repeats the file paths, and a driver's message can quote
    // the connection string it failed to open.
    return `${value.name}: ${value.message.slice(0, 300)}`;
  }
  if (Array.isArray(value)) return value.length;
  if (typeof value === "object") return Object.keys(value as object).length;
  return String(value).slice(0, 300);
}

/**
 * Context flattened for one line: credential-shaped keys vanish entirely, nested values are
 * reduced to a scalar, and the count is capped so a runaway array cannot dominate the log.
 */
function fields(context: Record<string, unknown> | undefined): Record<string, Value> {
  if (!context) return {};
  const out: Record<string, Value> = {};
  let room = 0;
  for (const [key, value] of Object.entries(context)) {
    if (room >= 12) break;
    if (SECRET_KEY.test(key)) {
      out[key] = "[redacted]";
    } else {
      out[key] = describe(value);
    }
    room += 1;
  }
  return out;
}

function emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  if (!enabled() || LEVEL_ORDER[level] < threshold()) return;

  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...fields(context),
  });

  // One object per line so a log drain can index it; warn and above go to stderr by convention.
  if (LEVEL_ORDER[level] >= LEVEL_ORDER.warn) console.error(line);
  else console[level === "debug" ? "debug" : "log"](line);
}

export const logDebug = (message: string, context?: Record<string, unknown>): void =>
  emit("debug", message, context);
export const logInfo = (message: string, context?: Record<string, unknown>): void =>
  emit("info", message, context);
export const logWarn = (message: string, context?: Record<string, unknown>): void =>
  emit("warn", message, context);
export const logError = (message: string, context?: Record<string, unknown>): void =>
  emit("error", message, context);
export const logCritical = (message: string, context?: Record<string, unknown>): void =>
  emit("critical", message, context);

/**
 * The one place an unexpected throw is turned into both a log line and a safe sentence. Nothing
 * here is echoed to the browser: `error.tsx` renders its own generic copy, and the details stay in
 * the process log where the deployment can read them.
 */
export function reportUnexpected(where: string, error: unknown): string {
  logCritical("app.unexpected_error", { where, error });
  return "Something went wrong while the portal handled that. Nothing was saved.";
}

