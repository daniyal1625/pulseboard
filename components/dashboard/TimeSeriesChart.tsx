"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import {
  bucketLabel,
  cn,
  formatAxisLabel,
  formatBucketTooltip,
  formatFull,
} from "@/lib/client-utils";
import type { BucketUnit, SeriesPoint } from "@/lib/types";

type TimeSeriesChartProps = {
  points: SeriesPoint[];
  bucket: BucketUnit;
  bucketMs: number;
  rangeMs: number;
  rangeFromMs: number;
  rangeToMs: number;
  totalEvents: number;
  loading: boolean;
  isZoomed: boolean;
  emptyHint: string;
  onZoomRange: (fromMs: number, toMs: number) => void;
  onResetZoom: () => void;
  className?: string;
};

type DragState = {
  anchorX: number;
  anchorIndex: number;
  currentX: number;
  currentIndex: number;
};

function niceScale(rawMax: number): { max: number; ticks: number[] } {
  const target = Math.max(1, rawMax);
  const rough = target / 4;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const fraction = rough / pow;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  const step = Math.max(1, niceFraction * pow);
  const max = Math.ceil(target / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= max + 1e-9; value += step) {
    ticks.push(Math.round(value * 1000) / 1000);
  }
  return { max, ticks };
}

function pickTickIndices(count: number, maxTicks: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const wanted = Math.min(maxTicks, count);
  const seen = new Set<number>();
  for (let i = 0; i < wanted; i += 1) {
    seen.add(Math.round((i * (count - 1)) / (wanted - 1)));
  }
  return [...seen].sort((a, b) => a - b);
}

