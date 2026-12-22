export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const { getServerEnv } = await import("@/lib/env");
  try {
    getServerEnv();
  } catch (error) {
    console.error(
      "PulseBoard configuration error:",
      error instanceof Error ? error.message : "invalid environment",
    );
    // Next.js logs instrumentation errors and keeps listening; exit so a
    // misconfigured production server never serves requests.
    process.exit(1);
  }
}
