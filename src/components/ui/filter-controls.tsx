"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { controlClass, selectClass } from "@/components/ui/field";

/**
 * Filters live in the URL, so the server query decides which rows come back and a
 * filtered view stays linkable and refresh-safe.
 */
export function useFilterParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const get = useCallback((key: string) => searchParams.get(key) ?? "", [searchParams]);

  const set = useCallback(
    (values: Record<string, string>) => {
      const params = new URLSearchParams(searchParams.toString());

      for (const [key, value] of Object.entries(values)) {
        if (value) params.set(key, value);
        else params.delete(key);
      }

      // A changed filter invalidates whatever page number is currently open.
      params.delete("page");

      const query = params.toString();
      startTransition(() =>
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }),
      );
    },
    [pathname, router, searchParams],
  );

  const clear = useCallback(
    (keys: string[]) => {
      const values: Record<string, string> = {};
      for (const key of keys) values[key] = "";
      set(values);
    },
    [set],
  );

  const isFiltered = useCallback(
    (keys: string[]) => keys.some((key) => (searchParams.get(key) ?? "") !== ""),
    [searchParams],
  );

  return { get, set, clear, isFiltered, pending };
}

export function SearchBox({
  label,
  paramKey = "q",
  placeholder = "Search",
  className = "",
}: {
  label: string;
  paramKey?: string;
  placeholder?: string;
  className?: string;
}) {
  const { get, set } = useFilterParams();
  const committed = get(paramKey);

  // Only a focused field carries its own text; once blurred it follows the URL again,
  // so an external change — clear filters, a back navigation — needs no syncing effect.
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? committed;

  useEffect(() => {
    if (draft === null || draft === committed) return;

    const timer = setTimeout(() => set({ [paramKey]: draft }), 300);
    return () => clearTimeout(timer);
  }, [draft, committed, paramKey, set]);

  const clear = () => {
    setDraft(null);
    set({ [paramKey]: "" });
  };

  return (
    <div className={`relative min-w-0 flex-1 ${className}`}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
        aria-hidden
      />
      <input
        aria-label={label}
        className={`${controlClass} pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none`}
        onBlur={() => setDraft(null)}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={placeholder}
        type="search"
        value={value}
      />
      {value ? (
        <button
          aria-label="Clear search"
          className="absolute right-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-[6px] text-ink-faint transition-colors hover:bg-navy/5 hover:text-navy"
          onClick={clear}
          type="button"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export function FilterChoice({
  label,
  paramKey,
  options,
  allLabel,
  className = "",
}: {
  label: string;
  paramKey: string;
  options: { value: string; label: string }[];
  allLabel?: string;
  className?: string;
}) {
  const { get, set } = useFilterParams();
  const value = get(paramKey);

  return (
    <div className={`min-w-0 flex-1 sm:flex-none ${className}`}>
      <label className="sr-only" htmlFor={`filter-${paramKey}`}>
        {label}
      </label>
      <select
        className={`${selectClass} w-full sm:w-44`}
        id={`filter-${paramKey}`}
        onChange={(event) => set({ [paramKey]: event.target.value })}
        value={value}
      >
        {allLabel ? <option value="">{allLabel}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
