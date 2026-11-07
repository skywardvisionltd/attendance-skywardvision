import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { executeRows, getDb } from "@/db/client";
import { employees, qrCredentials } from "@/db/schema";
import {
  buildQrPayload,
  generateQrToken,
  hashQrToken,
  openQrToken,
  readQrPayload,
  sealQrToken,
} from "@/lib/qr-secret";
import { AUDIT_INSERT_COLUMNS, auditDetailsJson, auditSummary } from "@/server/audit";

export type QrCredentialView = {
  /**
   * `unreadable` means a credential row exists but the sealing key no longer opens it — the only
   * honest remedy is to reissue, so the UI offers exactly that.
   */
  state: "live" | "unreadable" | "none";
  credentialId: string | null;
  issuedAt: Date | null;
  /** The full QR payload, present only while the credential can still be drawn. */
  payload: string | null;
  /** When the most recent credential was retired — the "last regenerated" stamp. */
  lastRetiredAt: Date | null;
  totalIssued: number;
};

export async function getQrCredentialView(employeeId: string): Promise<QrCredentialView> {
  const [live] = await getDb()
    .select()
    .from(qrCredentials)
    .where(and(eq(qrCredentials.employeeId, employeeId), isNull(qrCredentials.revokedAt)))
    .limit(1);

  const history = await getDb()
    .select({
      revokedAt: qrCredentials.revokedAt,
      issuedAt: qrCredentials.issuedAt,
    })
    .from(qrCredentials)
    .where(eq(qrCredentials.employeeId, employeeId));

  const retiredDates = history
    .map((row) => row.revokedAt)
    .filter((value): value is Date => value instanceof Date);
  const lastRetiredAt = retiredDates.length
    ? new Date(Math.max(...retiredDates.map((date) => date.getTime())))
    : null;

  if (!live) {
    return {
      state: "none",
      credentialId: null,
      issuedAt: null,
      payload: null,
      lastRetiredAt,
      totalIssued: history.length,
    };
  }

  let payload: string | null = null;
  try {
    payload = buildQrPayload(
      openQrToken({
        ciphertext: live.tokenCiphertext,
        iv: live.tokenIv,
        tag: live.tokenTag,
      }),
    );
  } catch {
    payload = null;
  }

  return {
    state: payload ? "live" : "unreadable",
    credentialId: live.id,
    issuedAt: live.issuedAt,
    payload,
    lastRetiredAt,
    totalIssued: history.length,
  };
}

export type IssuedCredential = { id: string; issuedAt: Date };

/**
 * Retires the live credential, if any, and reports how many rows stopped working.
 */
async function retireLiveCredential(employeeId: string): Promise<number> {
  const rows = await executeRows<{ n: number }>(sql`
    WITH "retired" AS (
      UPDATE "qr_credentials"
      SET "revoked_at" = now()
      WHERE "employee_id" = ${employeeId} AND "revoked_at" IS NULL
      RETURNING "id"
    )
    SELECT count(*)::int AS "n" FROM "retired"
  `);

  return Number(rows[0]?.n ?? 0);
}

/**
 * Reissue = retire, then insert. The two cannot share one statement: Postgres checks the partial
 * unique index `qr_credentials_one_live_per_employee` against the snapshot taken before the
 * statement, so the retirement is still invisible to the insert and the statement fails with a
 * duplicate-key error. Failing between the two leaves the employee with no credential rather than
 * two live ones, and the profile page can always issue a fresh code.
 */
async function rotateCredential(
  employeeId: string,
  adminId: string,
  action: string,
  summary: string,
): Promise<IssuedCredential | null> {
  await retireLiveCredential(employeeId);

  const token = generateQrToken();
  const sealed = sealQrToken(token);

  const rows = await executeRows<{ id: string; issued_at: Date }>(sql`
    WITH "created" AS (
      INSERT INTO "qr_credentials" (
        "employee_id", "token_hash", "token_ciphertext", "token_iv", "token_tag"
      )
      VALUES (
        ${employeeId}, ${hashQrToken(token)}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.tag}
      )
      RETURNING "id", "issued_at"
    ), "logged" AS (
      INSERT INTO "audit_entries" ${AUDIT_INSERT_COLUMNS}
      SELECT ${adminId}, 'qr', ${action}, 'success', 'qr_credential', "created"."id"::text,
        ${auditSummary(summary)},
        ${auditDetailsJson({ employeeId })}::jsonb
      FROM "created"
    )
    SELECT "id", "issued_at" FROM "created"
  `);

  const created = rows[0];
  return created ? { id: created.id, issuedAt: created.issued_at } : null;
}

