import Link from "next/link";
import PrescriptionPickup from "@/components/PrescriptionPickup";

export default function PickupPage() {
  return <main className="mx-auto max-w-xl space-y-4 px-4 py-8">
    <Link href="/" className="text-sm font-semibold text-teal-800 underline">DavaKavach home</Link>
    <h1 className="text-2xl font-bold text-slate-900">Your medicine pickups</h1>
    <p className="text-sm text-slate-700">Searches from this browser appear here. Start a new search from a matched prescription or medicine.</p>
    <PrescriptionPickup />
  </main>;
}
