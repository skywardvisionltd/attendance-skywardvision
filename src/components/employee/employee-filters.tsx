"use client";

import { XCircle } from "lucide-react";
import { FilterChoice, SearchBox, useFilterParams } from "@/components/ui/filter-controls";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";

const KEYS = ["q", "status", "department"];

export type FilterOption = { value: string; label: string };

export function EmployeeFilters({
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
          label="Search employees"
          placeholder="Name, code, email or department"
        />
        <FilterChoice
          allLabel="All statuses"
          className="col-span-2 sm:col-span-1"
          label="Status"
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
          paramKey="status"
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
