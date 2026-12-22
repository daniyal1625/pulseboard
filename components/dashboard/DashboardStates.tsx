"use client";

import { CircleAlert, RefreshCw } from "lucide-react";

import { LogoMark } from "./Brand";

export function BootSkeleton() {
  return (
    <div className="relative z-10 min-h-screen">
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-10 pt-5 sm:px-6 lg:px-8 lg:pt-7">
        <header className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3.5">
            <LogoMark className="h-11 w-11" />
            <div>
              <h1 className="text-[22px] font-bold leading-none tracking-[-0.035em] text-white">
                PulseBoard
              </h1>
              <p className="mt-2 text-[13px] text-mist">Warming up your anonymous workspace…</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="skeleton h-9 w-24 rounded-full" />
            <div className="skeleton h-9 w-28 rounded-xl" />
            <div className="skeleton h-9 w-36 rounded-xl" />
          </div>
        </header>

        <div className="skeleton mt-5 h-[104px] rounded-[18px] sm:h-[112px]" />

        <div className="mt-4 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="panel p-5">
              <div className="flex items-center justify-between">
                <div className="skeleton h-2.5 w-24 rounded-full" />
                <div className="skeleton h-8 w-8 rounded-[10px]" />
              </div>
              <div className="skeleton mt-4 h-8 w-32 rounded-lg" />
              <div className="skeleton mt-3 h-3 w-40 rounded-full" />
            </div>
          ))}
        </div>

        <div className="mt-3.5 grid gap-3.5 lg:grid-cols-12">
          <div className="panel p-6 lg:col-span-8">
            <div className="skeleton h-3 w-20 rounded-full" />
            <div className="skeleton mt-3 h-5 w-56 rounded-lg" />
            <div className="skeleton mt-3 h-3 w-44 rounded-full" />
            <div className="mt-8 flex h-[260px] items-end gap-2">
              {[38, 52, 44, 66, 58, 74, 48, 82, 64, 92, 70, 84, 56, 78, 62, 88].map((height, index) => (
                <div
                  key={index}
                  className="skeleton flex-1 rounded-t-md"
                  style={{ height: `${height}%` }}
                />
              ))}
            </div>
          </div>
          <div className="panel p-6 lg:col-span-4">
            <div className="skeleton h-3 w-20 rounded-full" />
            <div className="skeleton mt-3 h-5 w-32 rounded-lg" />
            <div className="skeleton mt-6 h-10 w-28 rounded-lg" />
            <div className="skeleton mt-5 h-16 w-full rounded-lg" />
            <div className="mt-5 space-y-2.5">
              {[0, 1, 2].map((index) => (
                <div key={index} className="skeleton h-5 w-full rounded-md" />
              ))}
            </div>
          </div>
        </div>

        <div className="mt-3.5 grid gap-3.5 lg:grid-cols-2">
          {[0, 1].map((index) => (
            <div key={index} className="panel p-6">
              <div className="skeleton h-3 w-20 rounded-full" />
              <div className="skeleton mt-3 h-5 w-40 rounded-lg" />
              <div className="mt-6 space-y-3">
                {[0, 1, 2, 3, 4].map((row) => (
                  <div key={row} className="skeleton h-10 w-full rounded-xl" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BootError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="relative z-10 flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-[520px]">
        <div className="mb-6 flex items-center justify-center gap-3">
          <LogoMark className="h-10 w-10" />
          <span className="text-[20px] font-bold tracking-[-0.03em] text-white">PulseBoard</span>
        </div>
        <div className="panel p-7 text-center sm:p-8" role="alert">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-ember/25 bg-ember/10 text-ember">
            <CircleAlert size={22} aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-lg font-semibold tracking-[-0.02em] text-white">
            Dashboard unavailable
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-mist">{message}</p>
          <div className="mt-5 rounded-xl border border-white/[0.07] bg-black/20 px-4 py-3 text-left font-mono text-[11px] leading-relaxed text-mist">
            <p>1. Start Postgres (npm run db:up)</p>
            <p>2. Apply migrations (npm run db:migrate)</p>
            <p>3. Retry this page</p>
          </div>
          <button type="button" onClick={onRetry} className="btn btn-pulse mx-auto mt-5">
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </button>
        </div>
      </div>
    </div>
  );
}
