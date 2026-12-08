import Link from "next/link";
import VoiceIngestionCard from "@/components/VoiceIngestionCard";

export default function VoicePage() {
  return (
    <main className="min-h-dvh px-4 py-6 flex flex-col items-center justify-start gap-4">
      <div className="w-full max-w-md flex items-center justify-between text-xs text-slate-500">
        <Link href="/" className="font-semibold text-teal-800 hover:underline">
          ← DavaKavach (दवा-कवच)
        </Link>
        <Link
          href="/scan"
          className="font-semibold text-teal-700 hover:underline"
        >
          📷 Scan Rx →
        </Link>
      </div>

      <VoiceIngestionCard />

      <p className="max-w-md text-center text-[11px] text-slate-500 px-2">
        Zero PII: audio clips stay in memory only and are discarded right after
        transcription. Switch <code>VOICE_TIER=paid</code> in Vercel env for
        demo-day limits.
      </p>
    </main>
  );
}
