import { ExternalLink } from "lucide-react";
import { CopyLinkButton } from "@/components/ui/copy-link";
import { ButtonLink } from "@/components/ui/button";
import { Field, controlClass } from "@/components/ui/field";
import { ErrorState } from "@/components/ui/states";
import { formatInstant } from "@/lib/time";

export type ShareLinkView = {
  state: "live" | "none" | "unreadable";
  url: string | null;
  issuedAt: Date | null;
};

/**
 * Renders the address on the server so the secret stays in the HTML the admin is looking at. The
 * copy button reads it back out of the DOM rather than receiving it as a prop.
 */
export function ShareLinkPanel({
  description,
  fieldId = "share-link-field",
  label,
  link,
  timeZone,
}: {
  label: string;
  description: string;
  /**
   * The employee page shows two of these at once, so the id cannot be hardcoded: two inputs with
   * one id leaves the second without a label for a screen reader.
   */
  fieldId?: string;
  link: ShareLinkView;
  timeZone: string;
}) {
  if (link.state === "unreadable") {
    return (
      <ErrorState
        body="A link is on file but the sealing key no longer opens it, so the address cannot be shown. Generating a new one is the only fix — the old address stops working either way."
        title="The stored link cannot be displayed"
      />
    );
  }

  if (link.state === "none" || !link.url) {
    return (
      <p className="rounded-[8px] border border-dashed border-line bg-canvas/60 px-3.5 py-3 text-sm text-ink-soft">
        No link yet. Generating one, or publishing, creates it.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-share-link>
      <Field htmlFor={fieldId} label={label}>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${controlClass} numeric min-w-0 flex-1 text-xs`}
            id={fieldId}
            readOnly
            value={link.url}
          />
          <CopyLinkButton />
          <ButtonLink
            href={link.url}
            rel="noreferrer noopener"
            size="sm"
            target="_blank"
            variant="secondary"
          >
            <ExternalLink className="size-4" aria-hidden />
            Open
          </ButtonLink>
        </div>
      </Field>
      <p className="text-xs leading-relaxed text-ink-faint">
        {description}
        {link.issuedAt ? (
          <span className="numeric"> · Link generated {formatInstant(link.issuedAt, timeZone)} {timeZone}</span>
        ) : null}
      </p>
    </div>
  );
}
