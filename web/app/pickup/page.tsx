"use client";

import Link from "next/link";
import PrescriptionPickup from "@/components/PrescriptionPickup";
import { useLang } from "@/lib/useLang";

export default function PickupPage() {
  const [lang] = useLang("hi");
  return <main className="mx-auto max-w-xl space-y-4 px-4 py-8">
    <Link href="/" className="text-sm font-semibold text-teal-800 underline">{lang === "hi" ? "दवाकवच होम" : "DavaKavach home"}</Link>
    <h1 className="text-2xl font-bold text-slate-900">{lang === "hi" ? "आपकी दवा की खोजें" : "Your medicine pickups"}</h1>
    <p className="text-sm text-slate-700">{lang === "hi"
      ? "इस ब्राउज़र से की गई खोजें यहाँ दिखेंगी। नई खोज के लिए पर्चा या दवा चुनें।"
      : "Searches from this browser appear here. Start a new search from a matched prescription or medicine."}</p>
    <PrescriptionPickup lang={lang} />
  </main>;
}
