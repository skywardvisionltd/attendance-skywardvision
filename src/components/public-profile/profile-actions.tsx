"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { GlobeOff, Link2, Pencil, RefreshCw, ShieldOff, UserRound, Users } from "lucide-react";
import { ActionMenu, type MenuItem } from "@/components/ui/menu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { FormOutcome } from "@/components/ui/form-outcome";
import {
  publishProfileAction,
  regenerateProfileLinkAction,
  revokeProfileLinkAction,
  setCardProfileQrAction,
  setDirectoryListingAction,
  unpublishProfileAction,
} from "@/server/actions/profiles";
import type { ProfileStatus } from "@/server/profiles";
import type { FormState } from "@/server/actions/auth";

type LinkMode = "publish" | "unpublish" | "regenerate" | "revoke";

/** Everything except opening a page, which is the one write that needs no second thought. */
type ConfirmMode = Exclude<LinkMode, "publish">;

export type ProfileFacts = {
  employeeId: string;
  employeeName: string;
  status: ProfileStatus;
  hasLink: boolean;
};

const linkModes: Record<LinkMode, (employeeId: string) => Promise<FormState>> = {
  publish: publishProfileAction,
  unpublish: unpublishProfileAction,
  regenerate: regenerateProfileLinkAction,
  revoke: revokeProfileLinkAction,
};

function confirmCopy(mode: Exclude<LinkMode, "publish">, facts: ProfileFacts) {
  const strong = <span className="font-semibold text-navy">{facts.employeeName}</span>;

  if (mode === "revoke") {
    return {
      title: "Revoke this profile link?",
      description: (
        <>
          The address for {strong} stops resolving for everyone holding it, including anyone it was
          forwarded to. The profile and its approved text are kept, and a new link can be generated
          later.
        </>
      ),
      confirm: "Revoke link",
      variant: "danger" as const,
    };
  }

  if (mode === "regenerate") {
    return {
      title: facts.hasLink ? "Generate a new link?" : "Generate a share link?",
      description: facts.hasLink ? (
        <>
          A new private link is created for {strong} and the previous one stops working in the same
          step. The readable <span className="numeric">/employee/</span> address keeps opening the
          same page. Anything handed out as the private link — printed cards, messages, bookmarks —
          has to be replaced.
        </>
      ) : (
        <>A new private link is created for {strong}. It only opens once the profile is published.</>
      ),
      confirm: facts.hasLink ? "Generate new link" : "Create link",
      variant: "primary" as const,
    };
  }

  return {
    title: "Unpublish this profile?",
    description: (
      <>
        The public page for {strong} stops opening for visitors immediately. The link and the
        approved text stay as they are, so publishing again restores it at the same address.
      </>
    ),
    confirm: "Unpublish",
    variant: "danger" as const,
  };
}

/**
 * One transition, one notice and one confirmation dialog, shared by the detail-page buttons and the
 * roster menu. No action returns the new address: the page re-renders and the link panel shows it
 * server-side, where the secret does not have to cross into a client prop.
 */
function useProfileLinkWrites(facts: ProfileFacts) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<FormState | null>(null);
  const [confirming, setConfirming] = useState<ConfirmMode | null>(null);

  const run = (mode: LinkMode) => {
    startTransition(async () => {
      const result = await linkModes[mode](facts.employeeId);
      setConfirming(null);
      setNotice(result);
      if (result.ok) router.refresh();
    });
  };

  const choose = (mode: LinkMode) => {
    setNotice(null);
    // Publishing only opens a page; the other three break an address or stop it resolving.
    if (mode === "publish") run(mode);
    else setConfirming(mode);
  };

  return { choose, confirming, notice, pending, run, setConfirming };
}

function LinkConfirmDialog({
  confirming,
  facts,
  onClose,
  onRun,
  pending,
}: {
  confirming: "unpublish" | "regenerate" | "revoke" | null;
  facts: ProfileFacts;
  onClose: () => void;
  onRun: () => void;
  pending: boolean;
}) {
  if (!confirming) return null;
  const copy = confirmCopy(confirming, facts);

  return (
    <ConfirmDialog
      description={copy.description}
      footer={
        <>
          <Button onClick={onClose} size="sm" variant="secondary">
            Cancel
          </Button>
          <Button disabled={pending} onClick={onRun} size="sm" variant={copy.variant}>
            {pending ? "Working…" : copy.confirm}
          </Button>
        </>
      }
      onClose={onClose}
      open
      title={copy.title}
    />
  );
}

