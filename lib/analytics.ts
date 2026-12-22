import { sql, type SQL } from "drizzle-orm";

import {
  ANALYTICS_LIMITS,
  buildBucketStarts,
  floorToBucket,
  type ResolvedAnalyticsQuery,
} from "@/lib/analytics-config";
import { getDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import type { AnalyticsResponse, SeriesPoint, TopEvent } from "@/lib/types";

type Scope = {
  projectId: string;
  from: Date;
  to: Date;
  name: string | null;
  prop: { key: string; value: string } | null;
  includeName: boolean;
};

function buildWhere(scope: Scope): SQL {
  const clauses: SQL[] = [
    sql`${events.projectId} = ${scope.projectId}`,
    sql`${events.ts} >= ${scope.from}`,
    sql`${events.ts} < ${scope.to}`,
  ];

  if (scope.includeName && scope.name) {
    clauses.push(sql`${events.name} = ${scope.name}`);
  }

  if (scope.prop) {
    // Both the key and the value are bound parameters. The key format was
    // validated before this point, and jsonb_typeof keeps the filter to scalars.
    clauses.push(
      sql`jsonb_typeof(${events.properties} -> ${scope.prop.key}) IN ('string', 'number', 'boolean')`,
    );
    clauses.push(sql`${events.properties} ->> ${scope.prop.key} = ${scope.prop.value}`);
  }

  return sql.join(clauses, sql` AND `);
}

type CountRow = { total_events: number; unique_visitors: number };
type SeriesRow = { bucket: Date | string; event_count: number; visitor_count: number };
type TopRow = { name: string; event_count: number; visitor_count: number; facet_total: number };
type KeyRow = { key_name: string; event_count: number };
type ValueRow = {
  value: string;
  event_count: number;
  visitor_count: number;
  key_total: number;
};

export async function runAnalyticsQuery(
  projectId: string,
  projectName: string,
  query: ResolvedAnalyticsQuery,
  now: Date = new Date(),
): Promise<AnalyticsResponse> {
  const db = getDb();

  const from = new Date(query.fromMs);
  const to = new Date(query.toMs);
  const prop = query.propKey && query.propValue !== null ? { key: query.propKey, value: query.propValue } : null;

  const filteredScope: Scope = {
    projectId,
    from,
    to,
    name: query.name,
    prop,
    includeName: true,
  };
  const facetScope: Scope = { ...filteredScope, name: null, includeName: false };
  const previousScope: Scope = {
    ...filteredScope,
    from: new Date(query.fromMs - query.rangeMs),
    to: from,
  };

  const filteredWhere = buildWhere(filteredScope);
  const facetWhere = buildWhere(facetScope);
  const previousWhere = buildWhere(previousScope);
  const unit = query.bucket;
  const bucketExpr = sql`date_trunc(${unit}, ${events.ts} AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;

  const [totalsResult, previousResult, seriesResult, topResult, keysResult] = await Promise.all([
    db.execute(sql`
      SELECT count(*)::int AS total_events, count(DISTINCT ${events.anonymousId})::int AS unique_visitors
      FROM ${events}
      WHERE ${filteredWhere}
    `),
    db.execute(sql`
      SELECT count(*)::int AS total_events, count(DISTINCT ${events.anonymousId})::int AS unique_visitors
      FROM ${events}
      WHERE ${previousWhere}
    `),
    db.execute(sql`
      SELECT ${bucketExpr} AS bucket,
             count(*)::int AS event_count,
             count(DISTINCT ${events.anonymousId})::int AS visitor_count
      FROM ${events}
      WHERE ${filteredWhere}
      GROUP BY 1
      ORDER BY 1
    `),
    db.execute(sql`
      SELECT ${events.name} AS name,
             count(*)::int AS event_count,
             count(DISTINCT ${events.anonymousId})::int AS visitor_count,
             (SUM(count(*)) OVER ())::int AS facet_total
      FROM ${events}
      WHERE ${facetWhere}
      GROUP BY ${events.name}
      ORDER BY event_count DESC, name ASC
      LIMIT ${ANALYTICS_LIMITS.topEvents}
    `),
    db.execute(sql`
      SELECT keys.key_name AS key_name, count(*)::int AS event_count
      FROM ${events}
      CROSS JOIN LATERAL jsonb_object_keys(${events.properties}) AS keys(key_name)
      WHERE ${filteredWhere}
        AND jsonb_typeof(${events.properties} -> keys.key_name) IN ('string', 'number', 'boolean')
      GROUP BY keys.key_name
      ORDER BY event_count DESC, key_name ASC
      LIMIT ${ANALYTICS_LIMITS.breakdownKeys}
    `),
  ]);

  const totals = (totalsResult.rows[0] as CountRow | undefined) ?? { total_events: 0, unique_visitors: 0 };
  const previous = (previousResult.rows[0] as CountRow | undefined) ?? {
    total_events: 0,
    unique_visitors: 0,
  };

  const bucketStarts = buildBucketStarts(query.fromMs, query.toMs, query.bucketMs);
  const seriesByBucket = new Map<number, { events: number; visitors: number }>();
  for (const row of seriesResult.rows as SeriesRow[]) {
    const bucketMs = floorToBucket(new Date(row.bucket).getTime(), query.bucketMs);
    seriesByBucket.set(bucketMs, {
      events: Number(row.event_count),
      visitors: Number(row.visitor_count),
    });
  }

  const series: SeriesPoint[] = bucketStarts.map((start) => {
    const found = seriesByBucket.get(start);
    return {
      t: new Date(start).toISOString(),
      events: found?.events ?? 0,
      visitors: found?.visitors ?? 0,
    };
  });

  const topRows = topResult.rows as TopRow[];
  const topEvents: TopEvent[] = topRows.map((row) => ({
    name: String(row.name),
    events: Number(row.event_count),
    visitors: Number(row.visitor_count),
  }));
  const topEventsTotal = Number(topRows[0]?.facet_total ?? 0);

  const keyOptions = (keysResult.rows as KeyRow[]).map((row) => String(row.key_name));
  const selectedKey = query.breakdownKey ?? keyOptions[0] ?? null;

  let values: AnalyticsResponse["breakdown"]["values"] = [];
  let breakdownTotalEvents = 0;
  if (selectedKey) {
    const valuesResult = await db.execute(sql`
      SELECT ${events.properties} ->> ${selectedKey} AS value,
             count(*)::int AS event_count,
             count(DISTINCT ${events.anonymousId})::int AS visitor_count,
             (SUM(count(*)) OVER ())::int AS key_total
      FROM ${events}
      WHERE ${filteredWhere}
        AND jsonb_typeof(${events.properties} -> ${selectedKey}) IN ('string', 'number', 'boolean')
      GROUP BY 1
      ORDER BY event_count DESC, value ASC
      LIMIT ${ANALYTICS_LIMITS.breakdownValues}
    `);
    const valueRows = valuesResult.rows as ValueRow[];
    values = valueRows.map((row) => ({
      value: String(row.value),
      events: Number(row.event_count),
      visitors: Number(row.visitor_count),
    }));
    breakdownTotalEvents = Number(valueRows[0]?.key_total ?? 0);
  }

  const breakdownKeys = selectedKey && !keyOptions.includes(selectedKey)
    ? [selectedKey, ...keyOptions]
    : keyOptions;

  const totalEvents = Number(totals.total_events);
  const uniqueVisitors = Number(totals.unique_visitors);

  return {
    project: { id: projectId, name: projectName },
    range: {
      from: from.toISOString(),
      to: to.toISOString(),
      rangeMs: query.rangeMs,
      bucket: query.bucket,
      bucketMs: query.bucketMs,
      bucketCount: query.bucketCount,
      clamped: query.clamped,
    },
    filters: {
      name: query.name,
      propKey: query.propKey,
      propValue: query.propValue,
      breakdownKey: selectedKey,
    },
    kpis: {
      totalEvents,
      uniqueVisitors,
      eventsPerVisitor: uniqueVisitors > 0 ? Math.round((totalEvents / uniqueVisitors) * 100) / 100 : 0,
      previousTotalEvents: Number(previous.total_events),
      previousUniqueVisitors: Number(previous.unique_visitors),
    },
    series,
    topEvents,
    topEventsTotal,
    breakdown: {
      key: selectedKey,
      keys: breakdownKeys,
      values,
      totalEvents: breakdownTotalEvents,
    },
    generatedAt: now.toISOString(),
  };
}
