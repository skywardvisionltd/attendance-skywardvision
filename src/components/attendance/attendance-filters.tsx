"use client";

import { XCircle } from "lucide-react";
import { FilterChoice, SearchBox, useFilterParams } from "@/components/ui/filter-controls";
import { controlClass } from "@/components/ui/field";
import { UNTITLED_DEPARTMENT } from "@/lib/department-label";

export const attendanceFilterKeys = ["q", "from", "to", "employee", "department", "status"];

export type FilterOption = { value: string; label: string };

/**
 * The date inputs show the range the server actually used — an unset param means
 * "today", so the field is prefilled instead of looking empty while a day is displayed.
 */
function DateInput({
  id,
  label,
  paramKey,
  value,
}: {
  id: string;
  label: string;
  paramKey: string;
  value: string;
}) {
  const { set } = useFilterParams();

  return (
    <div className="min-w-0 flex-1 sm:flex-none">
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <input
        className={`${controlClass} numeric w-full sm:w-[9.75rem]`}
        id={id}
        onChange={(event) => set({ [paramKey]: event.target.value })}
        type="date"
        value={value}
      />
    </div>
  );
}

export function AttendanceFilters({
  departments,
  employees,
  from,
  to,
  resultLabel,
}: {
  departments: FilterOption[];
  employees: FilterOption[];
  from: string;
  to: string;
  resultLabel: string;
}) {
  const { clear, isFiltered, pending } = useFilterParams();

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
        <SearchBox className="col-span-2" label="Search attendance" placeholder="Name, code or designation" />
        <DateInput id="filter-from" label="From date" paramKey="from" value={from} />
        <DateInput id="filter-to" label="To date" paramKey="to" value={to} />
        <FilterChoice
          allLabel="All employees"
          className="col-span-2 sm:col-span-1"
          label="Employee"
          options={employees}
          paramKey="employee"
        />
        <FilterChoice
          allLabel="All departments"
          className="col-span-2 sm:col-span-1"
          label="Department"
          options={[...departments, { value: "none", label: UNTITLED_DEPARTMENT }]}
          paramKey="department"
        />
        <FilterChoice
          allLabel="All statuses"
          className="col-span-2 sm:col-span-1"
          label="Status"
          options={[
            { value: "open", label: "Checked in" },
            { value: "complete", label: "Complete day" },
            { value: "missing_check_out", label: "Missing check-out" },
            { value: "late", label: "Late arrival" },
          ]}
          paramKey="status"
        />
        {isFiltered(attendanceFilterKeys) ? (
          <button
            className="inline-flex h-10 shrink-0 items-center gap-1.5 justify-self-start rounded-[8px] px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
            onClick={() => clear(attendanceFilterKeys)}
            type="button"
          >
            <XCircle className="size-4" aria-hidden />
            Reset filters
          </button>
        ) : null}
      </div>
      <p className="text-xs text-ink-soft" role="status">
        {pending ? "Updating…" : resultLabel}
      </p>
    </div>
  );
}
