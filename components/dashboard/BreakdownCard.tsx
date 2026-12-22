"use client";

import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";

import { cn, formatCompact, formatFull, formatShare, sharePercent } from "@/lib/client-utils";
import type { AnalyticsResponse } from "@/lib/types";

type BreakdownCardProps = {
  breakdown: AnalyticsResponse["breakdown"];
  totalEvents: number;
  propFilter: { key: string; value: string } | null;
  loading: boolean;
  onSelectKey: (key: string) => void;
  onSelectValue: (key: string, value: string | null) => void;
  className?: string;
};

const BAR_FILLS = [
  "linear-gradient(90deg, #c9f65f 0%, #e7ffa6 100%)",
  "linear-gradient(90deg, #5fd7ff 0%, #aeeeff 100%)",
  "linear-gradient(90deg, #b69cff 0%, #dbd0ff 100%)",
  "linear-gradient(90deg, #ff8168 0%, #ffb8aa 100%)",
  "linear-gradient(90deg, #ffd166 0%, #ffeab3 100%)",
  "linear-gradient(90deg, #7ef0c0 0%, #b7f8de 100%)",
];

export function BreakdownCard({
  breakdown,
  totalEvents,
  propFilter,
  loading,
  onSelectKey,
  onSelectValue,
  className,
}: BreakdownCardProps) {
  const hasKeys = breakdown.keys.length > 0;
  const shownEvents = breakdown.values.reduce((sum, row) => sum + row.events, 0);
  const otherEvents = Math.max(0, breakdown.totalEvents - shownEvents);
  const filterActiveHere = propFilter !== null && propFilter.key === breakdown.key;

  const subtitle = (() => {
    if (!breakdown.key || breakdown.totalEvents === 0) return "Click a value to filter the dashboard.";
    if (filterActiveHere) return `Filtered to ${propFilter.key} = ${propFilter.value}.`;
    const coverage = formatShare(breakdown.totalEvents, totalEvents);
    return `${coverage} of matching events carry "${breakdown.key}". Click a value to filter.`;
  })();

  return (
    <section className={cn("panel flex flex-col p-5 sm:p-6", className)}>
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow">Segments</p>
          <h2 className="mt-1.5 text-[17px] font-semibold tracking-[-0.02em] text-white">
            Property breakdown
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-mist">{subtitle}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-glow/25 bg-glow/10 text-glow">
            <SlidersHorizontal size={14} aria-hidden="true" />
          </span>
          <div className="relative">
            <select
              aria-label="Property to break down by"
              value={breakdown.key ?? ""}
              disabled={!hasKeys}
              onChange={(event) => onSelectKey(event.target.value)}
              className="h-8 max-w-[160px] appearance-none truncate rounded-[10px] border border-white/10 bg-white/[0.04] pl-3 pr-8 font-mono text-[11.5px] text-slate-100 outline-none transition-colors hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!hasKeys && <option value="">No properties</option>}
              {breakdown.keys.map((key) => (
                <option key={key} value={key} className="bg-[#0d1626] text-slate-100">
                  {key}
                </option>
              ))}
            </select>
            <ChevronDown
              size={13}
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-mist"
              aria-hidden="true"
            />
          </div>
        </div>
      </header>

      {!hasKeys ? (
        <EmptyBreakdown
          title={totalEvents === 0 ? "No scalar properties yet" : "No scalar properties in this slice"}
          hint={
            totalEvents === 0
              ? "Events with top-level string, number or boolean properties will appear here."
              : "Only top-level string, number and boolean properties are used for breakdowns."
          }
        />
      ) : breakdown.values.length === 0 ? (
        <EmptyBreakdown
          title={`No scalar values for "${breakdown.key}"`}
          hint="This slice has no events carrying that property as a string, number or boolean. Pick another key or clear your filters."
        />
      ) : (
        <>
          <ul className={cn("mt-5 space-y-1.5 transition-opacity", loading && "opacity-70")}>
            {breakdown.values.map((row, index) => {
              const active =
                filterActiveHere && propFilter !== null && propFilter.value === row.value;
              const share = sharePercent(row.events, breakdown.totalEvents);
              const label = row.value === "" ? "(empty string)" : row.value;
              return (
                <li key={row.value}>
                  <button
                    type="button"
                    aria-pressed={active}
                    title={`${breakdown.key} = ${label} · ${formatFull(row.events)} events · ${formatFull(row.visitors)} visitors`}
                    onClick={() =>
                      onSelectValue(breakdown.key as string, active ? null : row.value)
                    }
                    className={cn(
                      "group w-full rounded-xl border px-3 py-2.5 text-left transition-colors",
                      active
                        ? "border-glow/40 bg-glow/[0.07]"
                        : "border-transparent hover:border-white/[0.07] hover:bg-white/[0.04]",
                    )}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-[3px]"
                          style={{
                            background: BAR_FILLS[index % BAR_FILLS.length],
                            opacity: active ? 1 : 0.85,
                          }}
                          aria-hidden="true"
                        />
                        <span
                          className="truncate font-mono text-[12.5px] font-medium text-slate-100"
                          title={label}
                        >
                          {label}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-baseline gap-2">
                        <span className="num text-[13.5px] font-semibold leading-none text-white">
                          {formatCompact(row.events)}
                        </span>
                        <span className="num w-[42px] text-right font-mono text-[10.5px] text-mist-2">
                          {formatShare(row.events, breakdown.totalEvents)}
                        </span>
                      </span>
                    </div>

                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.055]">
                      <div
                        className="h-full rounded-full transition-[width,opacity] duration-500 ease-out"
                        style={{
                          width: `${Math.max(share > 0 ? 1.5 : 0, Math.min(100, share))}%`,
                          background: BAR_FILLS[index % BAR_FILLS.length],
                          opacity: active ? 1 : 0.78,
                        }}
                      />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-3 text-[10.5px] text-mist-2">
                      <span>{formatCompact(row.visitors)} unique visitors</span>
                      {active ? (
                        <span className="flex items-center gap-1 font-medium text-glow">
                          <Check size={11} strokeWidth={2.8} aria-hidden="true" />
                          Filtered · click to clear
                        </span>
                      ) : (
                        <span className="hidden opacity-0 transition-opacity group-hover:opacity-100 sm:inline">
                          Click to filter
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}

            {otherEvents > 0 && (
              <li className="rounded-xl border border-transparent px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[12px] italic text-mist">Other values</span>
                  <span className="flex shrink-0 items-baseline gap-2">
                    <span className="num text-[13px] font-semibold text-slate-200">
                      {formatCompact(otherEvents)}
                    </span>
                    <span className="num w-[42px] text-right font-mono text-[10.5px] text-mist-2">
                      {formatShare(otherEvents, breakdown.totalEvents)}
                    </span>
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.055]">
                  <div
                    className="h-full rounded-full bg-white/15"
                    style={{ width: `${Math.max(1.5, sharePercent(otherEvents, breakdown.totalEvents))}%` }}
                  />
                </div>
              </li>
            )}
          </ul>

          <p className="mt-auto pt-4 text-[10.5px] leading-relaxed text-mist-2">
            Top-level scalar properties only — nested objects and nulls are excluded from breakdowns.
          </p>
        </>
      )}
    </section>
  );
}

function EmptyBreakdown({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 px-6 py-10 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-mist">
        <SlidersHorizontal size={18} aria-hidden="true" />
      </span>
      <p className="mt-3 text-sm font-semibold text-white">{title}</p>
      <p className="mt-1 max-w-[280px] text-xs leading-relaxed text-mist">{hint}</p>
    </div>
  );
}
