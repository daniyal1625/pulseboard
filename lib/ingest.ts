import { z } from "zod";

import {
  ANONYMOUS_ID_PATTERN,
  DAY_MS,
  EVENT_NAME_PATTERN,
  FUTURE_SKEW_MS,
  MAX_ANONYMOUS_ID_LENGTH,
  MAX_BATCH_EVENTS,
  MAX_EVENT_NAME_LENGTH,
  MAX_NESTED_PROPERTIES,
  MAX_PROPERTY_BYTES,
  MAX_PROPERTY_STRING_LENGTH,
  MAX_TOP_LEVEL_PROPERTIES,
  PROPERTY_KEY_PATTERN,
} from "@/lib/constants";

export type ValidatedEvent = {
  name: string;
  anonymousId: string;
  ts: Date;
  properties: Record<string, unknown>;
};

export class IngestValidationError extends Error {
  readonly index?: number;

  constructor(message: string, index?: number) {
    super(message);
    this.name = "IngestValidationError";
    this.index = index;
  }
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Property names that look like personal data are rejected outright so the
// store never becomes an accidental PII sink.
const PII_KEYS = new Set([
  "email",
  "emailaddress",
  "useremail",
  "phone",
  "phonenumber",
  "mobile",
  "address",
  "ip",
  "ipaddress",
  "useragent",
  "firstname",
  "lastname",
  "fullname",
  "password",
  "passwd",
  "secret",
  "token",
  "ssn",
  "creditcard",
  "cardnumber",
]);

const rawEventSchema = z
  .object({
    name: z.string(),
    anonymousId: z.string(),
    timestamp: z.union([z.string(), z.number().finite()]).optional(),
    properties: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function assertPropertyKey(key: string, label: string): void {
  if (!PROPERTY_KEY_PATTERN.test(key)) {
    throw new Error(
      `${label} "${key.slice(0, 30)}" must match ^[a-zA-Z0-9_.-]{1,64}$ (max 64 characters).`,
    );
  }
  if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
    throw new Error(`${label} "${key}" is not allowed.`);
  }
  if (PII_KEYS.has(normaliseKey(key))) {
    throw new Error(`${label} "${key}" looks like personal data and is not accepted.`);
  }
}

function validateScalar(value: unknown, label: string): string | number | boolean | null {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
    return value;
  }
  if (typeof value === "string") {
    if (value.length > MAX_PROPERTY_STRING_LENGTH) {
      throw new Error(`${label} exceeds ${MAX_PROPERTY_STRING_LENGTH} characters.`);
    }
    return value;
  }
  throw new Error(`${label} must be a string, finite number, boolean or null (nested objects max 2 levels; arrays are not accepted).`);
}

function validateProperties(raw: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(raw);
  if (keys.length > MAX_TOP_LEVEL_PROPERTIES) {
    throw new Error(`properties may contain at most ${MAX_TOP_LEVEL_PROPERTIES} top-level keys.`);
  }

  const clean: Record<string, unknown> = {};
  for (const key of keys) {
    assertPropertyKey(key, "Property key");
    const value = raw[key];
    const label = `Property "${key}"`;

    if (isPlainObject(value)) {
      const nestedKeys = Object.keys(value);
      if (nestedKeys.length > MAX_NESTED_PROPERTIES) {
        throw new Error(`${label} may contain at most ${MAX_NESTED_PROPERTIES} keys.`);
      }
      const nested: Record<string, string | number | boolean | null> = {};
      for (const nestedKey of nestedKeys) {
        assertPropertyKey(nestedKey, `Nested property key in "${key}"`);
        nested[nestedKey] = validateScalar(value[nestedKey], `Nested property "${key}.${nestedKey}"`);
      }
      clean[key] = nested;
    } else {
      clean[key] = validateScalar(value, label);
    }
  }

  const bytes = Buffer.byteLength(JSON.stringify(clean), "utf8");
  if (bytes > MAX_PROPERTY_BYTES) {
    throw new Error(`properties must be at most ${MAX_PROPERTY_BYTES} bytes when serialized.`);
  }
  return clean;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseEventTimestamp(value: string | number): number | null {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > 8.64e15) return null;
    return value;
  }

  const match = ISO_TIMESTAMP_PATTERN.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fraction = match[7] ?? "";
  const zone = match[8];

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  let offsetMinutes = 0;
  if (zone !== "Z") {
    const sign = match[9] === "-" ? -1 : 1;
    const offsetHours = Number(match[10]);
    const offsetMins = Number(match[11]);
    if (offsetHours > 23 || offsetMins > 59) return null;
    offsetMinutes = sign * (offsetHours * 60 + offsetMins);
  }

  const millis = fraction ? Number(fraction.slice(0, 3).padEnd(3, "0")) : 0;
  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, second, millis) - offsetMinutes * 60_000;
  if (!Number.isFinite(utcMs)) return null;
  return utcMs;
}

