import "server-only";

/**
 * The decision half of face recognition: given how similar one camera frame is to every enrolled
 * employee, say whether that is a match. It is deliberately free of database and crypto calls so
 * the thresholds can be argued about, and tested, on their own.
 *
 * What this file does NOT claim. Cosine similarity out of an ArcFace-style encoder is a score on a
 * scale this project has not calibrated against Skyward's own people, cameras and lighting; a value
 * above `threshold` is a reason to show an administrator a confirmation dialog, not proof of
 * identity. That is the whole reason attendance still requires an explicit approval — recognition
 * and attendance are two operations, and the human sits between them.
 */

export type ScoredCandidate = {
  employeeId: string;
  profileId: string;
  /** Cosine similarity between the query embedding and this employee's best sample. */
  similarity: number;
};

export type MatchDecision =
  | {
      kind: "matched";
      employeeId: string;
      profileId: string;
      confidence: number;
      /** Distance to the next best employee, when a second candidate was in range at all. */
      margin: number | null;
    }
  | { kind: "ambiguous"; confidence: number; margin: number; between: [string, string] }
  | { kind: "low_confidence"; confidence: number }
  | { kind: "unknown"; confidence: number };

export type MatchThresholds = {
  /** Lowest similarity that may open a confirmation dialog. */
  threshold: number;
  /** How far the leader must stand clear of the runner-up, or the attempt is not decided. */
  ambiguityMargin: number;
};

/**
 * Picks a winner and then tries hard to disqualify it. Two separate employees above the threshold
 * within one ambiguity margin is reported as ambiguous even when one of them is ahead: guessing
 * between two enrolled people is exactly the failure mode that would hand one person's attendance
 * to another.
 */
export function decideMatch(
  candidates: ScoredCandidate[],
  thresholds: MatchThresholds,
): MatchDecision {
  const ranked = [...candidates].sort((a, b) => b.similarity - a.similarity);
  const best = ranked[0];

  if (!best) {
    return { kind: "unknown", confidence: 0 };
  }

  // The nearest rival from a *different* employee — a second sample of the same person is not
  // evidence of ambiguity, it is the same face seen twice.
  const rival = ranked.find((c) => c.employeeId !== best.employeeId);
  const margin = rival ? best.similarity - rival.similarity : null;

  if (best.similarity < thresholds.threshold) {
    const nearMiss =
      rival === undefined && best.similarity >= thresholds.threshold - thresholds.ambiguityMargin;
    return nearMiss
      ? { kind: "low_confidence", confidence: best.similarity }
      : { kind: "unknown", confidence: best.similarity };
  }

  if (rival && rival.similarity >= thresholds.threshold && margin !== null && margin < thresholds.ambiguityMargin) {
    return {
      kind: "ambiguous",
      confidence: best.similarity,
      margin,
      between: [best.employeeId, rival.employeeId],
    };
  }

  return {
    kind: "matched",
    employeeId: best.employeeId,
    profileId: best.profileId,
    confidence: best.similarity,
    margin,
  };
}

/**
 * Highest similarity a query reaches against one employee's stored samples. Enrolling several
 * poses is only useful if matching is allowed to pick the pose it suits, so this takes the max
 * rather than averaging — an averaged centroid smears a profile that was captured at two
 * different angles into a point that matches neither.
 */
export function bestSimilarity(
  sampleNorms: Float32Array[],
  query: Float32Array,
): number {
  let best = -1;
  for (const sample of sampleNorms) {
    const score = cosineSimilarity(query, sample);
    if (score > best) best = score;
  }
  return best;
}

/**
 * Cosine similarity of two vectors. Callers pass L2-normalized embeddings, where this reduces to a
 * dot product, but the norms are computed anyway: a sample that arrived un-normalized then scales
 * its own score rather than silently reading as a poor match.
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return -1;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }

  if (normA === 0 || normB === 0) return -1;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
