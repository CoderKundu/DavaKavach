import crypto from "node:crypto";

export type VoiceTier = "free" | "paid";
export type VoiceProvider = "gemini" | "openai";

export interface VoiceConfig {
  tier: VoiceTier;
  provider: VoiceProvider;
  model: string;
  fallbackModel: string;
  mockMode: boolean;
  maxSeconds: number;
  maxBytes: number;
  maxRpmGlobal: number;
  maxRpmPerDevice: number;
  maxRpdGlobal: number;
  maxOutputTokens: number;
  cacheTtlMs: number;
  timeoutMs: number;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Single source of truth for Free vs Paid voice constraints.
 * - `VOICE_TIER=free` (default): protects Google AI Studio free-tier RPM/RPD & token budget during dev.
 * - `VOICE_TIER=paid`: demo/production limits; works with paid Gemini OR OpenAI (`VOICE_PROVIDER=openai`).
 */
export function getVoiceConfig(): VoiceConfig {
  const tier: VoiceTier =
    process.env.VOICE_TIER?.toLowerCase() === "paid" ? "paid" : "free";

  const provider: VoiceProvider =
    process.env.VOICE_PROVIDER?.toLowerCase() === "openai"
      ? "openai"
      : "gemini";

  const isPaid = tier === "paid";

  const defaultModel =
    provider === "openai"
      ? process.env.OPENAI_STT_MODEL || "gpt-4o-mini-transcribe"
      : process.env.VOICE_GEMINI_MODEL || "gemini-3.5-flash-lite";

  const fallbackModel =
    provider === "openai"
      ? "whisper-1"
      : process.env.VOICE_GEMINI_FALLBACK_MODEL || "gemini-3.5-transcribe";

  return {
    tier,
    provider,
    model: defaultModel,
    fallbackModel,
    mockMode: process.env.VOICE_MOCK_MODE === "1",
    maxSeconds: intEnv("VOICE_MAX_SECONDS", isPaid ? 20 : 12),
    maxBytes: intEnv("VOICE_MAX_BYTES", isPaid ? 1_000_000 : 350_000),
    maxRpmGlobal: intEnv("VOICE_MAX_RPM", isPaid ? 60 : 6),
    maxRpmPerDevice: intEnv("VOICE_MAX_RPM_PER_DEVICE", isPaid ? 20 : 4),
    maxRpdGlobal: intEnv("VOICE_MAX_RPD", isPaid ? 2000 : 60),
    maxOutputTokens: intEnv("VOICE_MAX_OUTPUT_TOKENS", isPaid ? 400 : 260),
    cacheTtlMs: intEnv("VOICE_CACHE_TTL_S", 600) * 1000,
    timeoutMs: intEnv("VOICE_TIMEOUT_MS", 20_000),
  };
}

// --- In-memory sliding-window RPM + daily RPD + audio hash cache ---
// Note: In serverless, this protects each warm instance; in local dev it's exact.

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface QuotaState {
  dayKey: string;
  globalTimestamps: number[];
  deviceTimestamps: Map<string, number[]>;
  rpdUsed: number;
  tokensInToday: number;
  tokensOutToday: number;
  cache: Map<string, CacheEntry<unknown>>;
}

const g = globalThis as unknown as { __dkVoiceQuota?: QuotaState };

function utcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getState(): QuotaState {
  const today = utcDayKey();
  if (!g.__dkVoiceQuota || g.__dkVoiceQuota.dayKey !== today) {
    g.__dkVoiceQuota = {
      dayKey: today,
      globalTimestamps: [],
      deviceTimestamps: new Map(),
      rpdUsed: 0,
      tokensInToday: 0,
      tokensOutToday: 0,
      cache: new Map(),
    };
  }
  return g.__dkVoiceQuota;
}

function pruneMinute(arr: number[], now: number): number[] {
  const cutoff = now - 60_000;
  return arr.filter((t) => t > cutoff);
}

export function hashDeviceId(deviceId: string): string {
  const salt = process.env.USER_HASH_SALT || "dk-dev-salt";
  return crypto
    .createHmac("sha256", salt)
    .update(deviceId || "anon")
    .digest("hex")
    .slice(0, 24);
}

export function hashAudioBuffer(buf: Buffer, lang: string): string {
  return crypto
    .createHash("sha256")
    .update(lang)
    .update(":")
    .update(buf)
    .digest("hex");
}

export function getCachedTranscription<T>(hash: string): T | null {
  const st = getState();
  const entry = st.cache.get(hash);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    st.cache.delete(hash);
    return null;
  }
  return entry.value as T;
}

export function setCachedTranscription<T>(
  hash: string,
  value: T,
  ttlMs: number
): void {
  const st = getState();
  if (st.cache.size > 100) {
    const firstKey = st.cache.keys().next().value;
    if (firstKey) st.cache.delete(firstKey);
  }
  st.cache.set(hash, { value, expiresAt: Date.now() + ttlMs });
}

export type QuotaCheckResult =
  | { ok: true }
  | {
      ok: false;
      reason: "rpd" | "rpm_global" | "rpm_device";
      retryAfterS: number;
    };

export function checkAndReserveQuota(
  deviceHash: string,
  cfg: VoiceConfig
): QuotaCheckResult {
  const st = getState();
  const now = Date.now();

  st.globalTimestamps = pruneMinute(st.globalTimestamps, now);
  const devArr = pruneMinute(st.deviceTimestamps.get(deviceHash) || [], now);
  st.deviceTimestamps.set(deviceHash, devArr);

  if (st.rpdUsed >= cfg.maxRpdGlobal) {
    return { ok: false, reason: "rpd", retryAfterS: 3600 };
  }

  if (st.globalTimestamps.length >= cfg.maxRpmGlobal) {
    const oldest = st.globalTimestamps[0];
    const retryAfterS = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
    return { ok: false, reason: "rpm_global", retryAfterS };
  }

  if (devArr.length >= cfg.maxRpmPerDevice) {
    const oldest = devArr[0];
    const retryAfterS = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
    return { ok: false, reason: "rpm_device", retryAfterS };
  }

  st.globalTimestamps.push(now);
  devArr.push(now);
  st.rpdUsed += 1;
  return { ok: true };
}

export function recordTokenUsage(tokensIn: number, tokensOut: number): void {
  const st = getState();
  st.tokensInToday += Math.max(0, tokensIn);
  st.tokensOutToday += Math.max(0, tokensOut);
}

export function getQuotaSnapshot(cfg: VoiceConfig) {
  const st = getState();
  const now = Date.now();
  st.globalTimestamps = pruneMinute(st.globalTimestamps, now);

  return {
    day: st.dayKey,
    tier: cfg.tier,
    provider: cfg.provider,
    model: cfg.model,
    mock_mode: cfg.mockMode,
    keys_configured: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      openai: Boolean(process.env.OPENAI_API_KEY),
    },
    limits: {
      max_seconds: cfg.maxSeconds,
      max_bytes: cfg.maxBytes,
      max_rpm: cfg.maxRpmGlobal,
      max_rpm_per_device: cfg.maxRpmPerDevice,
      max_rpd: cfg.maxRpdGlobal,
      max_output_tokens: cfg.maxOutputTokens,
    },
    usage: {
      rpm_used: st.globalTimestamps.length,
      rpd_used: st.rpdUsed,
      rpd_remaining: Math.max(0, cfg.maxRpdGlobal - st.rpdUsed),
      tokens_in_today: st.tokensInToday,
      tokens_out_today: st.tokensOutToday,
      cache_entries: st.cache.size,
    },
  };
}
