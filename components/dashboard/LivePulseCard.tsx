"use client";

import { useEffect, useState } from "react";

import { cn, colorForName, formatFull, formatRelativeTime } from "@/lib/client-utils";

export type TransportState = "connecting" | "sse" | "polling" | "paused";

export type LatestItem = {
  key: string;
  name: string;
  ts: string;
};

type LivePulseCardProps = {
  pulse: number[];
  latest: LatestItem[];
  transport: TransportState;
  className?: string;
};

const STATUS: Record<
  TransportState,
  { label: string; dot: string; wrapper: string; ring: boolean }
> = {
  sse: {
    label: "Live · SSE",
    dot: "bg-pulse",
    wrapper: "border-pulse/25 bg-pulse/10 text-pulse",
    ring: true,
  },
  polling: {
    label: "Polling · 3s",
    dot: "bg-[#ffd166]",
    wrapper: "border-[#ffd166]/25 bg-[#ffd166]/10 text-[#ffd166]",
    ring: true,
  },
  paused: {
    label: "Paused",
    dot: "bg-mist",
    wrapper: "border-white/10 bg-white/[0.04] text-mist",
    ring: false,
  },
  connecting: {
    label: "Connecting",
    dot: "bg-glow",
    wrapper: "border-glow/25 bg-glow/10 text-glow",
    ring: true,
  },
};

export function LivePulseCard({ pulse, latest, transport, className }: LivePulseCardProps) {
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const status = STATUS[transport];
  const total = pulse.reduce((sum, value) => sum + value, 0);
  const peak = Math.max(1, ...pulse);
  const windowSeconds = pulse.length * (transport === "polling" ? 3 : 2);
  const currentNow = nowMs || Date.now();
  const lastBarIndex = pulse.length - 1;

  return (
    <section className={cn("panel flex flex-col overflow-hidden p-5 sm:p-6", className)}>
      <div
        className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full blur-3xl transition-opacity duration-500"
        style={{
          backgroundColor: transport === "paused" ? "rgba(255,255,255,0.04)" : "rgba(201,246,95,0.10)",
        }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-24 -left-20 h-56 w-56 rounded-full bg-glow/[0.07] blur-3xl"
        aria-hidden="true"
      />

      <header className="relative flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Realtime</p>
          <h2 className="mt-1.5 text-[17px] font-semibold tracking-[-0.02em] text-white">Live pulse</h2>
        </div>
        <span
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-medium leading-none",
            status.wrapper,
          )}
        >
          <span className="relative flex h-2 w-2">
            {status.ring && (
              <span
                className={cn("absolute inline-flex h-full w-full rounded-full opacity-70", status.dot)}
                style={{ animation: "live-ping 1.7s cubic-bezier(0, 0, 0.2, 1) infinite" }}
                aria-hidden="true"
              />
            )}
            <span className={cn("relative inline-flex h-2 w-2 rounded-full", status.dot)} />
          </span>
          {status.label}
        </span>
      </header>

      <div className="relative mt-5 flex items-end justify-between gap-4">
        <div>
          <p className="num text-[38px] font-semibold leading-none tracking-[-0.045em] text-white">
            {formatFull(total)}
          </p>
          <p className="mt-2 text-xs text-mist">
            events · last {windowSeconds}s
            <span className="mx-1.5 text-mist-2">·</span>
            <span className="font-mono text-[10.5px] text-mist-2">peak {peak}/tick</span>
          </p>
        </div>
        <span className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-black/20 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-mist-2">
          {transport === "paused" ? "On hold" : "Auto"}
        </span>
      </div>

      <div className="relative mt-4">
        <div
          className={cn(
            "flex h-16 items-end gap-[3px] transition-opacity duration-300",
            transport === "paused" && "opacity-45",
          )}
          role="img"
          aria-label={`Rolling live tick chart totaling ${total} events`}
        >
          {pulse.map((count, index) => {
            const height = count === 0 ? 6 : Math.max(12, (count / peak) * 100);
            const isLatest = index === lastBarIndex;
            const ageRatio = pulse.length <= 1 ? 1 : index / (pulse.length - 1);
            return (
              <div
                key={index}
                className="min-w-0 flex-1 rounded-[3px] transition-[height,opacity] duration-300 ease-out"
                style={{
                  height: `${height}%`,
                  background:
                    count === 0
                      ? "rgba(255,255,255,0.07)"
                      : isLatest
                        ? "linear-gradient(180deg, #dcff85 0%, #a8e344 100%)"
                        : `rgba(201,246,95,${(0.3 + ageRatio * 0.45).toFixed(2)})`,
                  boxShadow: isLatest && count > 0 ? "0 0 14px rgba(201,246,95,0.45)" : undefined,
                }}
              />
            );
          })}
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 border-b border-white/[0.09]" />
      </div>

      <div className="relative mt-5 border-t border-white/[0.07] pt-4">
        <div className="flex items-center justify-between gap-3">
          <span className="eyebrow">Latest events</span>
          <span className="font-mono text-[10px] text-mist-2">names + timestamps only</span>
        </div>

        {latest.length === 0 ? (
          <div className="mt-2.5 flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 px-4 py-5 text-center">
            <p className="text-xs font-medium text-slate-300">
              {transport === "paused"
                ? "Stream is paused"
                : transport === "polling"
                  ? "Waiting for the next poll"
                  : transport === "connecting"
                    ? "Opening live stream"
                    : "Listening for events"}
            </p>
            <p className="mt-1 max-w-[250px] text-[10.5px] leading-relaxed text-mist-2">
              {transport === "paused"
                ? "Resume live updates from the header to keep watching."
                : transport === "polling"
                  ? "Counts refresh every 3 seconds; latest names arrive when SSE reconnects."
                  : "Send a test event or POST to your ingest URL and watch it tick in here."}
            </p>
          </div>
        ) : (
          <ul className="mt-2.5 space-y-1">
            {latest.slice(0, 6).map((item) => (
              <li
                key={item.key}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 transition-opacity",
                  transport === "paused" && "opacity-50",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: colorForName(item.name) }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-mono text-[11.5px] text-slate-200">{item.name}</span>
                </span>
                <span className="num shrink-0 font-mono text-[10.5px] text-mist-2">
                  {formatRelativeTime(item.ts, currentNow)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="relative mt-auto pt-4 text-[10.5px] leading-relaxed text-mist-2">
        Aggregates only — counts, event names and timestamps. Raw properties and anonymous IDs never
        enter the stream.
      </p>
    </section>
  );
}
