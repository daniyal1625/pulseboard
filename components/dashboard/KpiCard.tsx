"use client";

import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";

import { cn, type Delta } from "@/lib/client-utils";
import { Sparkline } from "./Sparkline";

type ToneName = "pulse" | "glow" | "violet" | "ember";

const TONES: Record<ToneName, { color: string; soft: string; line: string }> = {
  pulse: { color: "#c9f65f", soft: "rgba(201,246,95,0.10)", line: "rgba(201,246,95,0.26)" },
  glow: { color: "#5fd7ff", soft: "rgba(95,215,255,0.10)", line: "rgba(95,215,255,0.26)" },
  violet: { color: "#b69cff", soft: "rgba(182,156,255,0.10)", line: "rgba(182,156,255,0.26)" },
  ember: { color: "#ff8168", soft: "rgba(255,129,104,0.10)", line: "rgba(255,129,104,0.26)" },
};

const DELTA_STYLES: Record<Delta["direction"], { className: string; Icon: LucideIcon }> = {
  up: { className: "border-pulse/25 bg-pulse/10 text-pulse", Icon: ArrowUpRight },
  down: { className: "border-ember/25 bg-ember/10 text-[#ffa08d]", Icon: ArrowDownRight },
  flat: { className: "border-white/10 bg-white/[0.05] text-mist", Icon: Minus },
};

export type KpiBadge = {
  text: string;
  tone: ToneName | "muted";
};

type KpiCardProps = {
  label: string;
  value: string;
  sub?: string;
  subMono?: boolean;
  subTitle?: string;
  icon: LucideIcon;
  tone: ToneName;
  delta?: Delta | null;
  deltaLabel?: string;
  badge?: KpiBadge;
  spark?: number[];
  className?: string;
  title?: string;
};

export function KpiCard({
  label,
  value,
  sub,
  subMono,
  subTitle,
  icon: Icon,
  tone,
  delta,
  deltaLabel,
  badge,
  spark,
  className,
  title,
}: KpiCardProps) {
  const palette = TONES[tone];
  const deltaStyle = delta ? DELTA_STYLES[delta.direction] : null;
  const DeltaIcon = deltaStyle?.Icon;
  const badgeColor = badge && badge.tone !== "muted" ? TONES[badge.tone] : null;

  return (
    <article
      className={cn(
        "panel group flex flex-col justify-between overflow-hidden p-5 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-white/[0.14]",
        className,
      )}
      title={title}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="eyebrow pt-1">{label}</p>
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border"
          style={{ backgroundColor: palette.soft, borderColor: palette.line, color: palette.color }}
        >
          <Icon size={15} strokeWidth={2.1} aria-hidden="true" />
        </span>
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="num text-[30px] font-semibold leading-none tracking-[-0.045em] text-white sm:text-[33px]">
            {value}
          </p>
          <div className="mt-2.5 flex min-h-[20px] flex-wrap items-center gap-x-2 gap-y-1">
            {delta && deltaStyle && DeltaIcon && (
              <span
                className={cn(
                  "num inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none",
                  deltaStyle.className,
                )}
              >
                <DeltaIcon size={12} strokeWidth={2.4} aria-hidden="true" />
                {delta.text}
              </span>
            )}
            {badge && (
              <span
                className="num inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none"
                style={
                  badgeColor
                    ? {
                        color: badgeColor.color,
                        backgroundColor: badgeColor.soft,
                        borderColor: badgeColor.line,
                      }
                    : {
                        color: "#93a2b8",
                        backgroundColor: "rgba(255,255,255,0.05)",
                        borderColor: "rgba(255,255,255,0.1)",
                      }
                }
              >
                {badge.text}
              </span>
            )}
            {sub && (
              <span
                className={cn(
                  "min-w-0 truncate text-xs text-mist",
                  subMono && "font-mono text-[11.5px] text-slate-300",
                )}
                title={subTitle ?? sub}
              >
                {sub}
              </span>
            )}
            {delta && deltaLabel && <span className="text-[11px] text-mist-2">{deltaLabel}</span>}
          </div>
        </div>
        {spark && spark.length > 0 && (
          <Sparkline
            values={spark}
            color={palette.color}
            className="h-9 w-[72px] shrink-0 opacity-90 sm:w-[88px]"
            showLastDot
          />
        )}
      </div>
    </article>
  );
}
