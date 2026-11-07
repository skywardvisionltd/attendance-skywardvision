"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import {
  publishProfile,
  regenerateProfileLink,
  revokeProfileLink,
  saveProfileDetails,
  saveProfileVisibility,
  setCardProfileQr,
  setDirectoryListing,
  setProfilePassword,
  unpublishProfile,
} from "@/server/profiles";
import {
  employeeRefSchema,
  fieldErrors,
  PUBLIC_PROFILE_FIELDS,
  publicProfileSchema,
  type PublicProfileField,
  sharePasswordSchema,
} from "@/server/validation";
import type { FormState } from "@/server/actions/auth";

/**
 * Every write here changes what a public URL serves, so the roster, the directory screen and the
 * employee page all re-read. The public pages render per request and need no invalidation.
 *
 * No action returns a share URL: an action's return value is serialized to the browser, and the
 * link behind it is a secret. The re-rendered page shows it instead, server-side.
 */
function revalidateProfile(employeeId: string) {
  revalidatePath("/dashboard/public-profiles");
  revalidatePath("/dashboard/directory");
  revalidatePath(`/dashboard/employees/${employeeId}`);
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function employeeIdFrom(formData: FormData) {
  return employeeRefSchema.safeParse({ employeeId: text(formData, "employeeId") });
}

/** One skill per line, or comma separated; blank entries are dropped rather than rejected. */
function readSkills(formData: FormData): string[] {
  return text(formData, "skills")
    .split(/[\n,]/)
    .map((skill) => skill.trim())
    .filter((skill) => skill.length > 0);
}

/**
 * Link rows arrive as parallel lists because the form renders a fixed grid of labelled inputs. A
 * row where both boxes are empty is an unused slot, not a validation failure.
 */
function readLinks(formData: FormData): { label: string; url: string }[] {
  const labels = formData.getAll("linkLabel").map(String);
  const urls = formData.getAll("linkUrl").map(String);

  return labels
    .map((label, index) => ({ label, url: urls[index] ?? "" }))
    .filter((link) => link.label.trim() !== "" || link.url.trim() !== "");
}

export async function saveProfileDetailsAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const parsed = publicProfileSchema.safeParse({
    employeeId: text(formData, "employeeId"),
    biography: text(formData, "biography"),
    skills: readSkills(formData),
    links: readLinks(formData),
  });

  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };

  await saveProfileDetails(parsed.data.employeeId, admin.id, {
    biography: parsed.data.biography,
    skills: parsed.data.skills,
    links: parsed.data.links,
  });
  revalidateProfile(parsed.data.employeeId);

  return { ok: true, message: "Profile text saved." };
}

/**
 * Unchecked boxes are absent from FormData, which is exactly the answer we want: a field is public
 * only when the admin ticked it. Nothing here can widen visibility by omission.
 */
export async function saveProfileVisibilityAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeIdFrom(formData);
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  const visibility = Object.fromEntries(
    PUBLIC_PROFILE_FIELDS.map((field) => [field, formData.get(field) === "on"]),
  ) as Record<PublicProfileField, boolean>;

  await saveProfileVisibility(ref.data.employeeId, admin.id, visibility);
  revalidateProfile(ref.data.employeeId);

  const shown = PUBLIC_PROFILE_FIELDS.filter((field) => visibility[field]).length;

  return { ok: true, message: `Visibility saved: ${shown} of ${PUBLIC_PROFILE_FIELDS.length} fields public.` };
}

export async function setDirectoryListingAction(
  employeeId: string,
  enabled: boolean,
): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeRefSchema.safeParse({ employeeId });
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  await setDirectoryListing(ref.data.employeeId, admin.id, enabled);
  revalidateProfile(ref.data.employeeId);

  return {
    ok: true,
    message: enabled
      ? "Approved for the public directory, once this profile is published."
      : "Removed from the public directory.",
  };
}

export async function setCardProfileQrAction(
  employeeId: string,
  enabled: boolean,
): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeRefSchema.safeParse({ employeeId });
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  await setCardProfileQr(ref.data.employeeId, admin.id, enabled);
  revalidateProfile(ref.data.employeeId);

  return {
    ok: true,
    message: enabled
      ? "The employee card will carry this profile's QR code."
      : "The profile QR code is off the employee card.",
  };
}

export async function publishProfileAction(employeeId: string): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeRefSchema.safeParse({ employeeId });
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  const { linkCreated } = await publishProfile(ref.data.employeeId, admin.id);
  revalidateProfile(ref.data.employeeId);

  return {
    ok: true,
    message: linkCreated
      ? "Profile published. A share link was generated for it and is shown above."
      : "Profile published. The existing share link now opens it.",
  };
}

export async function unpublishProfileAction(employeeId: string): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeRefSchema.safeParse({ employeeId });
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  await unpublishProfile(ref.data.employeeId, admin.id);
  revalidateProfile(ref.data.employeeId);

  return { ok: true, message: "Unpublished. The share link no longer opens the profile." };
}

/**
 * Revocation is the stronger answer: the URL is retired, not just switched off. It is what an admin
 * needs when a link has already been forwarded somewhere.
 */
export async function revokeProfileLinkAction(employeeId: string): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeRefSchema.safeParse({ employeeId });
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  const hadLink = await revokeProfileLink(ref.data.employeeId, admin.id);
  revalidateProfile(ref.data.employeeId);

  return {
    ok: true,
    message: hadLink
      ? "Link revoked. Anyone holding the old address is now turned away."
      : "Marked revoked. This profile had no link to retire.",
  };
}

export async function regenerateProfileLinkAction(employeeId: string): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeRefSchema.safeParse({ employeeId });
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  const { status } = await regenerateProfileLink(ref.data.employeeId, admin.id);
  revalidateProfile(ref.data.employeeId);

  return {
    ok: true,
    message:
      status === "published"
        ? "New link generated and live. The previous address stopped working."
        : "New link generated. It stays closed until the profile is published.",
  };
}

/**
 * The same form sets and clears the gate, so `intent` decides which. A password never comes back
 * out of this file — only whether protection is on.
 */
export async function setProfilePasswordAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const admin = await requireAdmin();

  const ref = employeeIdFrom(formData);
  if (!ref.success) return { ok: false, errors: fieldErrors(ref.error.issues) };

  if (text(formData, "intent") === "remove") {
    await setProfilePassword(ref.data.employeeId, admin.id, null);
    revalidateProfile(ref.data.employeeId);
    return { ok: true, message: "Password protection removed from this link." };
  }

  const password = sharePasswordSchema.safeParse({ password: text(formData, "password") });
  if (!password.success) return { ok: false, errors: fieldErrors(password.error.issues) };

  await setProfilePassword(ref.data.employeeId, admin.id, password.data.password);
  revalidateProfile(ref.data.employeeId);

  return { ok: true, message: "Password set. Visitors now need it to open this profile." };
}
