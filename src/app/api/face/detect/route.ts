import { NextResponse } from "next/server";
import { getAdmin } from "@/lib/auth";
import { countFacesInFrame } from "@/server/face-capture";
import { logWarn } from "@/server/log";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * "Is there exactly one face in this frame?" — asked between captures while the administrator is
 * still standing at the camera with the employee.
 *
 * It answers a count and nothing else. No embedding is computed, no gallery is read and no identity
 * is looked up, so a preview cannot be turned into a way to enumerate who is registered. The frame
 * is decoded, measured and discarded in the same request.
 */
export async function POST(request: Request) {
  const admin = await getAdmin();
  if (!admin) {
    // Drain the frame before answering, so the refusal reaches the browser as a refusal.
    await request.arrayBuffer().catch(() => undefined);
    return NextResponse.json(
      { message: "The session that opened this camera has ended. Sign in again." },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = new Uint8Array(await request.arrayBuffer());

  try {
    const result = await countFacesInFrame(body);
    if ("error" in result) {
      return NextResponse.json({ message: result.error }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    logWarn("face.detect_failed", { adminId: admin.id, detail: String(error) });
    return NextResponse.json(
      { message: "The frame could not be checked. The problem is recorded in the server log." },
      { status: 500, headers: NO_STORE },
    );
  }
}
