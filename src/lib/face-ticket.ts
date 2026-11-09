import "server-only";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * A match ticket is how a recognition result survives the trip through the browser without the
 * browser getting to decide what it means.
 *
 * The problem it solves: the scanner shows a confirmation dialog, the administrator clicks APPROVE,
 * and by then the only thing the server is being told is "employee 7f2a…". Without a ticket, an
 * employee id straight from the client would be the sole evidence for a face check-in — which is a
 * attendance record claimed on the strength of a number the browser typed in. So the server seals
 * its own conclusion, hands back an opaque string, and re-opens it under its own key when the
 * approval arrives. Tampering changes the signature and the approval fails.
 *
 * The key is derived from `FACE_TEMPLATE_KEY` with HKDF rather than reused: one secret in the
 * environment, two unrelated purposes, and no way for a template key leak to become a way to mint
 * attendance. A ticket is not proof of identity — it is proof that *this server* said "match" a
 * minute ago, and the approval path still re-checks that the registration is live.
 */

const TICKET_VERSION = "v1";
const TICKET_TTL_MS = 90_000;

type TicketPayload = {
  employeeId: string;
  profileId: string;
  confidence: number;
  issuedAt: number;
};

function ticketKey(): Buffer {
  const raw = process.env.FACE_TEMPLATE_KEY?.trim();
  if (!raw) {
    throw new Error(
      "FACE_TEMPLATE_KEY is not set. Run `npm run face:key` — match tickets are signed with a key derived from it.",
    );
  }

  const secret = /^[\da-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  return Buffer.from(
    hkdfSync("sha256", secret, Buffer.from(`skyward-face-ticket:${TICKET_VERSION}`), "match-ticket", 32),
  );
}

function sign(body: string): string {
  return createHmac("sha256", ticketKey()).update(body).digest("base64url");
}

/** Opaque to the browser: it cannot read, extend or re-target a ticket it is holding. */
export function sealMatchTicket(input: {
  employeeId: string;
  profileId: string;
  confidence: number;
}): string {
  const payload: TicketPayload = {
    employeeId: input.employeeId,
    profileId: input.profileId,
    confidence: input.confidence,
    issuedAt: Date.now(),
  };

  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${TICKET_VERSION}.${body}.${sign(body)}`;
}

export type OpenedTicket = TicketPayload;

/**
 * Returns null for anything that is not a ticket this server issued for this moment — wrong
 * signature, stale, malformed, or from a version that no longer exists. Callers treat null as a
 * refusal to record attendance, never as a reason to fall back to a client-supplied id.
 *
 * A ticket that is replayed inside its window is not a second identity: the attendance layer still
 * refuses a duplicate check-in on the unique index and a second check-out on the session status,
 * so the worst a copy can do is be refused.
 */
export function openMatchTicket(token: string): OpenedTicket | null {
  if (typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [version, body, signature] = parts;
  if (version !== TICKET_VERSION || !body || !signature) return null;

  const expected = Buffer.from(sign(body), "utf8");
  const received = Buffer.from(signature, "utf8");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;

  let payload: TicketPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TicketPayload;
  } catch {
    return null;
  }

  if (
    typeof payload.employeeId !== "string" ||
    typeof payload.profileId !== "string" ||
    typeof payload.confidence !== "number" ||
    typeof payload.issuedAt !== "number" ||
    !Number.isFinite(payload.confidence)
  ) {
    return null;
  }

  if (Date.now() - payload.issuedAt > TICKET_TTL_MS) return null;

  return payload;
}
