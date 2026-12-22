"use client";

import {
  Activity,
  CircleAlert,
  CircleCheck,
  Clock,
  Flame,
  Layers,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  bucketLabel,
  cn,
  computeDelta,
  formatCompact,
  formatFull,
  formatRangeWindow,
  formatShare,
} from "@/lib/client-utils";
import { POLL_FALLBACK_MS, STREAM_RETRY_MS } from "@/lib/constants";
import type {
  AnalyticsResponse,
  SessionResponse,
  StreamMessage,
  StreamTickMessage,
} from "@/lib/types";
import { BreakdownCard } from "./BreakdownCard";
import { LogoMark } from "./Brand";
import { BootError, BootSkeleton } from "./DashboardStates";
import { IngestPanel } from "./IngestPanel";
import { KpiCard } from "./KpiCard";
import { LivePulseCard, type LatestItem, type TransportState } from "./LivePulseCard";
import { TimeRangePicker, type PresetId, type TimeSelection } from "./TimeRangePicker";
import { TimeSeriesChart } from "./TimeSeriesChart";
import { TopEventsCard } from "./TopEventsCard";

const PRESET_MS: Record<PresetId, number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
};

const PULSE_SIZE = 30;
const RECONCILE_DELAY_MS = 1400;
const RECONCILE_INTERVAL_MS = 20_000;
const DEFAULT_SELECTION: TimeSelection = { kind: "preset", preset: "24h" };

const DEMO_EVENTS = [
  "page_view",
  "product_viewed",
  "search_performed",
  "signup_started",
  "checkout_started",
  "checkout_completed",
];
const DEMO_PAGES = ["/", "/pricing", "/features", "/docs", "/integrations", "/templates"];
const DEMO_PLANS = ["free", "starter", "pro", "scale"];
const DEMO_DEVICES = ["desktop", "mobile", "tablet"];
const DEMO_SOURCES = ["organic", "direct", "referral", "social", "newsletter"];

const TRANSPORT_META: Record<
  TransportState,
  { label: string; className: string; dot: string; title: string; ping: boolean }
> = {
  sse: {
    label: "Live",
    className: "border-pulse/25 bg-pulse/10 text-pulse",
    dot: "bg-pulse",
    title: "Server-sent events connected",
    ping: true,
  },
  polling: {
    label: "Polling 3s",
    className: "border-[#ffd166]/25 bg-[#ffd166]/10 text-[#ffd166]",
    dot: "bg-[#ffd166]",
    title: "Live stream unavailable — falling back to 3-second polling",
    ping: true,
  },
  paused: {
    label: "Paused",
    className: "border-white/10 bg-white/[0.04] text-mist",
    dot: "bg-mist",
    title: "Live updates paused",
    ping: false,
  },
  connecting: {
    label: "Connecting",
    className: "border-glow/25 bg-glow/10 text-glow",
    dot: "bg-glow",
    title: "Opening the live event stream",
    ping: true,
  },
};

function emptyPulse(): number[] {
  return Array.from({ length: PULSE_SIZE }, () => 0);
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

let sessionPromise: Promise<SessionResponse> | null = null;

function fetchSessionOnce(): Promise<SessionResponse> {
  if (!sessionPromise) {
    sessionPromise = fetch("/api/session", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("session");
        return (await response.json()) as SessionResponse;
      })
      .catch((error: unknown) => {
        sessionPromise = null;
        throw error;
      });
  }
  return sessionPromise;
}

type FilterState = {
  name: string | null;
  prop: { key: string; value: string } | null;
  breakdownKey: string | null;
};

function buildAnalyticsParams(selection: TimeSelection, filters: FilterState): URLSearchParams {
  const now = Date.now();
  let fromMs: number;
  let toMs: number;
  if (selection.kind === "preset") {
    toMs = now;
    fromMs = now - PRESET_MS[selection.preset];
  } else {
    fromMs = selection.fromMs;
    toMs = selection.toMs;
  }
  const params = new URLSearchParams({
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    bucket: "auto",
  });
  if (filters.name) params.set("name", filters.name);
  if (filters.prop) {
    params.set("propKey", filters.prop.key);
    params.set("propValue", filters.prop.value);
  }
  if (filters.breakdownKey) params.set("breakdownKey", filters.breakdownKey);
  return params;
}

