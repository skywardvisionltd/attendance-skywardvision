import { NextResponse } from "next/server";
import { getAdmin } from "@/lib/auth";
import { FACE_ENGINE_IDENTITY } from "@/lib/face-models";
import { describeFaceRuntime } from "@/server/face-runtime";
import { getSettings } from "@/server/queries/settings";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * What the recognition engine can currently do, in the nine states the runtime actually passes
 * through on its way up.
 *
 * Reading this does not wait for the models: `describeFaceRuntime()` reports what is known and starts
 * the load in the background if nothing has started it yet, which is why the page polls rather than
 * holding a render open for a few seconds. The answer carries no filesystem paths and none of the
 * runtime's own error wording — those stay in the process log — and the states are the same whether
 * the cause is a missing package, a missing weight or a model that loaded but could not run.
 */
export async function GET() {
  const admin = await getAdmin();
  if (!admin) {
    return NextResponse.json(
      { message: "The recognition status is only visible to a signed-in administrator." },
      { status: 401, headers: NO_STORE },
    );
  }

  const settings = await getSettings();
  const report = describeFaceRuntime();

  return NextResponse.json(
    {
      ...report,
      recognitionEnabled: settings.faceRecognitionEnabled,
      modelId: FACE_ENGINE_IDENTITY.modelId,
      modelVersion: FACE_ENGINE_IDENTITY.modelVersion,
    },
    { headers: NO_STORE },
  );
}
