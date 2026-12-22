"use client";

import { Check, MousePointerClick, Radar } from "lucide-react";

import { cn, formatCompact, formatFull, formatShare, sharePercent } from "@/lib/client-utils";
import type { TopEvent } from "@/lib/types";

type TopEventsCardProps = {
  events: TopEvent[];
  totalEvents: number;
  selectedName: string | null;
  loading: boolean;
  onSelectName: (name: string | null) => void;
  className?: string;
};

export function TopEventsCard({
  events,
  totalEvents,
  selectedName,
  loading,
  onSelectName,
  className,
}: TopEventsCardProps) {
  return (
    <section className={cn("panel flex flex-col p-5 sm:p-6", className)}>
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Ranking</p>
          <h2 className="mt-1.5 text-[17px] font-semibold tracking-[-0.02em] text-white">Top events</h2>
          <p className="mt-1 text-xs text-mist">
            {selectedName
              ? "Focused on one event — click it again to clear."
              : "Click a row to focus totals, series and breakdowns."}
          </p>
        </div>
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-ember/25 bg-ember/10 text-ember">
          <MousePointerClick size={15} aria-hidden="true" />
        </span>
      </header>

      {events.length === 0 ? (
        <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 px-6 py-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-mist">
            <Radar size={19} aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-white">No events yet</p>
          <p className="mt-1 max-w-[230px] text-xs leading-relaxed text-mist">
            Send a test event or POST to your ingest URL to populate this ranking.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-3 pb-1.5 sm:gap-4">
            <span className="eyebrow">Event name</span>
            <span className="eyebrow text-right">Events</span>
            <span className="eyebrow min-w-[52px] text-right">Visitors</span>
          </div>

          <ul className={cn("space-y-1 transition-opacity", loading && "opacity-70")}>
            {events.map((event, index) => {
              const active = selectedName === event.name;
              const share = sharePercent(event.events, totalEvents);
              return (
                <li key={event.name}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectName(active ? null : event.name)}
                    title={`Focus ${event.name}: ${formatFull(event.events)} events, ${formatFull(event.visitors)} visitors`}
                    className={cn(
                      "group grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors sm:gap-4",
                      active
                        ? "border-pulse/40 bg-pulse/[0.07]"
                        : "border-transparent hover:border-white/[0.07] hover:bg-white/[0.04]",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "num font-mono text-[10px] tabular-nums",
                            active ? "text-pulse" : "text-mist-2",
                          )}
                        >
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="truncate font-mono text-[12.5px] font-medium text-slate-100">
                          {event.name}
                        </span>
                        {active && (
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-pulse text-[#0b1304]">
                            <Check size={11} strokeWidth={3} aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.055]">
                        <div
                          className={cn(
                            "h-full rounded-full transition-[width,background-color] duration-500 ease-out",
                            active
                              ? "bg-gradient-to-r from-pulse to-glow"
                              : "bg-white/20 group-hover:bg-pulse/65",
                          )}
                          style={{ width: `${Math.max(share > 0 ? 2 : 0, Math.min(100, share))}%` }}
                        />
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="num text-[13.5px] font-semibold leading-tight text-white">
                        {formatCompact(event.events)}
                      </div>
                      <div className="num mt-0.5 font-mono text-[10px] text-mist-2">
                        {formatShare(event.events, totalEvents)}
                      </div>
                    </div>

                    <div className="num min-w-[52px] text-right text-[12.5px] font-medium text-slate-300">
                      {formatCompact(event.visitors)}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          <p className="mt-auto pt-4 text-[10.5px] leading-relaxed text-mist-2">
            Showing up to {events.length} event {events.length === 1 ? "name" : "names"} sorted by volume
            {totalEvents > 0 ? ` across ${formatFull(totalEvents)} events in this slice.` : "."}
          </p>
        </>
      )}
    </section>
  );
}
