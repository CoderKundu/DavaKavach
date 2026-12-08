import Link from "next/link";
import RxPhotoCapture from "@/components/RxPhotoCapture";

export default function ScanPage() {
  return (
    <main className="min-h-dvh px-4 py-6 flex flex-col items-center justify-start gap-4">
      <div className="w-full max-w-md flex items-center justify-between text-xs text-slate-500">
        <Link href="/" className="font-semibold text-teal-800 hover:underline">
          ← DavaKavach (दवा-कवच)
        </Link>
        <Link
          href="/voice"
          className="font-semibold text-teal-700 hover:underline"
        >
          🎤 Voice / Text →
        </Link>
      </div>

      <RxPhotoCapture />

      <p className="max-w-md text-center text-[11px] text-slate-500 px-2">
        AI reads, code decides. Prescription photos stay in memory only and are
        wiped immediately after reading.
      </p>
    </main>
  );
}