function buildStreamUrl(name: string | null, prop: { key: string; value: string } | null): string {
  const params = new URLSearchParams();
  if (name) params.set("name", name);
  if (prop) {
    params.set("propKey", prop.key);
    params.set("propValue", prop.value);
  }
  const query = params.toString();
  return query ? `/api/stream?${query}` : "/api/stream";
}

function floorToBucket(ms: number, bucketMs: number): number {
  return Math.floor(ms / bucketMs) * bucketMs;
}

function applyTickToAnalytics(
  prev: AnalyticsResponse,
  tick: StreamTickMessage,
  options: { name: string | null; liveWindow: boolean },
): AnalyticsResponse {
  const count = options.name ? (tick.byName[options.name] ?? 0) : tick.count;
  if (!options.liveWindow || count <= 0) return prev;

  const bucketIso = new Date(floorToBucket(new Date(tick.at).getTime(), prev.range.bucketMs)).toISOString();
  const series = prev.series.map((point) =>
    point.t === bucketIso ? { ...point, events: point.events + count } : point,
  );
  const topEvents = options.name
    ? prev.topEvents
    : prev.topEvents.map((event) => {
        const added = tick.byName[event.name] ?? 0;
        return added > 0 ? { ...event, events: event.events + added } : event;
      });
  const topEventsTotal = options.name ? prev.topEventsTotal : prev.topEventsTotal + tick.count;
  const totalEvents = prev.kpis.totalEvents + count;
  const eventsPerVisitor =
    prev.kpis.uniqueVisitors > 0
      ? Math.round((totalEvents / prev.kpis.uniqueVisitors) * 100) / 100
      : 0;

  return {
    ...prev,
    series,
    topEvents,
    topEventsTotal,
    kpis: {
      ...prev.kpis,
      totalEvents,
      eventsPerVisitor,
    },
  };
}

