"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

/**
 * Seeded from the server-rendered instant so hydration matches, then tracks the real
 * clock locally. The zone itself always comes from `company_settings.timezone`.
 */
export function CompanyClock({
  timeZone,
  initialInstant = new Date().toISOString(),
}: {
  timeZone: string;
  initialInstant?: string;
}) {
  const [instant, setInstant] = useState(initialInstant);

  useEffect(() => {
    const sync = () => setInstant(new Date().toISOString());
    sync();
    const timer = setInterval(sync, 30_000);
    return () => clearInterval(timer);
  }, []);

  const date = new Date(instant);
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "2-digit",
    month: "short",
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  const zone = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "short" })
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName")?.value;

  return (
    <div
      className="flex shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5"
      title={`Company time in ${timeZone}`}
    >
      <Clock className="size-3.5 text-cyan" aria-hidden />
      <span className="numeric text-xs font-semibold text-navy">{time}</span>
      <span className="hidden text-xs text-ink-soft sm:inline">{day}</span>
      {zone ? <span className="hidden text-xs text-ink-faint md:inline">{zone}</span> : null}
    </div>
  );
}
