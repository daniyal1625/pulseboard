"use client";

import {
  Braces,
  Check,
  CircleAlert,
  Copy,
  Gauge,
  LockKeyhole,
  ShieldCheck,
  Timer,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/client-utils";
import type { SessionResponse } from "@/lib/types";

type IngestPanelProps = {
  ingestUrl: string;
  writeKey: string;
  limits: SessionResponse["limits"];
  onSendTest: () => void;
  sending: boolean;
  sendDisabled?: boolean;
};

type TabId = "curl" | "js";
type CopyState = "idle" | "copied" | "failed";

const FEATURES: Array<{ icon: LucideIcon; color: string; title: string; body: string }> = [
  {
    icon: ShieldCheck,
    color: "#c9f65f",
    title: "Privacy by design",
    body: "No IPs, user-agents or PII fields",
  },
  {
    icon: Gauge,
    color: "#5fd7ff",
    title: "Rate limited",
    body: "100 req/s burst · 6,000 events/min",
  },
  {
    icon: Timer,
    color: "#b69cff",
    title: "Bounded retention",
    body: "Pruned in small batches on write",
  },
  {
    icon: Braces,
    color: "#ff8168",
    title: "Safe properties",
    body: "Scalar or 1-level nested · ≤ 2 KB",
  },
];

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function IngestPanel({
  ingestUrl,
  writeKey,
  limits,
  onSendTest,
  sending,
  sendDisabled,
}: IngestPanelProps) {
  const [tab, setTab] = useState<TabId>("curl");
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const sample = JSON.stringify({
    name: "signup_completed",
    anonymousId: "anon-5f2c9a1e-7b3d-4c8a-9e1f-2a6b7c8d9e0f",
    properties: { plan: "pro", device: "desktop", source: "organic" },
  });

  const snippets: Record<TabId, string> = {
    curl: `curl.exe -X POST '${ingestUrl}' -H 'Content-Type: application/json' -d '${sample}'`,
    js: `await fetch("${ingestUrl}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "signup_completed",
    anonymousId: "anon-" + crypto.randomUUID(),
    properties: { plan: "pro", device: "desktop", source: "organic" }
  })
});`,
  };

  const activeCode = snippets[tab];

  async function handleCopy() {
    const ok = await copyToClipboard(activeCode);
    setCopyState(ok ? "copied" : "failed");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      timerRef.current = null;
    }, 2000);
  }

  return (
    <section className="panel overflow-hidden p-5 sm:p-6">
      <div className="grid gap-7 lg:grid-cols-[0.85fr_1.15fr] lg:gap-9">
        <div className="flex flex-col">
          <p className="eyebrow">Ingest API</p>
          <h2 className="mt-1.5 text-[20px] font-semibold tracking-[-0.025em] text-white">
            Ship an event in one request
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-mist">
            POST a single event, a JSON array, or{" "}
            <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11.5px] text-slate-200">
              {"{ events: [...] }"}
            </code>{" "}
            to your write-only key. Valid events get a fast{" "}
            <span className="font-mono text-[12px] font-semibold text-pulse">202</span> and land on the
            dashboard within one live tick.
          </p>

          <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, color, title, body }) => (
              <div
                key={title}
                className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5"
              >
                <Icon size={14} strokeWidth={2.1} style={{ color }} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[11.5px] font-semibold text-slate-100">{title}</p>
                  <p className="mt-0.5 text-[10.5px] leading-snug text-mist">
                    {title === "Bounded retention"
                      ? `${limits.retentionDays}-day window, pruned in small batches on write`
                      : body}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onSendTest}
              disabled={sending || sendDisabled}
              className="btn btn-pulse"
            >
              <Zap size={14} aria-hidden="true" />
              {sending ? "Sending…" : "Send test event"}
            </button>
            <span className="text-[11px] text-mist-2">
              Random anonymousId · follows your active event and property filters
            </span>
          </div>
        </div>

        <div className="min-w-0">
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#060c17]">
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
              <div role="tablist" aria-label="Snippet language" className="flex items-center gap-1">
                {(
                  [
                    ["curl", "cURL"],
                    ["js", "JavaScript"],
                  ] as Array<[TabId, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => {
                      setTab(id);
                      setCopyState("idle");
                    }}
                    className={cn(
                      "rounded-lg px-2.5 py-1.5 font-mono text-[11px] transition-colors",
                      tab === id
                        ? "bg-white/[0.09] text-white"
                        : "text-mist hover:bg-white/[0.04] hover:text-white",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 font-mono text-[10px] text-mist-2 md:inline-flex">
                  <LockKeyhole size={11} aria-hidden="true" />
                  write-only key
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="btn btn-ghost !px-2.5 !py-1.5 !text-[11.5px]"
                  aria-label="Copy code snippet"
                >
                  {copyState === "copied" ? (
                    <>
                      <Check size={13} aria-hidden="true" />
                      Copied
                    </>
                  ) : copyState === "failed" ? (
                    <>
                      <CircleAlert size={13} aria-hidden="true" />
                      Copy failed
                    </>
                  ) : (
                    <>
                      <Copy size={13} aria-hidden="true" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 border-b border-white/[0.06] px-3.5 py-2 font-mono text-[10.5px] text-mist-2">
              <span className="flex shrink-0 gap-1.5" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-ember/60" />
                <span className="h-2 w-2 rounded-full bg-[#ffd166]/60" />
                <span className="h-2 w-2 rounded-full bg-pulse/60" />
              </span>
              <span className="truncate">
                POST <span className="text-slate-300">/api/ingest/{writeKey.slice(0, 6)}…</span>
              </span>
            </div>

            <pre className="scroll-thin max-h-[280px] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[11.5px] leading-relaxed text-[#d7e2f2]">
              <code>{activeCode}</code>
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] px-3.5 py-2 text-[10.5px] text-mist-2">
              <span>
                {tab === "curl"
                  ? "Single line · PowerShell-ready with curl.exe"
                  : "Browser or Node 22+ · server assigns missing timestamps"}
              </span>
              <span className="font-mono">
                ≤ {limits.maxBatchEvents} events · ≤ {Math.round(limits.maxBodyBytes / 1024)} KB
              </span>
            </div>
          </div>

          <p className="mt-2.5 px-1 text-[10.5px] leading-relaxed text-mist-2">
            The write key can only append events — it cannot read analytics or manage the workspace.
            Keep personal data out of properties: keys that look like PII are rejected at ingest, and
            CORS is open because the key is write-only.
          </p>
        </div>
      </div>
    </section>
  );
}
