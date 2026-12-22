import type { BucketUnit } from "@/lib/types";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

const compactFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const fullFormatter = new Intl.NumberFormat("en-US");

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Math.abs(value) < 10_000 ? fullFormatter.format(value) : compactFormatter.format(value);
}

export function formatFull(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return fullFormatter.format(value);
}

export type Delta = {
  text: string;
  direction: "up" | "down" | "flat";
};

export function computeDelta(current: number, previous: number): Delta | null {
  if (previous === 0) return null;
  if (current === previous) return { text: "0%", direction: "flat" };
  const pct = ((current - previous) / previous) * 100;
  const abs = Math.abs(pct);
  const text = `${abs >= 100 ? abs.toFixed(0) : abs.toFixed(1)}%`;
  return { text, direction: pct > 0 ? "up" : "down" };
}

export function sharePercent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return (part / whole) * 100;
}

export function formatShare(part: number, whole: number): string {
  const pct = sharePercent(part, whole);
  if (pct === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  return `${pct.toFixed(pct >= 10 ? 0 : 1)}%`;
}

const utcTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const utcDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});
const utcDayTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const utcFull = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const utcDayFull = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function formatAxisLabel(iso: string, bucket: BucketUnit, rangeMs: number): string {
  const date = new Date(iso);
  if (bucket === "day") return utcDay.format(date);
  if (bucket === "hour") {
    return rangeMs > 2 * 24 * 60 * 60 * 1000 ? utcDayTime.format(date) : utcTime.format(date);
  }
  return utcTime.format(date);
}

export function formatBucketTooltip(iso: string, bucket: BucketUnit): string {
  const date = new Date(iso);
  if (bucket === "day") return `${utcDayFull.format(date)} · UTC`;
  return `${utcFull.format(date)} · UTC`;
}

export function formatRangeWindow(fromIso: string, toIso: string): string {
  return `${utcDayTime.format(new Date(fromIso))} → ${utcDayTime.format(new Date(toIso))} UTC`;
}

export function bucketLabel(bucket: BucketUnit): string {
  if (bucket === "minute") return "Per minute";
  if (bucket === "hour") return "Hourly";
  return "Daily";
}

export function formatRelativeTime(iso: string, nowMs: number): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const diff = Math.max(0, nowMs - then);
  if (diff < 2_000) return "just now";
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function toLocalInputValue(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export const NAME_COLORS = ["#c9f65f", "#5fd7ff", "#ff8168", "#b69cff", "#ffd166", "#7ef0c0"];

export function colorForName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return NAME_COLORS[hash % NAME_COLORS.length];
}
