import { z } from "zod";

import {
  BREAKDOWN_KEYS_LIMIT,
  BREAKDOWN_VALUES_LIMIT,
  DAY_MS,
  DEFAULT_RANGE_MS,
  DEFAULT_RETENTION_DAYS,
  EVENT_NAME_PATTERN,
  HOUR_MS,
  MAX_BUCKETS,
  MINUTE_MS,
  PROPERTY_KEY_PATTERN,
  TOP_EVENTS_LIMIT,
} from "@/lib/constants";
import { parseEventTimestamp } from "@/lib/ingest";
import type { BucketPreference, BucketUnit } from "@/lib/types";

export const BUCKET_MS: Record<BucketUnit, number> = {
  minute: MINUTE_MS,
  hour: HOUR_MS,
  day: DAY_MS,
};

export class AnalyticsQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnalyticsQueryError";
  }
}

export type ResolvedAnalyticsQuery = {
  fromMs: number;
  toMs: number;
  rangeMs: number;
  bucket: BucketUnit;
  bucketMs: number;
  bucketCount: number;
  clamped: boolean;
  name: string | null;
  propKey: string | null;
  propValue: string | null;
  breakdownKey: string | null;
};

export const ANALYTICS_LIMITS = {
  maxBuckets: MAX_BUCKETS,
  topEvents: TOP_EVENTS_LIMIT,
  breakdownKeys: BREAKDOWN_KEYS_LIMIT,
  breakdownValues: BREAKDOWN_VALUES_LIMIT,
} as const;

const propertyKeySchema = z.string().regex(PROPERTY_KEY_PATTERN, "must match ^[a-zA-Z0-9_.-]{1,64}$");

const optionalText = (max: number) =>
  z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }, z.string().max(max).optional());

const baseQuerySchema = z
  .object({
    from: optionalText(40),
    to: optionalText(40),
    bucket: z.enum(["auto", "minute", "hour", "day"]).optional(),
    name: optionalText(120).refine(
      (value) => value === undefined || EVENT_NAME_PATTERN.test(value),
      "name contains invalid characters",
    ),
    propKey: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      propertyKeySchema.optional(),
    ),
    propValue: optionalText(240),
    breakdownKey: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      propertyKeySchema.optional(),
    ),
  })
  .superRefine((value, ctx) => {
    if ((value.propKey && !value.propValue) || (!value.propKey && value.propValue)) {
      ctx.addIssue({
        code: "custom",
        path: ["propKey"],
        message: "propKey and propValue must be provided together",
      });
    }
  });

export type AnalyticsQueryInput = {
  from?: string | null;
  to?: string | null;
  bucket?: string | null;
  name?: string | null;
  propKey?: string | null;
  propValue?: string | null;
  breakdownKey?: string | null;
};

export function searchParamsToObject(params: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["from", "to", "bucket", "name", "propKey", "propValue", "breakdownKey"]) {
    const value = params.get(key);
    if (value !== null) out[key] = value;
  }
  return out;
}

export function parseQueryTimestamp(value: string): number | null {
  const trimmed = value.trim();
  if (/^\d{10,16}$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Number.isSafeInteger(numeric) ? numeric : null;
  }
  return parseEventTimestamp(trimmed);
}

export function bucketCountFor(fromMs: number, toMs: number, unitMs: number): number {
  if (toMs <= fromMs) return 0;
  const start = Math.floor(fromMs / unitMs) * unitMs;
  return Math.ceil((toMs - start) / unitMs);
}

/**
 * Picks the finest allowed bucket that keeps the number of points at or below
 * MAX_BUCKETS. An explicit preference is treated as the finest acceptable unit
 * and is automatically coarsened when it would exceed the cap.
 */
export function resolveBucket(
  fromMs: number,
  toMs: number,
  preference: BucketPreference = "auto",
): { bucket: BucketUnit; bucketMs: number; bucketCount: number } {
  const units: BucketUnit[] = ["minute", "hour", "day"];
  const startIndex = preference === "auto" ? 0 : units.indexOf(preference);

  for (let index = startIndex; index < units.length; index += 1) {
    const unit = units[index];
    const unitMs = BUCKET_MS[unit];
    const count = bucketCountFor(fromMs, toMs, unitMs);
    if (count <= MAX_BUCKETS) {
      return { bucket: unit, bucketMs: unitMs, bucketCount: count };
    }
  }

  throw new AnalyticsQueryError(
    `Time range requires more than ${MAX_BUCKETS} buckets even at daily granularity.`,
  );
}