function parseTimestamp(
  raw: string | number | undefined,
  nowMs: number,
  retentionDays: number,
  index: number,
): Date {
  if (raw === undefined) return new Date(nowMs);

  const ms = parseEventTimestamp(raw);
  if (ms === null) {
    throw new IngestValidationError(
      'timestamp must be an ISO-8601 date-time with a timezone (e.g. "2026-01-01T12:00:00Z") or epoch milliseconds.',
      index,
    );
  }
  if (ms > nowMs + FUTURE_SKEW_MS) {
    throw new IngestValidationError("timestamp is too far in the future (max 5 minutes of clock skew).", index);
  }
  if (ms < nowMs - retentionDays * DAY_MS) {
    throw new IngestValidationError(`timestamp is older than the ${retentionDays}-day retention window.`, index);
  }
  return new Date(ms);
}

export function extractRawEvents(input: unknown): unknown[] {
  if (Array.isArray(input)) {
    if (input.length === 0) throw new IngestValidationError("Batch must contain at least one event.");
    return input;
  }

  if (isPlainObject(input)) {
    const keys = Object.keys(input);
    if (keys.length === 1 && keys[0] === "events") {
      const batch = input.events;
      if (!Array.isArray(batch)) {
        throw new IngestValidationError('"events" must be an array of event objects.');
      }
      if (batch.length === 0) throw new IngestValidationError("Batch must contain at least one event.");
      return batch;
    }
  }

  return [input];
}

export type ValidateOptions = {
  now?: Date;
  retentionDays?: number;
};

export function validateIngestPayload(input: unknown, options: ValidateOptions = {}): ValidatedEvent[] {
  const nowMs = (options.now ?? new Date()).getTime();
  const retentionDays = options.retentionDays ?? 30;
  const rawEvents = extractRawEvents(input);

  if (rawEvents.length > MAX_BATCH_EVENTS) {
    throw new IngestValidationError(`Batch contains ${rawEvents.length} events; the maximum is ${MAX_BATCH_EVENTS}.`);
  }

  const events: ValidatedEvent[] = [];
  for (let index = 0; index < rawEvents.length; index += 1) {
    const rawCandidate = rawEvents[index];
    // Inspect own keys before zod touches them: JSON.parse creates an own
    // "__proto__" key that zod's record parsing would otherwise drop silently.
    if (isPlainObject(rawCandidate)) {
      for (const eventKey of Object.keys(rawCandidate)) {
        if (FORBIDDEN_KEYS.has(eventKey.toLowerCase())) {
          throw new IngestValidationError(`Event ${index}: key "${eventKey}" is not allowed.`, index);
        }
      }
      const candidateProps = rawCandidate.properties;
      if (isPlainObject(candidateProps)) {
        for (const propertyKey of Object.keys(candidateProps)) {
          if (FORBIDDEN_KEYS.has(propertyKey.toLowerCase())) {
            throw new IngestValidationError(
              `Event ${index}: Property key "${propertyKey}" is not allowed.`,
              index,
            );
          }
          const nestedCandidate = candidateProps[propertyKey];
          if (isPlainObject(nestedCandidate)) {
            for (const nestedKey of Object.keys(nestedCandidate)) {
              if (FORBIDDEN_KEYS.has(nestedKey.toLowerCase())) {
                throw new IngestValidationError(
                  `Event ${index}: Property key "${nestedKey}" is not allowed.`,
                  index,
                );
              }
            }
          }
        }
      }
    }

    const parsed = rawEventSchema.safeParse(rawCandidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      throw new IngestValidationError(`Event ${index}: ${issue?.message ?? "invalid event"}${path}`, index);
    }

    const raw = parsed.data;
    const name = raw.name.trim();
    if (
      name.length === 0 ||
      name.length > MAX_EVENT_NAME_LENGTH ||
      !EVENT_NAME_PATTERN.test(name)
    ) {
      throw new IngestValidationError(
        `Event ${index}: name must match ^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$ (max ${MAX_EVENT_NAME_LENGTH} characters).`,
        index,
      );
    }

    const anonymousId = raw.anonymousId.trim();
    if (
      anonymousId.length < 8 ||
      anonymousId.length > MAX_ANONYMOUS_ID_LENGTH ||
      !ANONYMOUS_ID_PATTERN.test(anonymousId)
    ) {
      throw new IngestValidationError(
        `Event ${index}: anonymousId must be 8-${MAX_ANONYMOUS_ID_LENGTH} characters of [a-zA-Z0-9_.:-] (a random client-generated id).`,
        index,
      );
    }

    const ts = parseTimestamp(raw.timestamp, nowMs, retentionDays, index);

    let properties: Record<string, unknown> = {};
    try {
      if (raw.properties !== undefined) {
        if (!isPlainObject(raw.properties)) {
          throw new Error("properties must be a JSON object.");
        }
        properties = validateProperties(raw.properties);
      }
    } catch (error) {
      throw new IngestValidationError(
        `Event ${index}: ${error instanceof Error ? error.message : "invalid properties."}`,
        index,
      );
    }

    events.push({ name, anonymousId, ts, properties });
  }

  return events;
}
