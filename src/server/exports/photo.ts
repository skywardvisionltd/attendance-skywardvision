import "server-only";
import { lookup } from "node:dns/promises";

/**
 * An admin pastes a photograph URL and the portal is expected to render it into a PDF, which means
 * the server has to make the request. That is exactly the shape of an SSRF hole, so the rules here
 * are strict: public https only, no redirects, one content type whitelist, a hard size cap.
 */
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 6 * 1024 * 1024;
const ALLOWED_MEDIA = new Map([
  ["image/png", "PNG" as const],
  ["image/jpeg", "JPEG" as const],
]);

export type Photograph = { buffer: Buffer; format: "PNG" | "JPEG" };

/** IPv4/IPv6 ranges that must never be reached from a URL an admin typed into a form field. */
function isPublicAddress(address: string): boolean {
  if (address.includes(":")) {
    const lower = address.toLowerCase();
    // Loopback ::1, unspecified ::, and the unique-local / link-local blocks Node reports verbatim.
    if (/^(::1?|::f{4}:127\.|\[?::)/.test(lower)) return false;
    if (/^(fe80|fc|fd|fe[89ab])/i.test(lower.replace(/^\[?/, ""))) return false;
    return true;
  }

  const parts = address.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }

  const [first = 0, second = 0] = parts;
  return !(
    first === 0 || // this network
    first === 10 || // private
    first === 127 || // loopback
    (first === 100 && second >= 64 && second <= 127) || // carrier-grade NAT
    (first === 169 && second === 254) || // link-local, includes the cloud metadata service
    (first === 172 && second >= 16 && second <= 31) || // private
    (first === 192 && second === 168) || // private
    (first === 198 && (second === 18 || second === 19)) || // benchmarking
    first >= 224 // multicast and reserved
  );
}

async function assertPublicHost(hostname: string): Promise<void> {
  // A literal address is judged directly; a name is resolved and every answer has to be public.
  if (/^[0-9.]+$/.test(hostname) || hostname.includes(":")) {
    if (!isPublicAddress(hostname.replace(/^\[|\]$/g, ""))) throw new Error("not a public host");
    return;
  }

  const records = await lookup(hostname, { all: true, verbatim: true });
  if (records.length === 0 || !records.every((record) => isPublicAddress(record.address))) {
    throw new Error("not a public host");
  }
}

/**
 * `null` for every reason a photograph cannot be used — the caller falls back to the initials
 * avatar, so an unreachable or disallowed URL never fails an export the admin asked for.
 */
export async function readPhotograph(raw: string | null | undefined): Promise<Photograph | null> {
  const href = raw?.trim();
  if (!href) return null;

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "") {
    return null;
  }

  try {
    await assertPublicHost(url.hostname);

    const response = await fetch(url, {
      // Following a redirect would let a public host hand us an internal one, and the answer is
      // simply discarded rather than retried against the new location.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "image/png, image/jpeg" },
      cache: "no-store",
    });

    if (!response.ok) return null;

    const declared = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const format = declared ? ALLOWED_MEDIA.get(declared) : undefined;
    if (!format) return null;

    const announced = Number(response.headers.get("content-length"));
    if (Number.isFinite(announced) && announced > MAX_BYTES) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) return null;

    return { buffer, format };
  } catch {
    return null;
  }
}
