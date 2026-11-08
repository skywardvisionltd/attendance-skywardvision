import "server-only";
import { headers } from "next/headers";

/**
 * Share links are meant to be handed to somebody else, so they have to be absolute. The base comes
 * from the request the admin is looking at, which keeps dev, staging and production honest without
 * a second config file. `APP_URL` overrides it when a proxy hides the public host — set it there
 * rather than trusting `x-forwarded-host`, which the client can influence.
 */
export async function publicBaseUrl(): Promise<string> {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");

  const head = await headers();
  const host = head.get("host")?.trim() ?? "";

  // A host we cannot render as a URL is a misconfigured proxy, not something to guess around.
  if (!/^[A-Za-z0-9.-]+(:\d{2,5})?$/.test(host)) {
    throw new Error(
      "Could not work out the public host from the request. Set APP_URL in .env.local to the address visitors use.",
    );
  }

  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  return `${local ? "http" : "https"}://${host}`;
}

/**
 * The two public paths, defined once so a redirect and a shareable URL can never disagree about
 * where a visitor lives. These take the raw secret, so they belong server-side only.
 */
export function profilePath(token: string): string {
  return `/p/${token}`;
}

export function directoryPath(token: string): string {
  return `/directory/${token}`;
}

/** The readable, unlisted-secret address of one person's public profile. */
export function employeePath(slug: string): string {
  return `/employee/${slug}`;
}

export function employeeUrl(base: string, slug: string): string {
  return `${base}${employeePath(slug)}`;
}

export function profileUrl(base: string, token: string): string {
  return `${base}${profilePath(token)}`;
}

export function directoryUrl(base: string, token: string): string {
  return `${base}${directoryPath(token)}`;
}
