export type BucketUnit = "minute" | "hour" | "day";
export type BucketPreference = "auto" | BucketUnit;

export type SeriesPoint = {
  t: string;
  events: number;
  visitors: number;
};

export type TopEvent = {
  name: string;
  events: number;
  visitors: number;
};

export type BreakdownValue = {
  value: string;
  events: number;
  visitors: number;
};

export type AnalyticsResponse = {
  project: { id: string; name: string };
  range: {
    from: string;
    to: string;
    rangeMs: number;
    bucket: BucketUnit;
    bucketMs: number;
    bucketCount: number;
    clamped: boolean;
  };
  filters: {
    name: string | null;
    propKey: string | null;
    propValue: string | null;
    breakdownKey: string | null;
  };
  kpis: {
    totalEvents: number;
    uniqueVisitors: number;
    eventsPerVisitor: number;
    previousTotalEvents: number;
    previousUniqueVisitors: number;
  };
  series: SeriesPoint[];
  topEvents: TopEvent[];
  topEventsTotal: number;
  breakdown: {
    key: string | null;
    keys: string[];
    values: BreakdownValue[];
    totalEvents: number;
  };
  generatedAt: string;
};

export type SessionResponse = {
  project: { id: string; name: string };
  writeKey: string;
  ingestUrl: string;
  limits: {
    retentionDays: number;
    maxBatchEvents: number;
    maxBodyBytes: number;
    maxBuckets: number;
  };
};

export type StreamLatestEvent = {
  name: string;
  ts: string;
};

export type StreamReadyMessage = {
  type: "ready";
  at: string;
  projectId: string;
  intervalMs: number;
  retryMs: number;
};

export type StreamTickMessage = {
  type: "tick";
  at: string;
  count: number;
  byName: Record<string, number>;
  latest: StreamLatestEvent[];
};

export type StreamHeartbeatMessage = {
  type: "heartbeat";
  at: string;
};

export type StreamMessage = StreamReadyMessage | StreamTickMessage | StreamHeartbeatMessage;
