import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  departments,
  employeeFaceProfiles,
  employees,
} from "@/db/schema";
import { openFaceTemplate, sealFaceTemplate } from "@/lib/face-secret";

/**
 * Turning captured embeddings into the bytes that go into `employee_face_profiles`, and back again
 * inside a recognition request. Everything here runs on the server; an embedding that leaves this
 * file travels no further than the matcher.
 *
 * The wire format is Float32 base64 rather than a JSON array of numbers: one 512-d embedding is
 * 680 encoded characters instead of roughly 9 kilobytes of decimal text, and the encoder's own
 * output precision is float32 anyway, so nothing is lost that was ever there.
 */

const MAX_SAMPLES = 12;
const MAX_DIMENSION = 4096;

export type FaceTemplatePayload = {
  dim: number;
  count: number;
  /** Little-endian float32 samples, concatenated in enrollment order. */
  data: string;
};

export type TemplateError =
  | "no_samples"
  | "too_many_samples"
  | "bad_dimension"
  | "not_finite"
  | "inconsistent_dimensions";

/**
 * Validates before it seals. Everything about a captured embedding arrives from a browser, so a
 * template is only ever written after its shape has been argued with — an array of strings, a
 * 10-million-wide vector or a NaN would otherwise sit in the table until the first match tried to
 * read it.
 */
export function encodeFaceTemplate(
  embeddings: readonly (readonly number[])[],
): { sealed: FaceTemplatePayload } | { error: TemplateError } {
  if (embeddings.length === 0) return { error: "no_samples" };
  if (embeddings.length > MAX_SAMPLES) return { error: "too_many_samples" };

  const dim = embeddings[0]!.length;
  if (dim === 0 || dim > MAX_DIMENSION) return { error: "bad_dimension" };

  for (const sample of embeddings) {
    if (sample.length !== dim) return { error: "inconsistent_dimensions" };
    for (const value of sample) {
      if (!Number.isFinite(value)) return { error: "not_finite" };
    }
  }

  const buffer = Buffer.alloc(dim * embeddings.length * 4);
  embeddings.forEach((sample, index) => {
    sample.forEach((value, offset) => {
      buffer.writeFloatLE(value, (index * dim + offset) * 4);
    });
  });

  const payload: FaceTemplatePayload = {
    dim,
    count: embeddings.length,
    data: buffer.toString("base64"),
  };

  return { sealed: payload };
}

/** Opens one stored row. A row sealed under a different key throws rather than mis-matching. */
export function decodeFaceTemplate(payload: FaceTemplatePayload): Float32Array[] {
  const { dim, count, data } = payload;
  if (!Number.isInteger(dim) || dim <= 0 || dim > MAX_DIMENSION) {
    throw new Error(`Face template dimension out of range: ${dim}`);
  }
  if (!Number.isInteger(count) || count <= 0 || count > MAX_SAMPLES) {
    throw new Error(`Face template sample count out of range: ${count}`);
  }

  const buffer = Buffer.from(data, "base64");
  if (buffer.length !== dim * count * 4) {
    throw new Error(
      `Face template payload is ${buffer.length} bytes, expected ${dim * count * 4}.`,
    );
  }

  const samples: Float32Array[] = [];
  for (let index = 0; index < count; index += 1) {
    const view = new Float32Array(buffer.buffer, buffer.byteOffset + index * dim * 4, dim);
    samples.push(new Float32Array(view));
  }
  return samples;
}

export function sealTemplatePayload(payload: FaceTemplatePayload) {
  const sealed = sealFaceTemplate(JSON.stringify(payload));
  return {
    templateCiphertext: sealed.ciphertext,
    templateIv: sealed.iv,
    templateTag: sealed.tag,
  };
}

export type StoredTemplate = {
  profileId: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  photoUrl: string | null;
  departmentName: string | null;
  designation: string | null;
  embeddingDim: number;
  modelVersion: string | null;
  samples: Float32Array[];
};

/**
 * The gallery a recognition request is matched against: every registered, enabled, active employee
 * whose template is still on file. Nothing is cached, which is the point — a remembered gallery
 * would go on matching a face the administrator had just switched off.
 */
const liveGalleryWhere = and(
  eq(employeeFaceProfiles.status, "registered"),
  eq(employees.status, "active"),
);

export async function loadMatchableTemplates(expectedDim: number): Promise<StoredTemplate[]> {
  const rows = await getDb()
    .select({
      profileId: employeeFaceProfiles.id,
      employeeId: employeeFaceProfiles.employeeId,
      employeeName: employees.fullName,
      employeeCode: employees.employeeCode,
      photoUrl: employees.photoUrl,
      designation: employees.designation,
      departmentName: departments.name,
      embeddingDim: employeeFaceProfiles.embeddingDim,
      modelVersion: employeeFaceProfiles.modelVersion,
      templateCiphertext: employeeFaceProfiles.templateCiphertext,
      templateIv: employeeFaceProfiles.templateIv,
      templateTag: employeeFaceProfiles.templateTag,
    })
    .from(employeeFaceProfiles)
    .innerJoin(employees, eq(employees.id, employeeFaceProfiles.employeeId))
    .leftJoin(departments, eq(departments.id, employees.departmentId))
    .where(liveGalleryWhere);

  const templates: StoredTemplate[] = [];
  for (const row of rows) {
    if (row.embeddingDim !== expectedDim) continue;
    if (!row.templateCiphertext || !row.templateIv || !row.templateTag) continue;

    let samples: Float32Array[];
    try {
      samples = decodeFaceTemplate(
        JSON.parse(
          openFaceTemplate({
            ciphertext: row.templateCiphertext,
            iv: row.templateIv,
            tag: row.templateTag,
          }),
        ) as FaceTemplatePayload,
      );
    } catch {
      // One unreadable registration must not take the whole scanner down. It is left out of the
      // gallery, so the person simply never matches until they are re-enrolled.
      continue;
    }

    templates.push({
      profileId: row.profileId,
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      employeeCode: row.employeeCode,
      photoUrl: row.photoUrl,
      departmentName: row.departmentName,
      designation: row.designation,
      embeddingDim: row.embeddingDim,
      modelVersion: row.modelVersion,
      samples,
    });
  }

  return templates;
}

