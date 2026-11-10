"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type {
  MonthlyRecordDay,
  MonthlyRecordDirection,
  MonthlyRecordEmployee,
  MonthlyRecordEntry,
  MonthlyRecordRow,
} from "@/lib/monthly-attendance-record";

const BLANK = "—";

/**
 * The stored `work_date` is a plain calendar day, so it is read at noon UTC — the same trick every
 * other date label in the app uses — and never shifted by the viewer's own machine timezone.
 */
function longDate(dateKey: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${dateKey}T12:00:00Z`));
}

type OpenCell = {
  employee: MonthlyRecordEmployee;
  serialNumber: number;
  dateKey: string;
  weekday: string;
  timezone: string;
  entry: MonthlyRecordEntry;
  anchor: DOMRect;
};

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-ink-soft">{label}</dt>
      <dd className="truncate text-right font-medium text-navy">{value}</dd>
    </div>
  );
}

function CellDetail({ cell, onClose }: { cell: OpenCell; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onPointer = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) onClose();
    };

    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, [onClose]);

  const width = 300;
  const height = 272;
  const left = Math.max(12, Math.min(cell.anchor.left, window.innerWidth - width - 12));
  const top =
    cell.anchor.bottom + height + 8 > window.innerHeight
      ? Math.max(12, cell.anchor.top - height - 6)
      : cell.anchor.bottom + 6;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={`Attendance detail for ${cell.employee.name}`}
      className="fixed z-50 w-[300px] rounded-[12px] border border-line bg-surface p-4 shadow-overlay"
      style={{ left, top }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-navy">{cell.employee.name}</p>
          <p className="mt-0.5 text-xs text-ink-soft">
            {cell.employee.employeeCode} · S.No {cell.serialNumber}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close attendance detail"
          className="-m-1.5 size-8 shrink-0 rounded-[8px] text-ink-soft transition-colors hover:bg-navy/5 hover:text-navy"
        >
          <X className="mx-auto size-4" aria-hidden />
        </button>
      </div>

      <p className="mt-3 rounded-[8px] bg-canvas px-2.5 py-2 text-xs font-semibold text-navy">
        {longDate(cell.dateKey)}
        <span className="ml-1.5 uppercase tracking-[0.06em] text-cyan-deep">{cell.entry.direction}</span>
      </p>

      <dl className="mt-3 space-y-1.5 text-xs">
        <DetailRow label="Recorded" value={cell.entry.stamp} />
        <DetailRow label="Weekday" value={cell.weekday} />
        <DetailRow label="Status" value={cell.entry.statusLabel} />
        <DetailRow label="Recorded by" value={cell.entry.sourceLabel} />
        {cell.entry.direction === "OUT" ? (
          <DetailRow label="Time worked" value={cell.entry.workedLabel} />
        ) : null}
        {cell.entry.late ? <DetailRow label="Arrival" value="Late" /> : null}
        {!cell.entry.workingDay ? <DetailRow label="Day" value="Rest day" /> : null}
        {cell.entry.corrected ? <DetailRow label="Correction" value="Edited by an admin" /> : null}
      </dl>

      <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
        Times are shown in {cell.timezone}.
      </p>
    </div>
  );
}

export function MonthlyRecordGrid({
  days,
  rows,
  direction,
  timezone,
  today,
}: {
  days: MonthlyRecordDay[];
  rows: MonthlyRecordRow[];
  direction: MonthlyRecordDirection;
  timezone: string;
  today: string;
}) {
  const [open, setOpen] = useState<OpenCell | null>(null);

  return (
    <>
      {/*
        `relative` is not decoration: a sticky cell is a positioned element, and with no positioned
        ancestor its overflow is contributed to the viewport rather than to this box. Without it the
        whole page scrolls sideways — 31 columns of document — instead of only the register.
      */}
      <div
        className="relative max-h-[calc(100vh-19rem)] overflow-auto rounded-[12px] border border-line bg-surface shadow-card"
        data-record-scroll
      >
        <table className="w-max table-fixed border-collapse text-left text-sm" data-record-table>
          <caption className="sr-only">
            {direction} clockings for every employee, one column per calendar day of the month.
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 top-0 z-30 w-[3.25rem] border border-cyan-deep bg-cyan-deep px-1 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.04em] text-surface"
              >
                S.No
              </th>
              <th
                scope="col"
                className="sticky left-[3.25rem] top-0 z-30 w-[12rem] border border-cyan-deep bg-cyan-deep px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.04em] text-surface"
              >
                Employee name
              </th>
              {days.map((day) => (
                <th
                  data-day={day.dateKey}
                  key={day.dateKey}
                  scope="col"
                  className={`sticky top-0 z-20 w-[4.25rem] border border-cyan-deep px-1 py-1.5 text-center text-surface ${
                    day.isWeekend ? "bg-navy-soft" : "bg-cyan-deep"
                  }`}
                >
                  <span className="block text-[12px] font-semibold leading-tight">{day.dayNumber}</span>
                  <span className="block text-[9px] font-semibold uppercase leading-tight tracking-[0.06em] opacity-90">
                    {day.weekday}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.employee.id}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 border border-line bg-cyan-tint px-1 py-2 text-center text-[11px] font-semibold text-navy"
                >
                  {row.serialNumber}
                </th>
                <td className="sticky left-[3.25rem] z-10 truncate border border-line bg-cyan-tint px-2 py-2 text-[13px] font-medium text-navy">
                  {row.employee.name}
                </td>
                {row.cells.map((cell, index) => {
                  const day = days[index]!;
                  const entry = direction === "IN" ? cell.inEntry : cell.outEntry;
                  const time = direction === "IN" ? cell.inTime : cell.outTime;
                  const highlight = cell.dateKey === today ? "bg-cyan-tint/50" : "";
                  const isActive =
                    open?.employee.id === row.employee.id && open.dateKey === cell.dateKey;

                  if (!entry || !time) {
                    return (
                      <td
                        key={cell.dateKey}
                        className={`border border-line-soft px-1 py-2.5 text-center ${highlight}`}
                      >
                        <span className="text-[12px] text-ink-faint">{BLANK}</span>
                        <span className="sr-only">
                          {row.employee.name}, {longDate(cell.dateKey)}: no {direction} record
                        </span>
                      </td>
                    );
                  }

                  return (
                    <td key={cell.dateKey} className={`border border-line-soft p-0 ${highlight}`}>
                      <button
                        type="button"
                        onClick={(event) =>
                          setOpen(
                            isActive
                              ? null
                              : {
                                  employee: row.employee,
                                  serialNumber: row.serialNumber,
                                  dateKey: cell.dateKey,
                                  weekday: day.weekday,
                                  timezone,
                                  entry,
                                  anchor: event.currentTarget.getBoundingClientRect(),
                                },
                          )
                        }
                        aria-expanded={isActive}
                        className={`numeric block h-full w-full px-1 py-2.5 text-center text-[12px] font-medium text-navy transition-colors hover:bg-cyan-tint focus-visible:bg-cyan-tint ${
                          isActive ? "bg-cyan-tint ring-1 ring-inset ring-cyan-deep" : ""
                        }`}
                      >
                        {time}
                        <span className="sr-only">
                          {" — open detail for "}
                          {row.employee.name} on {longDate(cell.dateKey)}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open ? <CellDetail cell={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