export function buildBucketStarts(fromMs: number, toMs: number, unitMs: number): number[] {
  const start = Math.floor(fromMs / unitMs) * unitMs;
  const count = bucketCountFor(fromMs, toMs, unitMs);
  if (count > MAX_BUCKETS) {
    throw new AnalyticsQueryError(`Bucket count ${count} exceeds the ${MAX_BUCKETS}-point cap.`);
  }
  const starts: number[] = [];
  for (let index = 0; index < count; index += 1) {
    starts.push(start + index * unitMs);
  }
  return starts;
}

export function floorToBucket(ms: number, unitMs: number): number {
  return Math.floor(ms / unitMs) * unitMs;
}

export type ResolveOptions = {
  now?: Date;
  retentionDays?: number;
};

export function resolveAnalyticsQuery(
  input: AnalyticsQueryInput,
  options: ResolveOptions = {},
): ResolvedAnalyticsQuery {
  const parsed = baseQuerySchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AnalyticsQueryError(issue?.message ?? "Invalid analytics query.");
  }
  const query = parsed.data;

  const nowMs = (options.now ?? new Date()).getTime();
  const retentionDays = options.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const retentionMs = retentionDays * DAY_MS;
  const cutoffMs = nowMs - retentionMs;

  let requestedTo = nowMs;
  if (query.to !== undefined) {
    const parsedTo = parseQueryTimestamp(query.to);
    if (parsedTo === null) throw new AnalyticsQueryError("to must be an ISO-8601 timestamp with timezone or epoch milliseconds.");
    requestedTo = parsedTo;
  }

  let requestedFrom: number;
  if (query.from !== undefined) {
    const parsedFrom = parseQueryTimestamp(query.from);
    if (parsedFrom === null) throw new AnalyticsQueryError("from must be an ISO-8601 timestamp with timezone or epoch milliseconds.");
    requestedFrom = parsedFrom;
  } else {
    requestedFrom = requestedTo - DEFAULT_RANGE_MS;
  }

  if (requestedFrom >= requestedTo) {
    throw new AnalyticsQueryError("from must be earlier than to.");
  }

  const effectiveFrom = Math.max(requestedFrom, cutoffMs);
  const effectiveTo = Math.min(requestedTo, nowMs);
  if (effectiveFrom >= effectiveTo) {
    throw new AnalyticsQueryError("The selected range is empty or entirely outside the retention window.");
  }

  const clamped = effectiveFrom !== requestedFrom || effectiveTo !== requestedTo;
  const preference: BucketPreference = query.bucket ?? "auto";
  const resolvedBucket = resolveBucket(effectiveFrom, effectiveTo, preference);

  return {
    fromMs: effectiveFrom,
    toMs: effectiveTo,
    rangeMs: effectiveTo - effectiveFrom,
    bucket: resolvedBucket.bucket,
    bucketMs: resolvedBucket.bucketMs,
    bucketCount: resolvedBucket.bucketCount,
    clamped,
    name: query.name ?? null,
    propKey: query.propKey ?? null,
    propValue: query.propValue ?? null,
    breakdownKey: query.breakdownKey ?? null,
  };
}

export type RangeClamp = {
  fromMs: number;
  toMs: number;
  clamped: boolean;
};

export function clampRange(
  fromMs: number,
  toMs: number,
  now: Date = new Date(),
  retentionDays: number = DEFAULT_RETENTION_DAYS,
): RangeClamp {
  const nowMs = now.getTime();
  const cutoffMs = nowMs - retentionDays * DAY_MS;
  return {
    fromMs: Math.max(fromMs, cutoffMs),
    toMs: Math.min(toMs, nowMs),
    clamped: fromMs < cutoffMs || toMs > nowMs,
  };
}
