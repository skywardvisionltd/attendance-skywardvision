"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { LogIn, LogOut, Search, TriangleAlert } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { LoadingState } from "@/components/ui/states";
import { markAttendanceAction, type MarkState } from "@/server/actions/attendance";
import type { ScanMode } from "@/components/scanner/scan-confirmation";

type Hit = {
  id: string;
  fullName: string;
  employeeCode: string;
  designation: string | null;
  departmentName: string | null;
  photoUrl: string | null;
  status: "active" | "inactive";
};

/**
 * The fallback for a damaged card, a dead camera or a phone with no permission granted. It goes
 * through the same server action as a scan, so the work date, the clock and the duplicate rules
 * are decided identically — the difference is only how the employee is chosen.
 */
export function ManualSearch({ mode }: { mode: ScanMode }) {
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<MarkState | null>(null);
  const [pending, startTransition] = useTransition();
  const timer = useRef<number | null>(null);
  // Only the newest query may write results; slower responses are dropped.
  const sequence = useRef(0);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const ask = (value: string) => {
    setTerm(value);
    setNotice(null);
    if (timer.current !== null) window.clearTimeout(timer.current);

    const query = value.trim();
    if (query.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const mine = ++sequence.current;
    timer.current = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/employees/search?q=${encodeURIComponent(query)}`);
        if (mine !== sequence.current) return;
        // An expired admin session is bounced to /login by the route's `requireAdmin`. Say that,
        // instead of telling a scanner operator the roster has nobody by that name.
        if (response.redirected) {
          setHits([]);
          setNotice({ ok: false, message: "Your session has expired. Sign in again to search the roster." });
          return;
        }
        const body = (await response.json()) as { results?: Hit[] };
        if (mine !== sequence.current) return;
        setHits(body.results ?? []);
      } catch {
        if (mine === sequence.current) setHits([]);
      } finally {
        if (mine === sequence.current) setSearching(false);
      }
    }, 250);
  };

  const mark = (employeeId: string) => {
    setNotice(null);
    startTransition(async () => {
      const data = new FormData();
      data.set("employeeId", employeeId);
      data.set("action", mode);
      setNotice(await markAttendanceAction({ ok: false }, data));
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface p-4 shadow-card">
      <div className="flex items-center gap-2">
        <Search className="size-4 shrink-0 text-ink-soft" aria-hidden />
        <h2 className="text-[15px] font-semibold text-navy">Manual fallback</h2>
      </div>
      <p className="text-xs leading-relaxed text-ink-soft">
        When the camera is unavailable, search the roster and record the action selected above
        ({mode === "check_in" ? "check-in" : "check-out"}) by hand. The record is stamped by the
        server exactly as a scan would be.
      </p>

      <label className="sr-only" htmlFor="manual-search">
        Search employees by name or code
      </label>
      <Input
        autoComplete="off"
        id="manual-search"
        onChange={(event) => ask(event.currentTarget.value)}
        placeholder="Name or employee code"
        spellCheck={false}
        type="search"
        value={term}
      />

      {searching ? <LoadingState label="Searching the roster…" /> : null}

      {notice?.message ? (
        <p
          className={`rounded-[8px] border px-3 py-2 text-sm ${
            notice.ok
              ? "border-positive/25 bg-positive-tint text-navy"
              : "border-negative/25 bg-negative-tint text-navy"
          }`}
          role="status"
        >
          {notice.ok ? notice.detail ?? notice.message : notice.message}
        </p>
      ) : null}

      {!searching && term.trim().length >= 2 && hits.length === 0 ? (
        <p className="flex items-start gap-2 text-xs text-ink-soft">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-caution" aria-hidden />
          No employee matches “{term.trim()}”.
        </p>
      ) : null}

      <ul className="flex flex-col divide-y divide-line-soft">
        {hits.map((employee) => (
          <li key={employee.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <Avatar name={employee.fullName} photoUrl={employee.photoUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-navy">{employee.fullName}</p>
              <p className="numeric truncate text-xs text-ink-soft">
                {employee.employeeCode}
                {employee.departmentName ? ` · ${employee.departmentName}` : ""}
              </p>
            </div>
            {employee.status === "inactive" ? <StatusBadge active={false} /> : null}
            <Button
              disabled={pending || employee.status === "inactive"}
              onClick={() => mark(employee.id)}
              size="sm"
              variant="secondary"
            >
              {mode === "check_in" ? (
                <LogIn className="size-4" aria-hidden />
              ) : (
                <LogOut className="size-4" aria-hidden />
              )}
              {mode === "check_in" ? "Check in" : "Check out"}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
