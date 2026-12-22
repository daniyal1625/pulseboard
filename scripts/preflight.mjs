const PLACEHOLDER_PATTERN = /change[-_ ]?me|replace[-_ ]?with|placeholder|example|dev[-_ ]?only/i;

function fail(message) {
  console.error(`PulseBoard preflight failed: ${message}`);
  process.exit(1);
}

const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
if (!databaseUrl) fail("DATABASE_URL is required (copy .env.example to .env).");
if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
  fail("DATABASE_URL must be a postgres:// or postgresql:// connection string.");
}

const retentionRaw = (process.env.RETENTION_DAYS ?? "30").trim();
if (!/^\d+$/.test(retentionRaw)) fail("RETENTION_DAYS must be an integer between 1 and 365.");
const retention = Number.parseInt(retentionRaw, 10);
if (retention < 1 || retention > 365) fail("RETENTION_DAYS must be an integer between 1 and 365.");

const appUrl = (process.env.APP_URL ?? "").trim();
if (appUrl && !/^https?:\/\/[^\s]+$/i.test(appUrl)) fail("APP_URL must be an http(s) URL when set.");

const isProduction = process.env.NODE_ENV === "production";
const secret = (process.env.SESSION_SECRET ?? "").trim();
if (isProduction) {
  const weak = secret.length < 32 || new Set(secret).size < 10;
  if (!secret || weak || PLACEHOLDER_PATTERN.test(secret)) {
    fail(
      "SESSION_SECRET must be a random secret of at least 32 characters in production (placeholder or low-variety values are rejected).",
    );
  }
}

console.log(
  `Preflight OK (${isProduction ? "production" : "development"} mode, retention ${retention} days).`,
);
