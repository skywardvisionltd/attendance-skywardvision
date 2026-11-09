import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { employeeFaceProfiles, employees } from "@/db/schema";
import {
  encodeFaceTemplate,
  sealTemplatePayload,
  type FaceTemplatePayload,
  type TemplateError,
} from "@/server/face-templates";

/**
 * Every write that puts a biometric into the database or changes its state goes through this file,
 * and every statement in it is one data-modifying round-trip: the HTTP driver gives each call its
 * own implicit transaction, so an enrollment that "seals then stores then flags" would be three
 * chances for a partial result. Removing a template is the one face write that is not here — it is
 * `removeFaceRegistration()` in `deletion.ts`, with every other act of destruction.
 *
 * The order the enrollment flow uses is deliberate. A `pending` row is written — with the consent
 * timestamp — before any template exists, so the record of *that the person agreed* survives an
 * attempt that dies halfway. A failure leaves a row that says what happened, not a template that
 * says nothing.
 */

export type EnrollmentRefusal =
  | TemplateError
  | "unknown_employee"
  | "inactive_employee"
  | "profile_not_found";

export type ModelStamp = {
  modelId: string;
  modelVersion: string;
  embeddingDim: number;
};

/**
 * Opens or reopens one employee's registration slot. Repeating it is safe and expected — a
 * re-registration must not create a second identity beside the first — but it does drop whatever
 * template was there, because a half-finished replacement cannot be matched against a person who is
 * mid-way through becoming someone else.
 */
export async function startFaceEnrollment(input: {
  employeeId: string;
  adminId: string;
  model: ModelStamp;
  consentConfirmedAt: Date;
}): Promise<{ ok: true; profileId: string } | { ok: false; reason: EnrollmentRefusal }> {
  const [employee] = await getDb()
    .select({ id: employees.id, status: employees.status })
    .from(employees)
    .where(eq(employees.id, input.employeeId))
    .limit(1);

  if (!employee) return { ok: false, reason: "unknown_employee" };
  if (employee.status !== "active") return { ok: false, reason: "inactive_employee" };

  const rows = await getDb()
    .insert(employeeFaceProfiles)
    .values({
      employeeId: input.employeeId,
      status: "pending",
      // Replacing a registration means forgetting the old one, in the same statement.
      templateCiphertext: null,
      templateIv: null,
      templateTag: null,
      embeddingDim: input.model.embeddingDim,
      modelId: input.model.modelId,
      modelVersion: input.model.modelVersion,
      sampleCount: 0,
      quality: {},
      consentConfirmedAt: input.consentConfirmedAt,
      enrolledByAdminId: input.adminId,
      registeredAt: null,
      disabledAt: null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: employeeFaceProfiles.employeeId,
      set: {
        status: "pending",
        templateCiphertext: null,
        templateIv: null,
        templateTag: null,
        embeddingDim: input.model.embeddingDim,
        modelId: input.model.modelId,
        modelVersion: input.model.modelVersion,
        sampleCount: 0,
        quality: {},
        consentConfirmedAt: input.consentConfirmedAt,
        enrolledByAdminId: input.adminId,
        registeredAt: null,
        disabledAt: null,
        updatedAt: new Date(),
      },
    })
    .returning({ id: employeeFaceProfiles.id });

  const profileId = rows[0]?.id;
  if (!profileId) return { ok: false, reason: "profile_not_found" };
  return { ok: true, profileId };
}

/**
 * Seals the captured samples and makes the registration live. Nothing is written before the
 * embeddings have been argued with — the shape check in `encodeFaceTemplate` is what keeps a
 * browser from storing an arbitrary blob under a column labelled biometric.
 */
export async function finishFaceEnrollment(input: {
  profileId: string;
  embeddings: readonly (readonly number[])[];
  /** Capture metadata only: sizes, blur and detection scores. Never an image. */
  quality: Record<string, unknown>;
}): Promise<{ ok: true; sampleCount: number } | { ok: false; reason: EnrollmentRefusal }> {
  const encoded = encodeFaceTemplate(input.embeddings);
  if ("error" in encoded) {
    await markEnrollmentFailed(input.profileId, encoded.error);
    return { ok: false, reason: encoded.error };
  }

  const payload: FaceTemplatePayload = encoded.sealed;
  const sealed = sealTemplatePayload(payload);
  const now = new Date();

  const rows = await getDb()
    .update(employeeFaceProfiles)
    .set({
      templateCiphertext: sealed.templateCiphertext,
      templateIv: sealed.templateIv,
      templateTag: sealed.templateTag,
      embeddingDim: payload.dim,
      sampleCount: payload.count,
      quality: input.quality,
      status: "registered",
      registeredAt: now,
      disabledAt: null,
      updatedAt: now,
    })
    .where(eq(employeeFaceProfiles.id, input.profileId))
    .returning({ employeeId: employeeFaceProfiles.employeeId });

  if (rows.length === 0) {
    // The slot was deleted, or switched off, while the camera was open. Either way the samples are
    // dropped here rather than stored against a registration nobody asked to keep.
    return { ok: false, reason: "profile_not_found" };
  }

  return { ok: true, sampleCount: payload.count };
}

/** Leaves the attempt on file as a failure, with the reason, so the table can say so too. */
export async function markEnrollmentFailed(
  profileId: string,
  reason: string,
): Promise<void> {
  await getDb()
    .update(employeeFaceProfiles)
    .set({
      status: "failed",
      quality: { lastFailure: reason, failedAt: new Date().toISOString() },
      updatedAt: new Date(),
    })
    .where(eq(employeeFaceProfiles.id, profileId));
}

/**
 * Switches a registration off without destroying the template, so the person stops being matched
 * but can be switched back on without standing in front of a camera again. Returns false when the
 * row was not in a state that could be disabled.
 */
export async function setFaceRegistrationActive(input: {
  profileId: string;
  active: boolean;
}): Promise<boolean> {
  const now = new Date();
  const rows = await getDb()
    .update(employeeFaceProfiles)
    .set({
      status: input.active ? "registered" : "disabled",
      disabledAt: input.active ? null : now,
      updatedAt: now,
    })
    .where(
      and(
        eq(employeeFaceProfiles.id, input.profileId),
        // A registration with no template behind it is not something to switch on or off.
        sql`${employeeFaceProfiles.templateCiphertext} is not null`,
      ),
    )
    .returning({ id: employeeFaceProfiles.id });

  return rows.length > 0;
}