export function TimeSeriesChart({
  points,
  bucket,
  bucketMs,
  rangeMs,
  rangeFromMs,
  rangeToMs,
  totalEvents,
  loading,
  isZoomed,
  emptyHint,
  onZoomRange,
  onResetZoom,
  className,
}: TimeSeriesChartProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const areaId = `area-${uid}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState({ width: 720, height: 320 });
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize((prev) =>
          Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = Math.max(280, size.width);
  const height = Math.max(240, size.height);
  const pad = { top: 18, right: 16, bottom: 30, left: 46 };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = Math.max(1, height - pad.top - pad.bottom);
  const n = points.length;

  const xFor = (index: number) => (n <= 1 ? pad.left + plotW / 2 : pad.left + (index / (n - 1)) * plotW);

  const rawMax = points.reduce((max, point) => Math.max(max, point.events, point.visitors), 1);
  const { max: yMax, ticks: yTicks } = niceScale(rawMax);
  const yFor = (value: number) => pad.top + plotH - (Math.max(0, value) / yMax) * plotH;
  const baseY = pad.top + plotH;

  const eventLine = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${xFor(index).toFixed(2)},${yFor(point.events).toFixed(2)}`)
    .join(" ");
  const eventArea =
    n > 0
      ? `${eventLine} L${xFor(n - 1).toFixed(2)},${baseY.toFixed(2)} L${xFor(0).toFixed(2)},${baseY.toFixed(2)} Z`
      : "";
  const visitorLine = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${xFor(index).toFixed(2)},${yFor(point.visitors).toFixed(2)}`)
    .join(" ");

  const maxXLabels = width < 430 ? 4 : width < 700 ? 5 : 6;
  const xTickIndices = pickTickIndices(n, maxXLabels);
  const isEmpty = totalEvents === 0;

  function localX(event: ReactPointerEvent<SVGSVGElement>): number {
    const rect = svgRef.current?.getBoundingClientRect();
    return event.clientX - (rect?.left ?? 0);
  }

  function indexAtX(x: number): number {
    if (n <= 1) return 0;
    const ratio = Math.min(1, Math.max(0, (x - pad.left) / plotW));
    return Math.round(ratio * (n - 1));
  }

  function handlePointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || n === 0 || isEmpty) return;
    const x = localX(event);
    const index = indexAtX(x);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail for synthetic events; dragging still works while over the SVG.
    }
    setDrag({ anchorX: x, anchorIndex: index, currentX: x, currentIndex: index });
    setHoverIndex(index);
  }

  function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (n === 0 || isEmpty) return;
    const x = localX(event);
    const index = indexAtX(x);
    setHoverIndex(index);
    if (drag) {
      setDrag({ ...drag, currentX: x, currentIndex: index });
    }
  }

  function endDrag(event: ReactPointerEvent<SVGSVGElement>) {
    if (!drag) return;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release failures; state is reset below regardless.
    }
    const startIndex = Math.min(drag.anchorIndex, drag.currentIndex);
    const endIndex = Math.max(drag.anchorIndex, drag.currentIndex);
    const pixelWidth = Math.abs(drag.currentX - drag.anchorX);
    setDrag(null);
    if (endIndex > startIndex && pixelWidth >= 14) {
      const startMs = Date.parse(points[startIndex].t);
      const endMs = Math.min(Date.parse(points[endIndex].t) + bucketMs, rangeToMs);
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs && startMs < rangeToMs) {
        onZoomRange(Math.max(startMs, rangeFromMs), endMs);
        setHoverIndex(null);
      }
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<SVGSVGElement>) {
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore.
    }
    setDrag(null);
  }

  function handlePointerLeave() {
    if (!drag) setHoverIndex(null);
  }

  const safeHover =
    hoverIndex !== null && n > 0 && !isEmpty ? Math.min(n - 1, Math.max(0, hoverIndex)) : null;
  const hoverPoint = safeHover !== null ? points[safeHover] : null;
  const hoverX = safeHover !== null ? xFor(safeHover) : 0;

  const tooltipWidth = 192;
  const tooltipLeft =
    hoverPoint !== null
      ? Math.min(Math.max(6, hoverX + 14 + tooltipWidth > width - 6 ? hoverX - 14 - tooltipWidth : hoverX + 14), width - tooltipWidth - 6)
      : 0;
  const tooltipTop =
    hoverPoint !== null
      ? Math.max(8, Math.min(height - 108, Math.min(yFor(hoverPoint.events), yFor(hoverPoint.visitors)) - 28))
      : 0;

  const selection =
    drag && drag.anchorIndex !== drag.currentIndex
      ? {
          startIndex: Math.min(drag.anchorIndex, drag.currentIndex),
          endIndex: Math.max(drag.anchorIndex, drag.currentIndex),
          pixelWidth: Math.abs(drag.currentX - drag.anchorX),
        }
      : null;

  return (
    <section className={cn("panel overflow-hidden p-5 sm:p-6", className)}>
      {loading && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden">
          <div
            className="h-full w-1/4 rounded-full bg-gradient-to-r from-transparent via-glow to-transparent"
            style={{ animation: "sweep 1.1s linear infinite" }}
          />
        </div>
      )}

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow">Traffic</p>
          <h2 className="mt-1.5 text-[17px] font-semibold tracking-[-0.02em] text-white">
            Event volume over time
          </h2>
          <p className="mt-1 text-xs text-mist">
            {bucketLabel(bucket)} · UTC buckets · {points.length} points
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <span className="h-[3px] w-4 rounded-full bg-pulse" aria-hidden="true" />
            Events
          </span>
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <span
              className="h-[3px] w-4 rounded-full"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(90deg, #5fd7ff 0 4px, transparent 4px 7px)",
              }}
              aria-hidden="true"
            />
            Visitors
          </span>
          {isZoomed && (
            <button type="button" onClick={onResetZoom} className="btn btn-ghost !px-2.5 !py-1.5 !text-[11.5px]">
              <RotateCcw size={12} aria-hidden="true" />
              Reset zoom
            </button>
          )}
        </div>
      </header>

      <div
        ref={containerRef}
        className="relative mt-4 h-[280px] w-full select-none sm:h-[336px]"
      >
        <svg
          ref={svgRef}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className={cn("block font-mono", isEmpty ? "cursor-default" : drag ? "cursor-ew-resize" : "cursor-crosshair")}
          style={{ touchAction: "pan-y" }}
          role="img"
          aria-label={`Event volume chart with ${points.length} ${bucketLabel(bucket).toLowerCase()} buckets`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={handlePointerCancel}
          onPointerLeave={handlePointerLeave}
        >
          <defs>
            <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c9f65f" stopOpacity="0.30" />
              <stop offset="62%" stopColor="#c9f65f" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#c9f65f" stopOpacity="0" />
            </linearGradient>
          </defs>

          {yTicks.map((tick) => {
            const y = yFor(tick);
            return (
              <g key={`y-${tick}`}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={tick === 0 ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.065)"}
                  strokeWidth={1}
                  strokeDasharray={tick === 0 ? undefined : "2 5"}
                />
                <text
                  x={pad.left - 9}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={10}
                  fill="#6c7c93"
                  className="num"
                >
                  {formatAxisTick(tick)}
                </text>
              </g>
            );
          })}

          {xTickIndices.map((index) => {
            const x = xFor(index);
            const anchor = n <= 1 ? "middle" : index === 0 ? "start" : index === n - 1 ? "end" : "middle";
            return (
              <text
                key={`x-${index}`}
                x={x}
                y={height - 8}
                textAnchor={anchor}
                fontSize={10}
                fill="#6c7c93"
              >
                {formatAxisLabel(points[index].t, bucket, rangeMs)}
              </text>
            );
          })}

          {n > 0 && (
            <>
              <path d={eventArea} fill={`url(#${areaId})`} />
              <path
                d={visitorLine}
                fill="none"
                stroke="#5fd7ff"
                strokeWidth={1.7}
                strokeDasharray="4 5"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.9}
              />
              <path
                d={eventLine}
                fill="none"
                stroke="#c9f65f"
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ filter: "drop-shadow(0 0 10px rgba(201,246,95,0.22))" }}
              />
              {n <= 16 &&
                points.map((point, index) => (
                  <circle
                    key={`dot-${index}`}
                    cx={xFor(index)}
                    cy={yFor(point.events)}
                    r={2.1}
                    fill="#c9f65f"
                    stroke="#0b1322"
                    strokeWidth={1.4}
                  />
                ))}
              {n === 1 && (
                <circle cx={xFor(0)} cy={yFor(points[0].events)} r={4} fill="#c9f65f" stroke="#0b1322" strokeWidth={2} />
              )}
            </>
          )}

          {selection && selection.pixelWidth >= 3 && (
            <rect
              x={xFor(selection.startIndex)}
              y={pad.top}
              width={Math.max(1, xFor(selection.endIndex) - xFor(selection.startIndex))}
              height={plotH}
              fill="rgba(95,215,255,0.10)"
              stroke="rgba(95,215,255,0.65)"
              strokeWidth={1}
              strokeDasharray="4 4"
              rx={4}
              pointerEvents="none"
            />
          )}

          {hoverPoint !== null && safeHover !== null && !drag && (
            <g pointerEvents="none">
              <line
                x1={hoverX}
                x2={hoverX}
                y1={pad.top}
                y2={baseY}
                stroke="rgba(255,255,255,0.22)"
                strokeWidth={1}
                strokeDasharray="3 4"
              />
              <circle
                cx={hoverX}
                cy={yFor(hoverPoint.visitors)}
                r={4}
                fill="#0b1322"
                stroke="#5fd7ff"
                strokeWidth={2.2}
              />
              <circle
                cx={hoverX}
                cy={yFor(hoverPoint.events)}
                r={4.8}
                fill="#0b1322"
                stroke="#c9f65f"
                strokeWidth={2.6}
              />
            </g>
          )}
        </svg>

        {selection && selection.pixelWidth >= 14 && (
          <div
            className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-lg border border-glow/35 bg-[#0a1322]/95 px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-[#bfeeff] shadow-lg"
            style={{
              left: Math.min(
                Math.max((xFor(selection.startIndex) + xFor(selection.endIndex)) / 2, 78),
                width - 78,
              ),
            }}
          >
            Release to zoom
          </div>
        )}

        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 pb-4">
            <div className="max-w-[300px] rounded-2xl border border-white/[0.08] bg-[#0a1322]/80 px-5 py-4 text-center backdrop-blur-sm">
              <p className="text-sm font-semibold text-white">No events in this window</p>
              <p className="mt-1 text-xs leading-relaxed text-mist">{emptyHint}</p>
            </div>
          </div>
        )}

        {hoverPoint !== null && safeHover !== null && !drag && (
          <div
            className="pointer-events-none absolute z-20 rounded-xl border border-white/[0.14] bg-[#0a1322]/95 p-3 shadow-[0_22px_55px_-14px_rgba(0,0,0,0.95)] backdrop-blur-md"
            style={{ left: tooltipLeft, top: tooltipTop, width: tooltipWidth }}
          >
            <p className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-mist">
              {formatBucketTooltip(hoverPoint.t, bucket)}
            </p>
            <div className="mt-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="flex items-center gap-1.5 text-slate-200">
                  <span className="h-2 w-2 rounded-full bg-pulse" aria-hidden="true" />
                  Events
                </span>
                <span className="num font-semibold text-white">{formatFull(hoverPoint.events)}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="flex items-center gap-1.5 text-slate-200">
                  <span className="h-2 w-2 rounded-full bg-glow" aria-hidden="true" />
                  Visitors
                </span>
                <span className="num font-semibold text-white">{formatFull(hoverPoint.visitors)}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-mist-2">
        <span>Drag across the chart to zoom into a window</span>
        <span className="font-mono">Times shown in UTC</span>
      </footer>
    </section>
  );
}

function formatAxisTick(value: number): string {
  if (value === 0) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  if (value >= 10_000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return formatFull(value);
}
