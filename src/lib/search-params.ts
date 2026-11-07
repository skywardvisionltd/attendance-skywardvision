export type RawParams = Record<string, string | string[] | undefined>;

/** A download link carries a query string, not `searchParams` props: same readers either way. */
export function toRawParams(search: URLSearchParams): RawParams {
  const result: Record<string, string | string[]> = {};
  for (const key of new Set([...search.keys()])) {
    const all = search.getAll(key);
    result[key] = all.length === 1 ? all[0]! : all;
  }
  return result;
}

/** Reads a single value out of search params, ignoring repeated keys beyond the first. */
export function readParam(params: RawParams, key: string): string {
  const value = params[key];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function readIntParam(params: RawParams, key: string, fallback: number): number {
  const raw = readParam(params, key);
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function readEnumParam<const T extends readonly string[]>(
  params: RawParams,
  key: string,
  allowed: T,
  fallback: T[number],
): T[number] {
  const raw = readParam(params, key);
  return (allowed as readonly string[]).includes(raw) ? (raw as T[number]) : fallback;
}

/** Flattened for link building: empty values are dropped from the query string. */
export function toLinkParams(params: RawParams): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    const single = Array.isArray(value) ? value[0] : value;
    if (single) result[key] = single;
  }
  return result;
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/**
 * Postgres rejects a malformed uuid with an error rather than an empty result, so any route that
 * puts a path or query parameter straight into a `uuid` column answers 404 itself instead of
 * throwing a 500.
 */
export function isUuid(value: string | undefined): value is string {
  return typeof value === "string" && UUID.test(value);
}
