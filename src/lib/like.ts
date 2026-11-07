/**
 * Escapes the LIKE metacharacters so a typed `%` or `_` searches for itself instead of
 * widening the match. Pair with `ilike(..., pattern)` — Postgres treats `\` as the
 * default escape character for LIKE patterns.
 */
export function containsPattern(term: string): string {
  return `%${term.trim().replace(/[\\%_]/g, "\\$&")}%`;
}
