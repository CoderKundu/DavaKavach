# DavaKavach Voice Ingestion — API Key & Tier Upgrade Path

Zero code changes are required to move from **Free Tier (development)** to **Paid Tier (demo / production)** or to switch from **Gemini** to **OpenAI**.

## Option A — Upgrade to Paid Gemini Key (Fastest, Keeps Hinglish/Awadhi Multi-Medicine JSON)

Update these environment variables in `web/.env.local` (local) or Vercel Project Settings (Production/Preview):

```env
VOICE_TIER=paid
VOICE_PROVIDER=gemini
GEMINI_API_KEY=<your-paid-gemini-api-key>
VOICE_GEMINI_MODEL=gemini-3.5-flash-lite
VOICE_GEMINI_FALLBACK_MODEL=gemini-3.5-transcribe
```

## Option B — Switch to Paid OpenAI Key

```env
VOICE_TIER=paid
VOICE_PROVIDER=openai
OPENAI_API_KEY=<your-paid-openai-api-key>
OPENAI_STT_MODEL=gpt-4o-mini-transcribe
```

*(If OpenAI ever errors out and `GEMINI_API_KEY` is still set, `lib/voice/transcribe.ts` automatically falls back to Gemini.)*

## Tier Defaults (`lib/voice/quota.ts`)

| Limit | `VOICE_TIER=free` | `VOICE_TIER=paid` | Override Env Var |
|---|---|---|---|
| Max clip duration | `12 s` | `20 s` | `VOICE_MAX_SECONDS` |
| Max audio size | `350 KB` | `1 MB` | `VOICE_MAX_BYTES` |
| Global RPM | `6 RPM` | `60 RPM` | `VOICE_MAX_RPM` |
| Per-device RPM | `4 RPM` | `20 RPM` | `VOICE_MAX_RPM_PER_DEVICE` |
| Daily cap (RPD) | `60 / day` | `2,000 / day` | `VOICE_MAX_RPD` |
| Max output tokens | `260` | `400` | `VOICE_MAX_OUTPUT_TOKENS` |
| Zero-token UI dev | `VOICE_MOCK_MODE=1` | `VOICE_MOCK_MODE=0` | `VOICE_MOCK_MODE` |

Verify active tier and configured keys (booleans only, never key values) at `GET /api/voice/status`.