function describeFetchError(error: unknown): string {
  if (error instanceof TypeError) {
    return "Could not reach the analytics API. Check that the server and database are running.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong while loading analytics.";
}

export function Dashboard() {
  const [bootAttempt, setBootAttempt] = useState(0);
  const [bootState, setBootState] = useState<"loading" | "ready" | "error">("loading");
  const [bootError, setBootError] = useState<string | null>(null);
  const [session, setSession] = useState<SessionResponse | null>(null);

  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [timeSelection, setTimeSelection] = useState<TimeSelection>(DEFAULT_SELECTION);
  const [nameFilter, setNameFilter] = useState<string | null>(null);
  const [propFilter, setPropFilter] = useState<{ key: string; value: string } | null>(null);
  const [breakdownKey, setBreakdownKey] = useState<string | null>(null);

  const [paused, setPaused] = useState(false);
  const [transport, setTransport] = useState<TransportState>("connecting");
  const [pulse, setPulse] = useState<number[]>(() => emptyPulse());
  const [latest, setLatest] = useState<LatestItem[]>([]);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const dataRef = useRef<AnalyticsResponse | null>(null);
  const sessionRef = useRef<SessionResponse | null>(null);
  const pausedRef = useRef(false);
  const sendingRef = useRef(false);
  const previousBeforeZoomRef = useRef<TimeSelection | null>(null);
  const pollBaseRef = useRef<number | null>(null);
  const pollingRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const reconcileTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // Boot: one anonymous workspace per browser, provisioned by /api/session.
  useEffect(() => {
    let cancelled = false;
    fetchSessionOnce()
      .then((json) => {
        if (cancelled) return;
        sessionRef.current = json;
        setSession(json);
      })
      .catch(() => {
        if (cancelled) return;
        setBootError(
          "Could not start an anonymous workspace. Make sure Postgres is reachable, then retry.",
        );
        setBootState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [bootAttempt]);

  const showToast = useCallback((tone: "success" | "error", text: string) => {
    setToast({ tone, text });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3800);
  }, []);

  const refreshAnalytics = useCallback(
    async (options: { pollPulse?: boolean } = {}) => {
      if (!sessionRef.current) return;
      const seq = ++fetchSeqRef.current;
      if (!options.pollPulse) setLoading(true);

      try {
        const params = buildAnalyticsParams(timeSelection, {
          name: nameFilter,
          prop: propFilter,
          breakdownKey,
        });
        const response = await fetch(`/api/analytics?${params.toString()}`, { cache: "no-store" });
        if (seq !== fetchSeqRef.current) return;
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(body?.error?.message ?? "Analytics request failed.");
        }
        const json = (await response.json()) as AnalyticsResponse;
        if (seq !== fetchSeqRef.current) return;

        const previous = dataRef.current;
        const liveWindow = Date.parse(json.range.to) >= Date.now() - 60_000;
        if (options.pollPulse && previous) {
          if (liveWindow) {
            const base = pollBaseRef.current;
            const delta =
              base === null ? 0 : Math.max(0, json.kpis.totalEvents - base);
            pollBaseRef.current = json.kpis.totalEvents;
            setPulse((current) => [...current.slice(-(PULSE_SIZE - 1)), delta]);
          } else {
            pollBaseRef.current = null;
            setPulse((current) => [...current.slice(-(PULSE_SIZE - 1)), 0]);
          }
        } else if (pollingRef.current) {
          // Regular refreshes (boot, visibility, manual) must not swallow the pulse baseline.
          if (!liveWindow) pollBaseRef.current = null;
          else if (pollBaseRef.current === null) pollBaseRef.current = json.kpis.totalEvents;
        }

        dataRef.current = json;
        setData(json);
        setDataError(null);
        setBootState("ready");
        setBootError(null);
      } catch (error) {
        if (seq !== fetchSeqRef.current) return;
        const message = describeFetchError(error);
        setDataError(message);
        if (!dataRef.current) {
          setBootError(message);
          setBootState("error");
        }
      } finally {
        if (seq === fetchSeqRef.current) setLoading(false);
      }
    },
    [timeSelection, nameFilter, propFilter, breakdownKey],
  );

  const refreshRef = useRef(refreshAnalytics);
  useEffect(() => {
    refreshRef.current = refreshAnalytics;
  }, [refreshAnalytics]);

  // Fetch whenever the session appears or any query input changes.
  useEffect(() => {
    if (!session) return;
    void refreshAnalytics();
  }, [session, refreshAnalytics]);

  // Live stream: SSE with automatic 3-second polling fallback and periodic reconnect.
  useEffect(() => {
    if (!session || paused) {
      if (paused) setTransport("paused");
      return;
    }

    let disposed = false;
    let source: EventSource | null = null;
    let pollTimer: number | null = null;
    let retryTimer: number | null = null;
    let polling = false;

    setPulse(emptyPulse());
    setLatest([]);
    setTransport("connecting");
    pollBaseRef.current = null;
    pollingRef.current = false;

    function stopPolling() {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      polling = false;
      pollingRef.current = false;
    }

    function startPolling() {
      if (disposed || polling) return;
      polling = true;
      pollingRef.current = true;
      if (pollBaseRef.current === null) {
        pollBaseRef.current = dataRef.current?.kpis.totalEvents ?? null;
      }
      setTransport("polling");
      pollTimer = window.setInterval(() => {
        if (document.visibilityState === "hidden") return;
        void refreshRef.current({ pollPulse: true });
      }, POLL_FALLBACK_MS);
    }

    function scheduleRetry() {
      if (disposed || retryTimer !== null) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!disposed) connect();
      }, STREAM_RETRY_MS + 12_000);
    }

    function handleTick(tick: StreamTickMessage) {
      const count = nameFilter ? (tick.byName[nameFilter] ?? 0) : tick.count;

      setPulse((current) => [...current.slice(-(PULSE_SIZE - 1)), count]);

      if (tick.latest.length > 0) {
        setLatest((current) => {
          const incoming: LatestItem[] = [...tick.latest]
            .map((item, index) => ({
              key: `${tick.at}-${tick.latest.length - 1 - index}-${item.name}`,
              name: item.name,
              ts: item.ts,
            }))
            .reverse();
          return [...incoming, ...current].slice(0, 8);
        });
      }

      const previous = dataRef.current;
      let liveWindow = false;
      if (previous) {
        liveWindow = Date.parse(previous.range.to) >= Date.now() - 60_000;
        const next = applyTickToAnalytics(previous, tick, { name: nameFilter, liveWindow });
        if (next !== previous) {
          dataRef.current = next;
          setData(next);
        }
      }

      if (count > 0 && liveWindow) {
        if (reconcileTimerRef.current !== null) window.clearTimeout(reconcileTimerRef.current);
        reconcileTimerRef.current = window.setTimeout(() => {
          reconcileTimerRef.current = null;
          void refreshRef.current();
        }, RECONCILE_DELAY_MS);
      }
    }

    function connect() {
      if (disposed) return;
      if (!polling) setTransport("connecting");
      try {
        source = new EventSource(buildStreamUrl(nameFilter, propFilter));
      } catch {
        startPolling();
        scheduleRetry();
        return;
      }

      source.onopen = () => {
        if (disposed) {
          source?.close();
          return;
        }
        stopPolling();
        setTransport("sse");
      };

      source.onmessage = (event: MessageEvent<string>) => {
        if (disposed) return;
        let message: StreamMessage | { type?: string };
        try {
          message = JSON.parse(event.data) as StreamMessage;
        } catch {
          return;
        }
        if (message.type === "ready") {
          stopPolling();
          setTransport("sse");
        } else if (message.type === "tick") {
          handleTick(message as StreamTickMessage);
        } else if (message.type === "error") {
          source?.close();
          source = null;
          startPolling();
          scheduleRetry();
        }
      };

      source.onerror = () => {
        if (disposed) return;
        source?.close();
        source = null;
        startPolling();
        scheduleRetry();
      };
    }

    connect();

    return () => {
      disposed = true;
      source?.close();
      stopPolling();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [session, paused, nameFilter, propFilter]);

  // Keep the window sliding and heal any optimistic deltas even if no SSE ticks arrive.
  useEffect(() => {
    if (!session || paused) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void refreshRef.current();
    }, RECONCILE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [session, paused]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && sessionRef.current && !pausedRef.current) {
        void refreshRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(
    () => () => {
      if (reconcileTimerRef.current !== null) window.clearTimeout(reconcileTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  function clearTransientError() {
    setDataError(null);
  }

  function handleManualRefresh() {
    void refreshRef.current();
  }

  function handleRetryBoot() {
    setBootState("loading");
    setBootError(null);
    if (sessionRef.current) {
      void refreshRef.current();
    } else {
      setBootAttempt((attempt) => attempt + 1);
    }
  }

  function togglePause() {
    const next = !paused;
    setPaused(next);
    if (next) {
      setTransport("paused");
    } else {
      setTransport("connecting");
      void refreshRef.current();
    }
  }

  function handleSelectPreset(preset: PresetId) {
    previousBeforeZoomRef.current = null;
    setTimeSelection((current) =>
      current.kind === "preset" && current.preset === preset
        ? current
        : { kind: "preset", preset },
    );
  }

  function handleApplyCustom(fromMs: number, toMs: number) {
    previousBeforeZoomRef.current = null;
    setTimeSelection({ kind: "custom", fromMs, toMs });
  }

  function handleZoomRange(fromMs: number, toMs: number) {
    if (previousBeforeZoomRef.current === null) previousBeforeZoomRef.current = timeSelection;
    setTimeSelection({ kind: "custom", fromMs, toMs });
  }

  function handleResetZoom() {
    const previous = previousBeforeZoomRef.current;
    previousBeforeZoomRef.current = null;
    setTimeSelection(previous ?? DEFAULT_SELECTION);
  }

  function handleSelectName(name: string | null) {
    setNameFilter(name);
    setBreakdownKey(null);
  }

  function clearNameFilter() {
    setNameFilter(null);
    setBreakdownKey(null);
  }

  function handleSelectBreakdownKey(key: string) {
    setBreakdownKey(key);
  }

  function handleSelectBreakdownValue(key: string, value: string | null) {
    setBreakdownKey(key);
    setPropFilter(value === null ? null : { key, value });
  }

  function clearPropFilter() {
    setPropFilter(null);
    setBreakdownKey(null);
  }

  async function handleSendTest() {
    const activeSession = sessionRef.current;
    if (!activeSession || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    try {
      const properties: Record<string, string> = {
        page: pick(DEMO_PAGES),
        plan: pick(DEMO_PLANS),
        device: pick(DEMO_DEVICES),
        source: pick(DEMO_SOURCES),
      };
      if (propFilter) properties[propFilter.key] = propFilter.value;

      const payload = {
        name: nameFilter ?? pick(DEMO_EVENTS),
        anonymousId: `anon-${crypto.randomUUID()}`,
        timestamp: new Date().toISOString(),
        properties,
      };

      const response = await fetch(`/api/ingest/${encodeURIComponent(activeSession.writeKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (response.status === 202) {
        showToast(
          "success",
          paused
            ? "Test event accepted. Resume live updates to watch it arrive."
            : "Test event accepted — watch it land live.",
        );
      } else {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        showToast("error", body?.error?.message ?? "The ingest API rejected the test event.");
      }
    } catch {
      showToast("error", "Could not reach the ingest API. Is the server running?");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  const chipEvents = useMemo(() => {
    if (!data) return [];
    if (nameFilter && !data.topEvents.some((event) => event.name === nameFilter)) {
      return [{ name: nameFilter, events: 0, visitors: 0 }, ...data.topEvents];
    }
    return data.topEvents;
  }, [data, nameFilter]);

  const depthSpark = useMemo(() => {
    if (!data) return [];
    return data.series.map((point) => (point.visitors > 0 ? point.events / point.visitors : 0));
  }, [data]);

  if (bootState === "error") {
    return <BootError message={bootError ?? "Something went wrong."} onRetry={handleRetryBoot} />;
  }
  if (bootState === "loading" || !session || !data) {
    return <BootSkeleton />;
  }

  const retentionDays = session.limits.retentionDays;
  const statusMeta = TRANSPORT_META[transport];
  const totalDelta = computeDelta(data.kpis.totalEvents, data.kpis.previousTotalEvents);
  const visitorDelta = computeDelta(data.kpis.uniqueVisitors, data.kpis.previousUniqueVisitors);
  const top = data.topEvents[0] ?? null;
  const eventSpark = data.series.map((point) => point.events);
  const visitorSpark = data.series.map((point) => point.visitors);
  const isZoomed = timeSelection.kind === "custom";

  const emptyHint = nameFilter
    ? `No "${nameFilter}" events in this slice. Clear the event filter or widen the time window.`
    : propFilter
      ? `No events with ${propFilter.key} = ${propFilter.value} in this slice. Clear the property filter or widen the window.`
      : "Try a wider time window, or send a test event while viewing a live range.";

  return (
    <div className="relative z-10 min-h-screen">
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-10 pt-5 sm:px-6 lg:px-8 lg:pt-7">
        <header className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3.5">
            <LogoMark className="h-11 w-11" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[22px] font-bold leading-none tracking-[-0.035em] text-white">
                  PulseBoard
                </h1>
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.16em] text-mist">
                  Demo
                </span>
                <span className="hidden items-center gap-1.5 font-mono text-[10px] text-mist-2 sm:inline-flex">
                  <span className="h-1 w-1 rounded-full bg-pulse" aria-hidden="true" />
                  {session.project.name} · anonymous workspace
                </span>
              </div>
              <p className="mt-1.5 text-[13px] text-mist">
                Real-time product analytics without the tracking baggage.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-2.5 py-2 font-mono text-[10.5px] font-medium leading-none",
                statusMeta.className,
              )}
              title={statusMeta.title}
            >
              <span className="relative flex h-2 w-2" aria-hidden="true">
                {statusMeta.ping && (
                  <span
                    className={cn("absolute inline-flex h-full w-full rounded-full opacity-70", statusMeta.dot)}
                    style={{ animation: "live-ping 1.7s cubic-bezier(0, 0, 0.2, 1) infinite" }}
                  />
                )}
                <span className={cn("relative inline-flex h-2 w-2 rounded-full", statusMeta.dot)} />
              </span>
              {statusMeta.label}
            </span>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loading}
              className="btn btn-ghost !px-2.5"
              aria-label="Refresh analytics"
              title="Refresh analytics"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : undefined} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={togglePause}
              aria-pressed={paused}
              className="btn btn-ghost"
            >
              {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              {paused ? "Resume live" : "Pause live"}
            </button>

            <button
              type="button"
              onClick={() => void handleSendTest()}
              disabled={sending}
              className="btn btn-pulse"
            >
              <Zap size={14} className={sending ? "animate-pulse" : undefined} aria-hidden="true" />
              {sending ? "Sending…" : "Send test event"}
            </button>
          </div>
        </header>

        {dataError && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ember/30 bg-ember/[0.08] px-4 py-3 text-[13px] text-[#ffc2b5]"
          >
            <span className="flex items-center gap-2">
              <CircleAlert size={15} className="shrink-0 text-ember" aria-hidden="true" />
              {dataError}
            </span>
            <span className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleManualRefresh}
                className="btn btn-ghost !py-1.5 !text-xs"
              >
                <RefreshCw size={12} aria-hidden="true" />
                Retry
              </button>
              <button
                type="button"
                onClick={clearTransientError}
                className="rounded-lg p-1.5 text-mist transition-colors hover:bg-white/[0.06] hover:text-white"
                aria-label="Dismiss error"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </span>
          </div>
        )}

        <section className="panel-quiet rise relative z-30 mt-5 p-3.5 sm:p-4" aria-label="Filters">
          <div className="flex flex-col gap-3.5 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
              <span className="eyebrow flex items-center gap-1.5">
                <Clock size={12} aria-hidden="true" />
                Window
              </span>
              <TimeRangePicker
                selection={timeSelection}
                retentionDays={retentionDays}
                onSelectPreset={handleSelectPreset}
                onApplyCustom={handleApplyCustom}
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-mist">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[10.5px] text-slate-300">
                <span className="h-1.5 w-1.5 rounded-full bg-glow" aria-hidden="true" />
                {bucketLabel(data.range.bucket)} · {data.range.bucketCount}{" "}
                {data.range.bucketCount === 1 ? "bucket" : "buckets"}
              </span>
              <span className="num font-mono text-[10.5px] text-mist-2">
                {formatRangeWindow(data.range.from, data.range.to)}
              </span>
              {data.range.clamped && (
                <span
                  className="rounded-full border border-[#ffd166]/25 bg-[#ffd166]/10 px-2 py-0.5 font-mono text-[10px] text-[#ffd166]"
                  title={`Clamped to the ${retentionDays}-day retention window`}
                >
                  clamped
                </span>
              )}
            </div>
          </div>

          <div className="mt-3.5 flex flex-col gap-2.5 border-t border-white/[0.06] pt-3.5 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="eyebrow hidden shrink-0 sm:inline">Event</span>
              <div className="scroll-thin flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                <button
                  type="button"
                  onClick={clearNameFilter}
                  data-active={nameFilter === null}
                  aria-pressed={nameFilter === null}
                  className="chip"
                >
                  All events
                </button>
                {chipEvents.map((event) => {
                  const active = nameFilter === event.name;
                  return (
                    <button
                      key={event.name}
                      type="button"
                      onClick={() => handleSelectName(active ? null : event.name)}
                      data-active={active}
                      aria-pressed={active}
                      className="chip"
                      title={`${formatFull(event.events)} events · ${formatFull(event.visitors)} visitors`}
                    >
                      {event.name}
                      <span className="num rounded-full bg-black/10 px-1.5 py-0.5 text-[9.5px] opacity-70">
                        {formatCompact(event.events)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {propFilter && (
              <button
                type="button"
                onClick={clearPropFilter}
                className="inline-flex w-fit max-w-full shrink-0 items-center gap-2 rounded-full border border-glow/35 bg-glow/10 px-3 py-1.5 font-mono text-[11px] text-[#c4f0ff] transition-colors hover:border-glow/60 hover:bg-glow/15"
                title="Clear property filter"
              >
                <span className="truncate">
                  {propFilter.key} = {propFilter.value === "" ? '""' : propFilter.value}
                </span>
                <X size={12} className="shrink-0" aria-hidden="true" />
                <span className="sr-only">Clear property filter</span>
              </button>
            )}
          </div>
        </section>

        <main className="mt-4 space-y-3.5">
          <section aria-label="Key metrics" className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              className="rise"
              label="Total events"
              value={formatCompact(data.kpis.totalEvents)}
              icon={Activity}
              tone="pulse"
              delta={totalDelta}
              deltaLabel={totalDelta ? "vs prior window" : undefined}
              sub={totalDelta ? undefined : "no prior window"}
              spark={eventSpark}
              title={`${formatFull(data.kpis.totalEvents)} events in the selected window`}
            />
            <KpiCard
              className="rise"
              label="Unique visitors"
              value={formatCompact(data.kpis.uniqueVisitors)}
              icon={Users}
              tone="glow"
              delta={visitorDelta}
              deltaLabel={visitorDelta ? "vs prior window" : undefined}
              sub={visitorDelta ? undefined : "no prior window"}
              spark={visitorSpark}
              title={`${formatFull(data.kpis.uniqueVisitors)} distinct anonymousIds in the selected window`}
            />
            <KpiCard
              className="rise"
              label="Events / visitor"
              value={data.kpis.eventsPerVisitor.toFixed(2)}
              icon={Layers}
              tone="violet"
              sub="avg. events per visitor"
              spark={depthSpark}
              title="Total events divided by unique visitors"
            />
            <KpiCard
              className="rise"
              label="Top event"
              value={top ? formatCompact(top.events) : "—"}
              icon={Flame}
              tone="ember"
              badge={
                top
                  ? { text: `${formatShare(top.events, data.topEventsTotal)} of events`, tone: "ember" }
                  : undefined
              }
              sub={top ? top.name : "No events in this window"}
              subMono={Boolean(top)}
              subTitle={top?.name}
              title={top ? `${top.name}: ${formatFull(top.events)} events by ${formatFull(top.visitors)} visitors` : undefined}
            />
          </section>

          <section className="grid gap-3.5 lg:grid-cols-12">
            <TimeSeriesChart
              className="rise lg:col-span-8"
              points={data.series}
              bucket={data.range.bucket}
              bucketMs={data.range.bucketMs}
              rangeMs={data.range.rangeMs}
              rangeFromMs={Date.parse(data.range.from)}
              rangeToMs={Date.parse(data.range.to)}
              totalEvents={data.kpis.totalEvents}
              loading={loading}
              isZoomed={isZoomed}
              emptyHint={emptyHint}
              onZoomRange={handleZoomRange}
              onResetZoom={handleResetZoom}
            />
            <LivePulseCard
              className="rise lg:col-span-4"
              pulse={pulse}
              latest={latest}
              transport={transport}
            />
          </section>

          <section className="grid gap-3.5 lg:grid-cols-2">
            <TopEventsCard
              className="rise"
              events={data.topEvents}
              totalEvents={data.topEventsTotal}
              selectedName={nameFilter}
              loading={loading}
              onSelectName={handleSelectName}
            />
            <BreakdownCard
              className="rise"
              breakdown={data.breakdown}
              totalEvents={data.kpis.totalEvents}
              propFilter={propFilter}
              loading={loading}
              onSelectKey={handleSelectBreakdownKey}
              onSelectValue={handleSelectBreakdownValue}
            />
          </section>

          <div className="rise">
            <IngestPanel
              ingestUrl={session.ingestUrl}
              writeKey={session.writeKey}
              limits={session.limits}
              onSendTest={() => void handleSendTest()}
              sending={sending}
              sendDisabled={!session}
            />
          </div>
        </main>

        <footer className="mt-6 flex flex-col gap-2 border-t border-white/[0.06] pt-5 text-[11px] text-mist-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2">
            <ShieldCheck size={13} className="text-pulse/80" aria-hidden="true" />
            Anonymous by design: no accounts, no IP or user-agent storage, no PII fields.
          </p>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em]">
            PulseBoard v1 · Next.js · Postgres · SSE
          </p>
        </footer>
      </div>

      {toast && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4 sm:justify-end sm:px-6"
          role="status"
          aria-live="polite"
        >
          <div
            className={cn(
              "pointer-events-auto flex max-w-[430px] items-start gap-2.5 rounded-2xl border px-4 py-3 text-[13px] leading-snug shadow-[0_24px_60px_-16px_rgba(0,0,0,0.9)] backdrop-blur-xl",
              toast.tone === "success"
                ? "border-pulse/30 bg-[#101c1a]/95 text-[#e6ffc0]"
                : "border-ember/35 bg-[#221314]/95 text-[#ffd0c6]",
            )}
          >
            {toast.tone === "success" ? (
              <CircleCheck size={16} className="mt-0.5 shrink-0 text-pulse" aria-hidden="true" />
            ) : (
              <CircleAlert size={16} className="mt-0.5 shrink-0 text-ember" aria-hidden="true" />
            )}
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="ml-1 rounded p-0.5 opacity-60 transition-opacity hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