/** Issues a credential only when the employee has none — used when a record is created. */
export async function ensureQrCredential(
  employeeId: string,
  adminId: string,
): Promise<IssuedCredential | null> {
  const view = await getQrCredentialView(employeeId);
  if (view.state === "live") return null;
  return rotateCredential(employeeId, adminId, "qr.issued", "QR credential issued.");
}

export async function issueQrCredential(
  employeeId: string,
  adminId: string,
): Promise<IssuedCredential> {
  const created = await rotateCredential(
    employeeId,
    adminId,
    "qr.regenerated",
    "QR credential regenerated; the previous code stopped working.",
  );
  if (!created) throw new Error("The QR credential could not be created.");
  return created;
}

export type RevokeResult = { retired: number };

export async function revokeQrCredential(
  employeeId: string,
  adminId: string,
): Promise<RevokeResult> {
  const rows = await executeRows<{ n: number }>(sql`
    WITH "retired" AS (
      UPDATE "qr_credentials"
      SET "revoked_at" = now()
      WHERE "employee_id" = ${employeeId} AND "revoked_at" IS NULL
      RETURNING "id"
    ), "logged" AS (
      INSERT INTO "audit_entries" ${AUDIT_INSERT_COLUMNS}
      SELECT ${adminId}, 'qr', 'qr.revoked', 'success', 'qr_credential', "retired"."id"::text,
        'QR credential revoked.', ${auditDetailsJson({ employeeId })}::jsonb
      FROM "retired"
    )
    SELECT count(*)::int AS "n" FROM "retired"
  `);

  return { retired: Number(rows[0]?.n ?? 0) };
}

export type ScanResolution =
  | { kind: "valid"; credentialId: string; employeeId: string }
  | { kind: "malformed" }
  | { kind: "unknown" }
  | { kind: "revoked"; employeeId: string }
  | { kind: "inactive"; employeeId: string };

/**
 * Turns whatever the camera saw into an employee, deciding only from the database. A client that
 * claims an employee id is not proof of anything: this is the only path that identifies a scan.
 */
export async function resolveScannedToken(scanned: string): Promise<ScanResolution> {
  const token = readQrPayload(scanned);
  if (!token) return { kind: "malformed" };

  const rows = await executeRows<{
    credential_id: string;
    employee_id: string;
    revoked_at: Date | null;
    status: "active" | "inactive";
  }>(sql`
    SELECT "c"."id" AS "credential_id",
           "c"."employee_id" AS "employee_id",
           "c"."revoked_at" AS "revoked_at",
           "e"."status" AS "status"
    FROM "qr_credentials" AS "c"
    JOIN "employees" AS "e" ON "e"."id" = "c"."employee_id"
    WHERE "c"."token_hash" = ${hashQrToken(token)}
    LIMIT 1
  `);

  const row = rows[0];
  if (!row) return { kind: "unknown" };
  if (row.revoked_at) return { kind: "revoked", employeeId: row.employee_id };
  if (row.status !== "active") return { kind: "inactive", employeeId: row.employee_id };

  return { kind: "valid", credentialId: row.credential_id, employeeId: row.employee_id };
}

/** Employees who predate the QR system, so the roster page can offer a one-click issue. */
export async function listEmployeesWithoutCredential(): Promise<
  Array<{ id: string; employeeCode: string; fullName: string }>
> {
  return getDb()
    .select({
      id: employees.id,
      employeeCode: employees.employeeCode,
      fullName: employees.fullName,
    })
    .from(employees)
    .where(
      sql`not exists (
        select 1 from ${qrCredentials}
        where ${qrCredentials.employeeId} = ${employees.id}
          and ${qrCredentials.revokedAt} is null
      )`,
    )
    .orderBy(employees.employeeCode);
}
