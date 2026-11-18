import { CreditCard, Download, QrCode } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/states";
import type { PublicCredentialState } from "@/server/public-downloads";
import type { PublicProfileView } from "@/server/public-profile";

/**
 * The section that lets whoever holds the profile address take the QR code and the ID card with them,
 * without asking an admin to sign in and print. It is handed the credential's *state* and nothing
 * else: the token behind the code stays on the server and reaches the browser only as the image file
 * these buttons open, so the payload never appears in the DOM or in a link.
 */
export function ProfileDownloads({
  profile,
  baseHref,
  state,
}: {
  profile: PublicProfileView;
  /** `/employee/<slug>` or `/p/<token>`; every file below hangs off it. */
  baseHref: string;
  state: PublicCredentialState;
}) {
  if (state === "none") return null;

  if (state === "unreadable") {
    return (
      <Card>
        <ErrorState
          body="The code on file for this employee cannot be drawn right now. The portal administrator can issue a new one, and it will appear here."
          title="QR code not available"
        />
      </Card>
    );
  }

  // A card with no approved name and no approved code would print blank, so only the code is offered.
  const canPrintCard = Boolean(profile.displayName || profile.employeeCode);
  const qrHref = `${baseHref}/qr`;

  return (
    <Card>
      <CardHeader
        description="Take the check-in code or the printable card — no admin login needed to download either one."
        title="QR code and profile card"
      />

      <div className="flex flex-wrap items-center gap-2">
        <ButtonLink
          className="min-h-9"
          href={`${qrHref}?format=png`}
          prefetch={false}
          size="sm"
          variant="secondary"
        >
          <QrCode className="size-4" aria-hidden />
          QR code (PNG)
        </ButtonLink>
        <ButtonLink
          className="min-h-9"
          href={`${qrHref}?format=svg`}
          prefetch={false}
          size="sm"
          variant="secondary"
        >
          <Download className="size-4" aria-hidden />
          QR code (SVG)
        </ButtonLink>
        {canPrintCard ? (
          <ButtonLink
            className="min-h-9"
            href={`${baseHref}/card`}
            prefetch={false}
            size="sm"
            variant="secondary"
          >
            <CreditCard className="size-4" aria-hidden />
            Profile card (PDF)
          </ButtonLink>
        ) : null}
      </div>

      <p className="mt-4 text-xs leading-relaxed text-ink-faint">
        The QR file is a live attendance credential: whoever holds it can check this employee in and
        out. Regenerating the code in the admin dashboard stops every copy already downloaded.
      </p>
    </Card>
  );
}
