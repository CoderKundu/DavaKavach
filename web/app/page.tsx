import Link from "next/link";

export default function HomePage() {
  return (
    <main className="min-h-dvh px-4 py-10 flex flex-col items-center justify-center">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-5">
        <div className="space-y-1">
          <span className="inline-block rounded-full bg-teal-50 text-teal-800 px-3 py-1 text-xs font-semibold">
            Team Nirvana · AI Kaushal 2026
          </span>
          <h1 className="text-2xl font-bold text-slate-900">
            DavaKavach (दवा-कवच)
          </h1>
          <p className="text-sm text-slate-600">
            AI reads, code decides. Affordable medicine discovery for Uttar
            Pradesh.
          </p>
        </div>

        <div className="grid gap-3">
          <Link
            href="/scan"
            className="flex items-center justify-between rounded-2xl bg-teal-700 text-white px-4 py-3.5 font-semibold shadow-xs active:scale-[0.99]"
          >
            <span>📷 Scan Prescription / Strip (Photo)</span>
            <span>→</span>
          </Link>

          <Link
            href="/voice"
            className="flex items-center justify-between rounded-2xl bg-teal-50 border border-teal-200 text-teal-900 px-4 py-3.5 font-semibold active:scale-[0.99]"
          >
            <span>🎤 Voice & Text Medicine Input (Hi/En)</span>
            <span>→</span>
          </Link>

          <Link
            href="/pickup"
            className="flex items-center justify-between rounded-2xl bg-teal-50 border border-teal-200 text-teal-900 px-4 py-3.5 font-semibold"
          >
            <span>Pharmacy pickup searches</span>
            <span>→</span>
          </Link>

          <Link
            href="/api/health"
            className="flex items-center justify-between rounded-2xl bg-slate-100 text-slate-800 px-4 py-3 text-sm font-medium"
          >
            <span>🩺 Check Live Neon DB Health</span>
            <span className="font-mono text-xs">/api/health</span>
          </Link>

          <Link
            href="/api/voice/status"
            className="flex items-center justify-between rounded-2xl bg-slate-100 text-slate-800 px-4 py-3 text-sm font-medium"
          >
            <span>📊 Voice Tier & Quota Status</span>
            <span className="font-mono text-xs">/api/voice/status</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
