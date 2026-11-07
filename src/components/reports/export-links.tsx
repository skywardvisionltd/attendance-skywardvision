import { FileSpreadsheet, FileText, Table2 } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { hrefWith, type Params } from "@/components/ui/pagination";

const FORMATS = [
  { value: "xlsx", label: "Excel", icon: FileSpreadsheet },
  { value: "csv", label: "CSV", icon: Table2 },
  { value: "pdf", label: "PDF", icon: FileText },
] as const;

/**
 * Downloads are ordinary links: the route handler re-checks the admin session and rebuilds the
 * rows from the same query string, so a file can never carry data the screen did not show.
 */
export function ExportLinks({
  basePath,
  params,
  overrides = {},
  size = "md",
}: {
  basePath: string;
  params: Params;
  overrides?: Params;
  size?: "sm" | "md";
}) {
  return (
    <>
      {FORMATS.map(({ value, label, icon: Icon }) => (
        <ButtonLink
          href={hrefWith(basePath, params, { ...overrides, format: value })}
          key={value}
          size={size}
          variant="secondary"
        >
          <Icon className="size-4" aria-hidden />
          {`Download ${label}`}
        </ButtonLink>
      ))}
    </>
  );
}
