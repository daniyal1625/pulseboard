export const SESSION_COOKIE = "pb_session";
export const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_BATCH_EVENTS = 100;
export const MAX_EVENT_NAME_LENGTH = 120;
export const MAX_ANONYMOUS_ID_LENGTH = 128;
export const MAX_PROPERTY_BYTES = 2048;
export const MAX_TOP_LEVEL_PROPERTIES = 24;
export const MAX_NESTED_PROPERTIES = 24;
export const MAX_PROPERTY_STRING_LENGTH = 240;
export const PROPERTY_KEY_PATTERN = /^[a-zA-Z0-9_.-]{1,64}$/;
export const EVENT_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/;
export const ANONYMOUS_ID_PATTERN = /^[a-zA-Z0-9_.:-]{8,128}$/;

export const MAX_BUCKETS = 500;
export const TOP_EVENTS_LIMIT = 8;
export const BREAKDOWN_KEYS_LIMIT = 10;
export const BREAKDOWN_VALUES_LIMIT = 8;
export const FUTURE_SKEW_MS = 5 * 60 * 1000;
export const PRUNE_BATCH_SIZE = 5000;

export const STREAM_TICK_MS = 2000;
export const STREAM_RETRY_MS = 3000;
export const STREAM_HEARTBEAT_MS = 15000;
export const STREAM_BATCH_LIMIT = 500;
export const STREAM_LATEST_LIMIT = 8;
export const STREAM_MAX_SLOTS_PER_PROJECT = 6;
export const POLL_FALLBACK_MS = 3000;
export const DEFAULT_RANGE_MS = 24 * 60 * 60 * 1000;

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 365;
export const DEFAULT_RETENTION_DAYS = 30;
