"use client";

import { XCircle } from "lucide-react";
import { FilterChoice, SearchBox, useFilterParams } from "@/components/ui/filter-controls";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";

const KEYS = ["q", "status", "employee", "department"];

export type FilterOption = { value: string; label: string };

/**
 * The registration status and the employee status are two different questions — a person can be
 * active on the roster and still have no face on file — so they get two selects and two URL keys
 * rather than one compromise control.
 */
export function FaceFilters({
  departments,
  resultLabel,
}: {
  departments: FilterOption[];
  resultLabel: string;
}) {
  const { clear, isFiltered, pending } = useFilterParams();

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
        <SearchBox
          className="col-span-2"
          label="Search faces"
          placeholder="Name, code, designation or department"
        />
        <FilterChoice
          allLabel="Any registration"
          className="col-span-2 sm:col-span-1"
          label="Registration status"
          options={[
            { value: "registered", label: "Registered" },
            { value: "pending", label: "Pending" },
            { value: "failed", label: "Failed" },
            { value: "disabled", label: "Disabled" },
            { value: "not_registered", label: "Not registered" },
          ]}
          paramKey="status"
        />
        <FilterChoice
          allLabel="Any employee"
          className="col-span-2 sm:col-span-1"
          label="Employee status"
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
          paramKey="employee"
        />
        <FilterChoice
          allLabel="All departments"
          className="col-span-2 sm:col-span-1"
          label="Department"
          options={[...departments, { value: "none", label: UNTITLED_DEPARTMENT }]}
          paramKey="department"
        />
        {isFiltered(KEYS) ? (
          <button
            className="inline-flex h-10 shrink-0 items-center gap-1.5 justify-self-start rounded-[8px] px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
            onClick={() => clear(KEYS)}
            type="button"
          >
            <XCircle className="size-4" aria-hidden />
            Clear filters
          </button>
        ) : null}
      </div>
      <p className="text-xs text-ink-soft" role="status">
        {pending ? "Updating…" : resultLabel}
      </p>
    </div>
  );
}
