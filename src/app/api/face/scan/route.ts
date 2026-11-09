import { NextResponse } from "next/server";
import { getAdmin } from "@/lib/auth";
import { recognizeFrame } from "@/server/face-capture";
import { logWarn } from "@/server/log";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * One camera frame in, one recognition decision out.
 *
 * This is the only way a face reaches the matcher now. The browser used to run the models itself and
 * post the resulting numbers here, which meant the gallery was compared against a value the server
 * had no part in producing; pixels are the honest input, and the two models that turn them into a
 * match run in this process, on the weights the owner placed in `public/models/`.
 *
 * What leaves it is a decision and a name, never a template: the embedding, the landmarks and the
 * frame itself are dropped when the function returns.
 */
export async function POST(request: Request) {
  const admin = await getAdmin();
  if (!admin) {
    // Drain the frame before answering. A 401 written while the body is still arriving resets the
    // connection, and the scanner would report a broken network rather than an ended session.
    await request.arrayBuffer().catch(() => undefined);
    return NextResponse.json(
      { message: "The session that opened this scanner has ended. Sign in again." },
      { status: 401, headers: NO_STORE },
    );
  }

  const body = new Uint8Array(await request.arrayBuffer());
  const scannerId = new URL(request.url).searchParams.get("scannerId");

  try {
    const result = await recognizeFrame({ body, adminId: admin.id, scannerId });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (error) {
    logWarn("face.scan_failed", { adminId: admin.id, detail: String(error) });
    return NextResponse.json(
      {
        kind: "error",
        message: "Recognition did not complete. The problem is recorded in the server log.",
      },
      { status: 500, headers: NO_STORE },
    );
  }
}
