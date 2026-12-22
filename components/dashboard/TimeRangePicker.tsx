"use client";

import { CalendarRange, Check } from "lucide-react";
import { useEffect, useState } from "react";

import { cn, toLocalInputValue } from "@/lib/client-utils";

export type PresetId = "15m" | "1h" | "24h" | "7d" | "30d";

export const PRESETS: Array<{ id: PresetId; label: string; ms: number }> = [
  { id: "15m", label: "15m", ms: 15 * 60_000 },
  { id: "1h", label: "1h", ms: 60 * 60_000 },
  { id: "24h", label: "24h", ms: 24 * 60 * 60_000 },
  { id: "7d", label: "7d", ms: 7 * 24 * 60 * 60_000 },
  { id: "30d", label: "30d", ms: 30 * 24 * 60 * 60_000 },
];

export type TimeSelection =
  | { kind: "preset"; preset: PresetId }
  | { kind: "custom"; fromMs: number; toMs: number };

type TimeRangePickerProps = {
  selection: TimeSelection;
  retentionDays: number;
  onSelectPreset: (preset: PresetId) => void;
  onApplyCustom: (fromMs: number, toMs: number) => void;
};

export function TimeRangePicker({
  selection,
  retentionDays,
  onSelectPreset,
  onApplyCustom,
}: TimeRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  function openPopover() {
    const now = Date.now();
    const base =
      selection.kind === "custom"
        ? { fromMs: selection.fromMs, toMs: selection.toMs }
        : { fromMs: now - 24 * 60 * 60_000, toMs: now };
    setFromInput(toLocalInputValue(base.fromMs));
    setToInput(toLocalInputValue(base.toMs));
    setError(null);
    setOpen(true);
  }

  function handleApply() {
    const fromMs = new Date(fromInput).getTime();
    const toMs = new Date(toInput).getTime();
    if (!fromInput || !toInput || !Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
      setError("Enter a valid start and end time.");
      return;
    }
    if (fromMs >= toMs) {
      setError("The start time must be before the end time.");
      return;
    }
    const now = Date.now();
    const earliest = now - retentionDays * 24 * 60 * 60_000;
    if (fromMs >= now) {
      setError("The start time must be in the past.");
      return;
    }
    if (toMs <= earliest) {
      setError(`That window falls outside the ${retentionDays}-day retention period.`);
      return;
    }
    const clampedFrom = Math.max(fromMs, earliest);
    const clampedTo = Math.min(toMs, now);
    if (clampedFrom >= clampedTo) {
      setError("Choose a window that starts before it ends.");
      return;
    }
    onApplyCustom(clampedFrom, clampedTo);
    setOpen(false);
  }

  function fillLastDay() {
    const now = Date.now();
    setFromInput(toLocalInputValue(now - 24 * 60 * 60_000));
    setToInput(toLocalInputValue(now));
    setError(null);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        className="flex items-center gap-0.5 rounded-xl border border-white/[0.08] bg-black/25 p-1"
        role="group"
        aria-label="Quick time range"
      >
        {PRESETS.map((preset) => {
          const active = selection.kind === "preset" && selection.preset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.id)}
              aria-pressed={active}
              data-active={active}
              className={cn(
                "num rounded-lg px-2.5 py-1.5 font-mono text-[11.5px] font-medium leading-none transition-colors sm:px-3",
                active
                  ? "bg-pulse text-[#0b1304] shadow-[0_6px_18px_-8px_rgba(201,246,95,0.8)]"
                  : "text-mist hover:bg-white/[0.06] hover:text-white",
              )}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => (open ? setOpen(false) : openPopover())}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-active={selection.kind === "custom"}
          className="chip !px-3 !py-2"
        >
          <CalendarRange size={13} aria-hidden="true" />
          Custom
        </button>

        {open && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => setOpen(false)}
              aria-hidden="true"
            />
            <div
              role="dialog"
              aria-label="Custom time range"
              className="absolute left-0 top-[calc(100%+10px)] z-40 w-[min(88vw,340px)] rounded-2xl border border-white/[0.12] bg-[#0c1525] p-4 shadow-[0_34px_90px_-24px_rgba(0,0,0,0.95)] sm:left-auto sm:right-0"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-white">Custom window</p>
                <span className="eyebrow">Local time</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-mist">
                Pick any window inside the {retentionDays}-day retention period. Buckets are labeled in
                UTC.
              </p>

              <div className="mt-4 grid gap-3">
                <label className="block">
                  <span className="eyebrow">From</span>
                  <input
                    type="datetime-local"
                    value={fromInput}
                    onChange={(event) => {
                      setFromInput(event.target.value);
                      setError(null);
                    }}
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-[13px] text-white outline-none transition-colors focus:border-pulse/60"
                  />
                </label>
                <label className="block">
                  <span className="eyebrow">To</span>
                  <input
                    type="datetime-local"
                    value={toInput}
                    onChange={(event) => {
                      setToInput(event.target.value);
                      setError(null);
                    }}
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-[13px] text-white outline-none transition-colors focus:border-pulse/60"
                  />
                </label>
              </div>

              {error && (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-ember/30 bg-ember/10 px-2.5 py-2 text-xs leading-relaxed text-[#ffb3a3]"
                >
                  {error}
                </p>
              )}

              <div className="mt-4 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={fillLastDay}
                  className="text-xs font-medium text-mist transition-colors hover:text-white"
                >
                  Last 24 hours
                </button>
                <button type="button" onClick={handleApply} className="btn btn-pulse !py-2">
                  <Check size={14} aria-hidden="true" />
                  Apply range
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
