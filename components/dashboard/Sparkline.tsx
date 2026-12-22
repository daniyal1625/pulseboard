"use client";

import { useId } from "react";

type SparklineProps = {
  values: number[];
  className?: string;
  color?: string;
  strokeWidth?: number;
  filled?: boolean;
  showLastDot?: boolean;
};

export function Sparkline({
  values,
  className,
  color = "#c9f65f",
  strokeWidth = 2,
  filled = true,
  showLastDot = false,
}: SparklineProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gradId = `spark-${uid}`;
  const W = 100;
  const H = 36;
  const padY = 5;
  const max = Math.max(1, ...values);
  const source = values.length > 0 ? values : [0];

  const raw = source.map((value, index) => {
    const x = source.length <= 1 ? W / 2 : (index / (source.length - 1)) * W;
    const y = H - padY - (Math.max(0, value) / max) * (H - padY * 2);
    return { x, y };
  });
  const points =
    raw.length === 1
      ? [
          { x: 0, y: raw[0].y },
          { x: W, y: raw[0].y },
        ]
      : raw;

  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(" ");
  const areaPath = `${linePath} L${W},${H} L0,${H} Z`;
  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {filled && (
        <>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.32" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${gradId})`} />
        </>
      )}
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {showLastDot && (
        <circle
          cx={last.x}
          cy={last.y}
          r={2.6}
          fill={color}
          stroke="#0b1322"
          strokeWidth={1.4}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
