import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 30;

const VoiceRequestSchema = z.object({
  text: z.string().trim().min(2).max(1500),
  lang: z.enum(["hi", "en"]).default("hi"),
});

const TTS_MODELS = [
  { id: "gemini-3.8-flash-lite-tts", timeoutMs: 12000 },
  { id: "gemini-2.5-flash-preview-tts", timeoutMs: 15000 },
] as const;

function pcm16ToWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM audio format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function parseSampleRate(mimeType: string): number {
  const m = mimeType.match(/rate=(\d+)/i);
  const parsed = m ? Number(m[1]) : 24000;
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 48000 ? parsed : 24000;
}

async function synthesizeWithGemini(
  apiKey: string,
  model: string,
  text: string,
  voiceName: string,
  timeoutMs: number
): Promise<{ audio: Buffer; contentType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
      }
    );

    if (!res.ok) {
      throw new Error(`Gemini TTS ${model} HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };

    const inline = json?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    if (!inline?.data) {
      throw new Error(`Gemini TTS ${model} returned no audio data`);
    }

    const raw = Buffer.from(inline.data, "base64");
    const mime = (inline.mimeType || "").toLowerCase();

    if (mime.includes("wav")) {
      return { audio: raw, contentType: "audio/wav" };
    }
    if (mime.includes("mpeg") || mime.includes("mp3")) {
      return { audio: raw, contentType: "audio/mpeg" };
    }
    if (mime.includes("ogg")) {
      return { audio: raw, contentType: "audio/ogg" };
    }
    // Default: Gemini returns raw 16-bit little-endian PCM (audio/L16;codec=pcm;rate=24000)
    const wav = pcm16ToWav(raw, parseSampleRate(mime), 1);
    return { audio: wav, contentType: "audio/wav" };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "bad_request", message_en: "Invalid JSON body.", message_hi: "अमान्य अनुरोध।" } },
      { status: 400 }
    );
  }

  const parsed = VoiceRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "invalid_input",
          message_en: "Voice script text is required.",
          message_hi: "आवाज़ बनाने के लिए टेक्स्ट ज़रूरी है।",
        },
      },
      { status: 400 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error: {
          code: "tts_unavailable",
          message_en: "AI voice service is not configured.",
          message_hi: "AI वॉइस सेवा उपलब्ध नहीं है।",
        },
      },
      { status: 503 }
    );
  }

  const { text, lang } = parsed.data;
  // Kore is clear and natural for both Hindi (Devanagari) and Indian English
  const voiceName = lang === "hi" ? "Kore" : "Kore";

  const errors: string[] = [];
  for (const model of TTS_MODELS) {
    try {
      const { audio, contentType } = await synthesizeWithGemini(
        apiKey,
        model.id,
        text,
        voiceName,
        model.timeoutMs
      );
      return new NextResponse(new Uint8Array(audio), {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(audio.byteLength),
          "Cache-Control": "private, max-age=300",
          "X-Voice-Provider": "gemini-tts",
          "X-Voice-Model": model.id,
        },
      });
    } catch (err) {
      errors.push((err as Error).message || String(err));
    }
  }

  return NextResponse.json(
    {
      error: {
        code: "tts_failed",
        message_en: "AI voice is temporarily busy. Using device voice instead.",
        message_hi: "AI आवाज़ अभी व्यस्त है। फ़ोन की आवाज़ चलाई जा रही है।",
        details: errors.join("; "),
      },
    },
    { status: 503 }
  );
}
