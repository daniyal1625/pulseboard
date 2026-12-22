import { cn } from "@/lib/client-utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[14px] border border-white/[0.12] bg-gradient-to-br from-[#1a2944] to-[#0a1220] shadow-[0_12px_30px_-14px_rgba(0,0,0,0.9)]",
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="h-[66%] w-[66%]" fill="none">
        <path
          d="M10 36h10l6-16 8 28 7-20 5 8h8"
          stroke="#c9f65f"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="pointer-events-none absolute inset-0 rounded-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]" />
    </span>
  );
}
