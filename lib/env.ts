import {
  DEFAULT_RETENTION_DAYS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
} from "@/lib/constants";

export const DEV_SESSION_SECRET = "pulseboard-local-development-secret-not-for-production";

export type ServerEnv = {
  databaseUrl: string;
  sessionSecret: string;
  retentionDays: number;
  appUrl: string;
  isProduction: boolean;
};

const PLACEHOLDER_PATTERN = /change[-_ ]?me|replace[-_ ]?with|placeholder|example|dev[-_ ]?only/i;

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function isPlaceholderSecret(value: string): boolean {
  return PLACEHOLDER_PATTERN.test(value);
}

export function parseRetentionDays(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_RETENTION_DAYS;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error("RETENTION_DAYS must be an integer between 1 and 365.");
  }
  const value = Number.parseInt(raw, 10);
  if (value < RETENTION_MIN_DAYS || value > RETENTION_MAX_DAYS) {
    throw new Error("RETENTION_DAYS must be an integer between 1 and 365.");
  }
  return value;
}

function isWeakSecret(value: string): boolean {
  return value.length < 32 || new Set(value).size < 10;
}

export function getServerEnv(): ServerEnv {
  const isProd = isProduction();

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required (see .env.example).");
  }
  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    throw new Error("DATABASE_URL must be a postgres:// or postgresql:// connection string.");
  }

  const rawSecret = process.env.SESSION_SECRET?.trim();
  let sessionSecret: string;
  if (isProd) {
    if (!rawSecret || isWeakSecret(rawSecret) || isPlaceholderSecret(rawSecret)) {
      throw new Error(
        "SESSION_SECRET must be a random secret of at least 32 characters in production (placeholder or low-variety values are rejected).",
      );
    }
    sessionSecret = rawSecret;
  } else {
    sessionSecret = rawSecret && rawSecret.length >= 16 && !isPlaceholderSecret(rawSecret)
      ? rawSecret
      : DEV_SESSION_SECRET;
  }

  const appUrl = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (appUrl && !/^https?:\/\/[^\s]+$/i.test(appUrl)) {
    throw new Error("APP_URL must be an http(s) URL when set.");
  }

  return {
    databaseUrl,
    sessionSecret,
    retentionDays: parseRetentionDays(process.env.RETENTION_DAYS),
    appUrl,
    isProduction: isProd,
  };
}

export function getRetentionDays(): number {
  return parseRetentionDays(process.env.RETENTION_DAYS);
}