/** Buttons beside the link panel on the employee record. */
export function ProfileLinkActions({ facts }: { facts: ProfileFacts }) {
  const { choose, confirming, notice, pending, run, setConfirming } = useProfileLinkWrites(facts);

  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {facts.status === "published" ? (
          <Button disabled={pending} onClick={() => choose("unpublish")} size="sm" variant="secondary">
            <GlobeOff className="size-4" aria-hidden />
            Unpublish
          </Button>
        ) : (
          <Button disabled={pending} onClick={() => choose("publish")} size="sm" variant="primary">
            <Link2 className="size-4" aria-hidden />
            Publish profile
          </Button>
        )}

        {/* Replaced by the address editor for a profile that already has a link: the readable
            address is the one handed out now, and minting a fresh token is a repair job, not a
            routine one. It stays available here for a link that is missing or unopenable. */}
        {!facts.hasLink ? (
          <Button
            disabled={pending}
            onClick={() => choose("regenerate")}
            size="sm"
            variant="secondary"
          >
            <RefreshCw className="size-4" aria-hidden />
            Generate link
          </Button>
        ) : null}

        {facts.hasLink ? (
          <Button disabled={pending} onClick={() => choose("revoke")} size="sm" variant="danger">
            <ShieldOff className="size-4" aria-hidden />
            Revoke link
          </Button>
        ) : null}
      </div>

      {notice ? <FormOutcome state={notice} /> : null}

      <LinkConfirmDialog
        confirming={confirming}
        facts={facts}
        onClose={() => setConfirming(null)}
        onRun={() => confirming && run(confirming)}
        pending={pending}
      />
    </div>
  );
}

/** Audience switches: both are reversible and neither touches the employee record. */
export function ProfileAudienceActions({
  cardProfileQr,
  employeeId,
  employeeName,
  directoryListing,
}: {
  cardProfileQr: boolean;
  employeeId: string;
  employeeName: string;
  directoryListing: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<FormState | null>(null);

  const toggle = (
    write: (employeeId: string, enabled: boolean) => Promise<FormState>,
    enabled: boolean,
  ) => {
    startTransition(async () => {
      setNotice(await write(employeeId, enabled));
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={pending}
          onClick={() => toggle(setDirectoryListingAction, !directoryListing)}
          size="sm"
          variant={directoryListing ? "secondary" : "primary"}
        >
          <Users className="size-4" aria-hidden />
          {directoryListing ? "Remove from directory" : "List in directory"}
        </Button>
        <Button
          disabled={pending}
          onClick={() => toggle(setCardProfileQrAction, !cardProfileQr)}
          size="sm"
          variant={cardProfileQr ? "secondary" : "primary"}
        >
          <Link2 className="size-4" aria-hidden />
          {cardProfileQr ? "Take profile QR off card" : "Put profile QR on card"}
        </Button>
      </div>

      <p className="text-xs leading-relaxed text-ink-faint">
        Listing puts {employeeName} on the public directory only while their profile is published
        and their employee record is active.
      </p>

      {notice ? <FormOutcome state={notice} /> : null}
    </div>
  );
}

/** The row menu on the public-profile roster. */
export function ProfileRowActions({
  directoryListing,
  facts,
}: {
  directoryListing: boolean;
  facts: ProfileFacts;
}) {
  const router = useRouter();
  const { choose, confirming, pending, run, setConfirming } = useProfileLinkWrites(facts);
  const [toggling, startToggling] = useTransition();

  const items: MenuItem[] = [
    {
      kind: "link",
      label: "Open employee record",
      href: `/dashboard/employees/${facts.employeeId}`,
      icon: UserRound,
    },
    {
      kind: "link",
      label: "Edit profile text",
      href: `/dashboard/employees/${facts.employeeId}#public-profile`,
      icon: Pencil,
    },
    {
      kind: "action",
      label: facts.status === "published" ? "Unpublish profile" : "Publish profile",
      icon: facts.status === "published" ? GlobeOff : Link2,
      onSelect: () => choose(facts.status === "published" ? "unpublish" : "publish"),
    },
    {
      kind: "action",
      label: directoryListing ? "Remove from directory" : "List in directory",
      icon: Users,
      onSelect: () => {
        startToggling(async () => {
          await setDirectoryListingAction(facts.employeeId, !directoryListing);
          router.refresh();
        });
      },
    },
    {
      kind: "action",
      label: facts.hasLink ? "Generate new link" : "Generate link",
      icon: RefreshCw,
      onSelect: () => choose("regenerate"),
    },
    {
      kind: "action",
      label: "Revoke link",
      icon: ShieldOff,
      tone: facts.hasLink ? "danger" : "default",
      onSelect: () => choose("revoke"),
    },
  ];

  return (
    <>
      <ActionMenu items={items} label={`Public profile actions for ${facts.employeeName}`} />
      <LinkConfirmDialog
        confirming={confirming}
        facts={facts}
        onClose={() => setConfirming(null)}
        onRun={() => confirming && run(confirming)}
        pending={pending || toggling}
      />
    </>
  );
}
