import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getAdmin } from "@/lib/auth";
import { enrollFromFrames } from "@/server/face-capture";
import { faceEnrollmentSchema } from "@/server/validation";
import { logInfo, logWarn } from "@/server/log";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** A registration is a handful of frames, and the sealing layer caps the same number. */
const MAX_FRAMES = 12;

/**
 * Turns a capture session into a stored template.
 *
 * The browser sends the frames it showed the administrator and the consent tick; everything that
 * actually lands in `employee_face_profiles` is computed here — detection, alignment, embedding,
 * dimension, model stamp. That order matters: a template the server did not derive from a frame it
 * looked at is a number someone typed in, and it would be matched against colleagues for years.
 *
 * The write itself is the one that has always existed (`startFaceEnrollment` then
 * `finishFaceEnrollment`), so a half-finished registration still leaves a row that says so.
 */
export async function POST(request: Request) {
  const admin = await getAdmin();
  if (!admin) {
    // Read the upload to throw it away. A refused 401 written while twelve frames are still in
    // flight resets the socket instead of reaching the browser, and the wizard would then report a
    // network problem where the truth is that the session ended.
    await request.arrayBuffer().catch(() => undefined);
    return NextResponse.json(
      { ok: false, message: "The session that opened this camera has ended. Sign in again." },
      { status: 401, headers: NO_STORE },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, message: "The captured frames did not arrive as an upload." },
      { status: 400, headers: NO_STORE },
    );
  }

  const parsed = faceEnrollmentSchema.safeParse({
    employeeId: form.get("employeeId") ?? "",
    consentConfirmed: form.get("consentConfirmed") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Choose an active employee and confirm consent before saving." },
      { status: 400, headers: NO_STORE },
    );
  }

  const files = form
    .getAll("frames")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (files.length === 0) {
    return NextResponse.json(
      { ok: false, message: "No captured frames arrived with this registration." },
      { status: 400, headers: NO_STORE },
    );
  }
  if (files.length > MAX_FRAMES) {
    return NextResponse.json(
      { ok: false, message: `A registration takes at most ${MAX_FRAMES} frames.` },
      { status: 400, headers: NO_STORE },
    );
  }

  const frames = await Promise.all(
    files.map(async (file) => new Uint8Array(await file.arrayBuffer())),
  );

  try {
    const outcome = await enrollFromFrames({
      employeeId: parsed.data.employeeId,
      adminId: admin.id,
      frames,
    });

    if (!outcome.ok) {
      return NextResponse.json(outcome, { status: 400, headers: NO_STORE });
    }

    revalidatePath("/dashboard/face-scanner/faces");
    logInfo("face.enrolled", {
      employeeId: parsed.data.employeeId,
      profileId: outcome.profileId,
      samples: outcome.sampleCount,
      model: outcome.modelId,
    });

    return NextResponse.json(outcome, { headers: NO_STORE });
  } catch (error) {
    logWarn("face.enroll_failed", { adminId: admin.id, detail: String(error) });
    return NextResponse.json(
      {
        ok: false,
        message: "The registration could not be saved. The problem is recorded in the server log.",
      },
      { status: 500, headers: NO_STORE },
    );
  }
}
