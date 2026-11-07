import { BrandLogo } from "@/components/brand/brand";
import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-[12px] border border-line bg-surface p-6 shadow-card">
        <BrandLogo heightClass="h-8" />
        <h1 className="mt-5 text-lg font-semibold tracking-tight text-navy">
          Nothing lives at this address
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          The page was moved, the link is out of date, or the record it pointed at no longer
          exists. Everything else is still where it was.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <ButtonLink href="/dashboard">Back to overview</ButtonLink>
          <ButtonLink href="/dashboard/employees" variant="secondary">
            View employees
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
