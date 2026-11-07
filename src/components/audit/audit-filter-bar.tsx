"use client";

import { XCircle } from "lucide-react";
import { FilterChoice, SearchBox, useFilterParams } from "@/components/ui/filter-controls";
import { controlClass } from "@/components/ui/field";
import { auditFilterKeys } from "@/lib/audit-filter-keys";

type Option = { value: string; label: string };

function DateInput({ id, label, paramKey, value }: { id: string; label: string; paramKey: string; value: string }) {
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

/**
 * Every control writes into the URL, so a filtered view of the history is linkable, refresh-safe
 * and — the reason it matters here — the same view a CSV export will produce.
 */
export function AuditFilterBar({
  admins,
  actions,
  categories,
  entityTypes,
  from,
  outcomes,
  resultLabel,
  to,
}: {
  admins: Option[];
  actions: Option[];
  categories: Option[];
  entityTypes: Option[];
  from: string;
  outcomes: Option[];
  resultLabel: string;
  to: string;
}) {
  const { clear, isFiltered, pending } = useFilterParams();

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
        <SearchBox
          className="col-span-2"
          label="Search the history"
          paramKey="q"
          placeholder="Action, summary or record reference"
        />
        <DateInput id="filter-from" label="From date" paramKey="from" value={from} />
        <DateInput id="filter-to" label="To date" paramKey="to" value={to} />
        <FilterChoice
          allLabel="All categories"
          className="col-span-2 sm:col-span-1"
          label="Category"
          options={categories}
          paramKey="category"
        />
        <FilterChoice
          allLabel="All results"
          className="col-span-2 sm:col-span-1"
          label="Result"
          options={outcomes}
          paramKey="outcome"
        />
        <FilterChoice
          allLabel="Any administrator"
          className="col-span-2 sm:col-span-1"
          label="Administrator"
          options={admins}
          paramKey="admin"
        />
        <FilterChoice
          allLabel="All actions"
          className="col-span-2 sm:col-span-1"
          label="Event type"
          options={actions}
          paramKey="action"
        />
        <FilterChoice
          allLabel="Any record type"
          className="col-span-2 sm:col-span-1"
          label="Record type"
          options={entityTypes}
          paramKey="entity"
        />
        {isFiltered(auditFilterKeys) ? (
          <button
            className="inline-flex h-10 shrink-0 items-center gap-1.5 justify-self-start rounded-[8px] px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
            onClick={() => clear(auditFilterKeys)}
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
